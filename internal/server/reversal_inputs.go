package server

import (
	"context"
	"log"
	"time"

	"tape-reading-tool/internal/feed"
	"tape-reading-tool/internal/marketcalendar"
	"tape-reading-tool/internal/storage"
	"tape-reading-tool/internal/tape"
)

type reversalDailyEntry struct {
	bars []tape.ReversalBar
	at   time.Time
}

func (s *Server) newReversalInputs(req feed.ReplayRequest) feed.ReversalReader {
	loc, _ := time.LoadLocation("America/New_York")
	var dayStart, dayEnd, nextRefresh, retryDaily int64
	return func(ctx context.Context, at int64) *tape.ReversalUpdate {
		if at >= dayStart && at < nextRefresh && at < dayEnd {
			return nil
		}
		slot := at / 2e6 * 2e6
		nextRefresh = slot + 2e6
		update := tape.ReversalUpdate{}
		if at < dayStart || at >= dayEnd || (retryDaily > 0 && at >= retryDaily) {
			day := marketcalendar.TradeDay(time.UnixMicro(at).In(loc))
			day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, loc)
			bounds := marketcalendar.EquitySession(day)
			if bounds.Open.IsZero() || !bounds.Contains(time.UnixMicro(at)) {
				dayStart = at
				dayEnd = nextRefresh
				return nil
			}
			rth := marketcalendar.RegularSession(day)
			dayStart, dayEnd = bounds.Open.UnixMicro(), bounds.Close.UnixMicro()
			daily := s.reversalDailyBars(ctx, req, day)
			session := tape.ReversalSession{StartUS: dayStart, EndUS: dayEnd, OpenUS: rth.Open.UnixMicro(), CloseUS: rth.Close.UnixMicro(), Daily: daily, Settings: s.cfg.Reversals}
			session.Minutes, session.Forming = s.reversalMinutes(ctx, req, dayStart, at)
			update.Session = &session
			retryDaily = 0
			if len(daily) < 15 && (s.mode == "live" || s.mode == "massive") {
				retryDaily = at + 30e6
			}
		}
		if s.gexbot != nil && (s.gexbot.Enabled || s.mode == "replay" || s.mode == "render") {
			prices, until, spot := s.gexbot.ReactionStrikes(req.Symbol, slot/1000)
			update.GexAsOfUS, update.GexUntilUS, update.GexSpot = slot, until*1000, spot
			for _, price := range prices {
				update.Levels = append(update.Levels, tape.ReversalLevel{Price: price, Name: "Gexbot"})
			}
		}
		if update.GexAsOfUS == 0 && update.Session == nil {
			return nil
		}
		return &update
	}
}

func (s *Server) reversalMinutes(ctx context.Context, req feed.ReplayRequest, start, at int64) ([]tape.ReversalBar, tape.ReversalBar) {
	boundary := at / 60e6 * 60e6
	if at <= start {
		return nil, tape.ReversalBar{}
	}
	provider := req.Provider
	if provider == "all" {
		provider = s.liveProvider()
	}
	byMinute := map[int64]storage.MinuteBar{}
	if s.recorder != nil {
		bars, _ := s.recorder.MinuteBars(ctx, req.Symbol, req.Source, req.Provider, start, at-1, at-1)
		for _, b := range bars {
			byMinute[b.TimeUS] = b
		}
		cached, _ := s.recorder.CachedMinuteBars(ctx, req.Symbol, provider, start, boundary)
		for _, b := range cached {
			byMinute[b.TimeUS] = b
		}
	}
	if (s.mode == "live" || s.mode == "massive") && int64(len(byMinute)) < (boundary-start)/60e6 {
		reader := s.rvolMinuteBars
		if source, ok := s.feed.(interface {
			SessionMinuteBars(context.Context, string, time.Time, int) ([]storage.MinuteBar, error)
		}); ok {
			reader = source.SessionMinuteBars
		}
		var history []storage.MinuteBar
		if reader != nil {
			history, _ = reader(ctx, req.Symbol, time.UnixMicro(boundary), int((boundary-start)/60e6))
		} else if s.mode == "massive" && s.recorder != nil {
			err := feed.DownloadMassiveMinuteBars(ctx, s.cfg.Massive, s.recorder, feed.HistoricalOptions{Symbol: req.Symbol, Start: time.UnixMicro(start), End: time.UnixMicro(boundary - 1)})
			if err == nil {
				history, _ = s.recorder.CachedMinuteBars(ctx, req.Symbol, provider, start, boundary)
			}
		}
		var toSave []storage.MinuteBar
		for _, b := range history {
			if b.TimeUS >= start && b.TimeUS < boundary && validOHLC(b) {
				byMinute[b.TimeUS] = b
				toSave = append(toSave, b)
			}
		}
		if reader != nil && len(toSave) > 0 && s.recorder != nil {
			if err := s.recorder.UpsertMinuteBars(ctx, req.Symbol, provider, toSave); err != nil {
				log.Printf("could not cache reversal session bars for %s", req.Symbol)
			}
		}
	}
	var result []tape.ReversalBar
	for m := start; m < boundary; m += 60e6 {
		if b, ok := byMinute[m]; ok && validOHLC(b) {
			result = append(result, tape.ReversalBar{TimeUS: m, Open: b.Open, High: b.High, Low: b.Low, Close: b.Close})
		}
	}
	var forming tape.ReversalBar
	if b, ok := byMinute[boundary]; ok && validOHLC(b) {
		forming = tape.ReversalBar{TimeUS: b.TimeUS, Open: b.Open, High: b.High, Low: b.Low, Close: b.Close}
	}
	return result, forming
}

