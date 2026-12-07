package tape

import "math"

// ImbalanceWick freezes the initial excursion on the trade that reclaims the open.
type ImbalanceWick struct {
	MinuteUS int64   `json:"minute_us"`
	TimeUS   int64   `json:"time_us"` // market time, on the one-minute chart's clock
	Open     float64 `json:"open"`
	Extreme  float64 `json:"extreme"`
}

type imbalanceDetector struct {
	minuteMS, firstMS, closeMS, lastMS int64
	open, close                        float64
	side                               int // +1 bullish, -1 bearish, zero when disarmed
	limit, extreme                     float64
	alerts                             []ImbalanceWick
}

// Historical bars can establish C1's body. Only an ordered sequence of
// individual trades can establish the excursion and reclaim on C2.
func (d *imbalanceDetector) seed(s *ReversalSession) {
	var bar ReversalBar
	if n := len(s.Minutes); n > 0 {
		bar = s.Minutes[n-1]
	}
	if s.Forming.TimeUS > bar.TimeUS {
		bar = s.Forming
	}
	if bar.Open > 0 && bar.Close > 0 && bar.TimeUS/1000 > d.minuteMS {
		d.minuteMS = bar.TimeUS / 1000
		d.firstMS, d.closeMS, d.lastMS = d.minuteMS, d.minuteMS, d.minuteMS
		d.open, d.close, d.side = bar.Open, bar.Close, 0
	}
}

func (d *imbalanceDetector) start(minute int64, t Trade) {
	body := d.close - d.open
	d.side = 0
	alreadyMarked := len(d.alerts) > 0 && d.alerts[len(d.alerts)-1].MinuteUS >= minute*1000
	if minute == d.minuteMS+60_000 && body != 0 && !alreadyMarked {
		if body > 0 {
			d.side = 1
		} else {
			d.side = -1
		}
		// Allow one rounding unit at the inclusive decimal price boundary.
		d.limit = math.Nextafter(math.FMA(-0.15, body, d.close), math.Inf(-d.side))
	}
	d.minuteMS, d.firstMS, d.closeMS, d.lastMS = minute, t.ExchangeTimeMS, t.ExchangeTimeMS, t.ExchangeTimeMS
	d.open, d.close, d.extreme = t.Price, t.Price, t.Price
}

func (d *imbalanceDetector) trade(t Trade) *ImbalanceWick {
	at, p := t.ExchangeTimeMS, t.Price
	oc, hl := UpdatesOpenClose(t.Flags), UpdatesHighLow(t.Flags)
	if at <= 0 || t.Size <= 0 || !(p > 0) || math.IsInf(p, 0) || (!oc && !hl) {
		return nil
	}
	minute := at / 60_000 * 60_000
	if minute != d.minuteMS {
		if minute > d.minuteMS && oc {
			d.start(minute, t)
		}
		return nil
	}
	if oc {
		if at < d.firstMS {
			d.open, d.firstMS = p, at
		}
		if at >= d.closeMS {
			d.close, d.closeMS = p, at
		}
	}
	if at < d.lastMS {
		// A disordered opening sequence cannot confirm a reclaim. The
		// minute body above still follows the chart’s open/close rules.
		d.side = 0
		return nil
	}
	d.lastMS = at
	if d.side == 0 {
		return nil
	}
	side := float64(d.side)
	if at-minute > 15_000 || side*(p-d.limit) < 0 {
		d.side = 0
		return nil
	}
	move := side * (p - d.open)
	if move < 0 {
		if hl && side*(p-d.extreme) < 0 {
			d.extreme = p
		}
		return nil
	}
	if d.extreme == d.open {
		if move > 0 {
			d.side = 0 // first move was with C1
		}
		return nil
	}
	if !oc {
		return nil
	}
	d.side = 0
	wick := ImbalanceWick{MinuteUS: minute * 1000, TimeUS: at * 1000, Open: d.open, Extreme: d.extreme}
	// A chart displays at most 180 minute bars. Keep extra events across
	// reconnects, independently of the much busier trade ring.
	const historyLimit = 256
	if len(d.alerts) == historyLimit {
		d.alerts = d.alerts[1:]
	}
	d.alerts = append(d.alerts, wick)
	return &wick
}
