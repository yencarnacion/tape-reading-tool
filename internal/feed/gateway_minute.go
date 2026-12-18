package feed

import (
	"context"
	"fmt"
	"net/url"
	"time"

	"tape-reading-tool/internal/storage"
	"tape-reading-tool/internal/tape"
)

// ChartMinute returns just [start, through) for the minute in which the
// subscription started. Never inject historical prints into the live store.
func (f *Gateway) ChartMinute(ctx context.Context, symbol string, start, through time.Time) (storage.MinuteBar, error) {
	var bar storage.MinuteBar
	if f.client == nil || !start.Equal(start.Truncate(time.Minute)) || !through.After(start) || through.Sub(start) > time.Minute {
		return bar, fmt.Errorf("invalid live chart minute")
	}
	if through.Sub(start) == time.Minute {
		bars, err := f.client.Bars(ctx, symbol, "minute", start, through)
		if err != nil {
			return bar, err
		}
		if len(bars) == 1 && bars[0].T == start.UnixMilli() {
			return gatewayBars(bars)[0], nil
		}
		return bar, nil
	}

	// A forming minute has no final aggregate. Use SIP time at the same
	// millisecond boundary as the stream, including volume-only seconds.
	path := fmt.Sprintf("/rest/v3/trades/%s?timestamp.gte=%d&timestamp.lte=%d&sort=timestamp&order=asc&limit=10000",
		url.PathEscape(symbol), start.UnixNano(), through.UnixNano()-1)
	var page struct {
		Results []massiveTrade `json:"results"`
		Next    string         `json:"next_url"`
	}
	if err := f.client.Get(ctx, path, &page); err != nil {
		return bar, err
	}
	// Bound work on very active tickers. The completed-minute check will
	// handle this case without presenting a truncated prefix as complete.
	if page.Next != "" {
		return bar, fmt.Errorf("incomplete chart minute")
	}
	bar.TimeUS = start.UnixMicro()
	var last int64
	for _, tr := range page.Results {
		if tr.SIPTimestamp < start.UnixNano() || tr.SIPTimestamp >= through.UnixNano() || tr.Price <= 0 || tr.Size <= 0 {
			continue
		}
		if tr.SIPTimestamp < last {
			return storage.MinuteBar{}, fmt.Errorf("unordered chart minute")
		}
		last = tr.SIPTimestamp
		bar.AddPrint(tr.Price, tr.Size, tape.MassiveIntradayFlags(formatConditionCodes(tr.Conditions), start))
	}
	return bar, nil
}