// Keep only the contiguous run ending on the preceding trading day.
func consecutiveReversalBars(bars []panelDailyBar, day time.Time) []panelDailyBar {
	prev := day
	for i := len(bars) - 1; i >= 0; i-- {
		for {
			prev = prev.AddDate(0, 0, -1)
			if marketcalendar.IsTradingDay(prev) {
				break
			}
		}
		if bars[i].SessionDateET != prev.Format(time.DateOnly) {
			return bars[i+1:]
		}
	}
	return bars
}

func (s *Server) reversalDailyBars(ctx context.Context, req feed.ReplayRequest, day time.Time) []tape.ReversalBar {
	key := req.Symbol + "|" + req.Source + "|" + req.Provider + "|" + day.Format(time.DateOnly)
	s.reversalDailyMu.Lock()
	hit, ok := s.reversalDaily[key]
	s.reversalDailyMu.Unlock()
	if ok && (len(hit.bars) >= 15 || s.now().Sub(hit.at) < 30*time.Second) {
		return hit.bars
	}
	provider := req.Provider
	if provider == "all" {
		provider = s.liveProvider()
	}
	var result []tape.ReversalBar
	if s.recorder != nil {
		result = s.recorder.ReversalDaily(ctx, req.Symbol, provider, day)
	}
	var bars []panelDailyBar
	if s.mode == "demo" {
		bars = demoDailyBars(day, 200, day.Location())
	} else if len(result) < 15 && s.dailyBars != nil && (s.mode == "live" || s.mode == "massive") {
		if raw, err := s.dailyBars(ctx, req.Symbol, day, 200); err == nil {
			bars = consecutiveReversalBars(convertDailyBars(raw, day, day.Location()), day)
		}
	}
	if len(result) < 15 && len(bars) < 15 && s.recorder != nil {
		bars, _ = s.localCompletedDailyBars(ctx, req.Symbol, "historical", provider, day, 200, day.Location())
		bars = consecutiveReversalBars(bars, day)
		if len(bars) < 15 && provider == "ibkr" {
			other, _ := s.localCompletedDailyBars(ctx, req.Symbol, "historical", "massive", day, 200, day.Location())
			other = consecutiveReversalBars(other, day)
			if len(other) > len(bars) {
				bars = other
			}
		}
	}
	if len(bars) > len(result) {
		result = nil
		for _, b := range bars {
			result = append(result, tape.ReversalBar{TimeUS: b.StartUS, Open: b.Open, High: b.High, Low: b.Low, Close: b.Close})
		}
		if len(result) >= 15 && s.recorder != nil && (s.mode == "live" || s.mode == "massive") {
			if err := s.recorder.SaveReversalDaily(ctx, req.Symbol, provider, day, result); err != nil {
				log.Printf("could not cache reversal daily baseline for %s", req.Symbol)
			}
		}
	}
	s.reversalDailyMu.Lock()
	if len(s.reversalDaily) >= 64 || s.reversalDaily == nil {
		s.reversalDaily = map[string]reversalDailyEntry{}
	}
	s.reversalDaily[key] = reversalDailyEntry{result, s.now()}
	s.reversalDailyMu.Unlock()
	return result
}

func (s *Server) liveReversalInputs(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	var symbol string
	var read feed.ReversalReader
	for {
		current := s.store.Active()
		if current != symbol || read == nil {
			symbol = current
			read = s.newReversalInputs(feed.ReplayRequest{Symbol: symbol, Source: "live", Provider: s.liveProvider()})
		}
		bounded, cancel := context.WithTimeout(ctx, 25*time.Second)
		if u := read(bounded, s.now().UnixMicro()); u != nil && current == s.store.Active() {
			s.store.SetReversalInputs(current, *u)
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}
