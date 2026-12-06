package tape

import (
	"math"
	"sort"
)

const secondUS int64 = 1_000_000
const priceEpsilon = 1e-8

type ReversalAlert struct {
	Kind        string  `json:"kind"`
	TimeUS      int64   `json:"time_us"`
	MinuteUS    int64   `json:"minute_us"`
	Level       string  `json:"level"`
	Trigger     float64 `json:"trigger"`
	Elapsed     float64 `json:"seconds"`
	VolumeRatio float64 `json:"volume_ratio,omitempty"`
	PrintRatio  float64 `json:"print_ratio,omitempty"`
	Stall       bool    `json:"stall,omitempty"`
	Three       int     `json:"three"`
	Five        int     `json:"five"`
}

type reversalSample struct {
	at     int64
	volume float64
	count  int64
}
type spreadSample struct {
	at    int64
	units int
}
type reversalVisit struct {
	zone                                                 reversalZone
	start, pressureStart                                 int64
	breakQuote                                           uint64
	spread, volumeBase, printBase, volumePeak, printPeak float64
	firstExtreme, laterExtreme                           float64
	stall, laterPressure                                 bool
}
type reversalLock struct {
	zone        reversalZone
	fired, away int64
}

type reversalDetector struct {
	session                ReversalSession
	three, five, side      int
	daily, gex             []ReversalLevel
	gexUntil, gexAsOf      int64
	gexSpot                float64
	structure              reversalStructure
	zones                  []reversalZone
	zoneRevision           uint64
	zoneCell               int
	zoneWidth              float64
	lastPrice              float64
	start, lastUS, quoteUS int64
	quoteSerial            uint64
	halfCentQuotes         bool
	samples                []reversalSample
	spreads                []spreadSample
	spreadCounts           map[int]int
	spreadKeys             []int
	visits                 []reversalVisit
	locks                  []reversalLock
	alerts                 []ReversalAlert
}

func (d *reversalDetector) setSession(s ReversalSession) {
	if s.Settings.ReclaimSeconds <= 0 {
		s.Settings = DefaultReversalSettings()
	}
	*d = reversalDetector{session: s}
	d.three, d.five, d.daily = dailyReversalLevels(s.Daily)
	d.side = d.three
	if d.side == 0 {
		d.side = d.five
	}
	for _, b := range s.Minutes {
		d.structure.complete(b, &d.session)
	}
	d.structure.current = s.Forming
	d.session.Minutes = nil
}
func (d *reversalDetector) setGex(levels []ReversalLevel, until int64) {
	d.gex = levels
	d.gexUntil = until
	d.zones = nil
}
func (d *reversalDetector) clearTape() {
	d.start, d.lastUS, d.quoteUS = 0, 0, 0
	d.lastPrice = 0
	d.samples = nil
	d.spreads = nil
	d.spreadCounts = nil
	d.spreadKeys = nil
	d.visits = nil
	for i := range d.locks {
		d.locks[i].away = 0
	}
}
func (d *reversalDetector) quote(at int64, bid, ask float64) {
	if at < d.session.StartUS || at >= d.session.EndUS || at < d.quoteUS {
		return
	}
	valid := bid > 0 && ask > bid && !math.IsInf(ask, 0)
	gap := at-d.quoteUS > 2*secondUS
	d.quoteUS = at
	d.quoteSerial++
	kept := d.locks[:0]
	for _, lock := range d.locks {
		away := valid && ((d.side == 1 && bid >= lock.zone.high+2*lock.zone.width-priceEpsilon) ||
			(d.side == -1 && ask <= lock.zone.low-2*lock.zone.width+priceEpsilon))
		// The previous bid/ask remained in force until this update. A return
		// just after the deadline can complete the departure on that old quote.
		if !gap && lock.away > 0 && at-lock.fired >= 20*secondUS && at-lock.away >= 5*secondUS {
			continue
		}
		if !away || gap {
			lock.away = 0
		}
		if away {
			if lock.away == 0 {
				lock.away = at
			}
			if at-lock.fired >= 20*secondUS && at-lock.away >= 5*secondUS {
				continue
			}
		}
		kept = append(kept, lock)
	}
	d.locks = kept
	if !valid {
		return
	}
	// Infer a half-cent quote grid from the book, not subpenny executions.
	if !d.halfCentQuotes && bid >= 1 {
		for _, p := range [2]float64{bid, ask} {
			if math.Abs(p*100-math.Floor(p*100)-.5) < 1e-6 {
				d.halfCentQuotes = true
				break
			}
		}
	}
	if d.spreadCounts == nil {
		d.spreadCounts = map[int]int{}
	}
	// Quantize to microdollars to avoid splitting equal spreads by float noise.
	units := int(math.Round((ask - bid) * 1e6))
	if _, exists := d.spreadCounts[units]; !exists {
		i := sort.SearchInts(d.spreadKeys, units)
		d.spreadKeys = append(d.spreadKeys, 0)
		copy(d.spreadKeys[i+1:], d.spreadKeys[i:])
		d.spreadKeys[i] = units
	}
	d.spreadCounts[units]++
	d.spreads = append(d.spreads, spreadSample{at, units})
	d.expireSpreads(at)
}
func (d *reversalDetector) expireSpreads(at int64) {
	for len(d.spreads) > 0 && d.spreads[0].at < at-120*secondUS {
		key := d.spreads[0].units
		d.spreads = d.spreads[1:]
		d.spreadCounts[key]--
		if d.spreadCounts[key] == 0 {
			delete(d.spreadCounts, key)
			i := sort.SearchInts(d.spreadKeys, key)
			d.spreadKeys = append(d.spreadKeys[:i], d.spreadKeys[i+1:]...)
		}
	}
}
func (d *reversalDetector) spreadMedian() float64 {
	n := len(d.spreads)
	sum, lower := 0, 0
	for _, k := range d.spreadKeys {
		sum += d.spreadCounts[k]
		if lower == 0 && sum > (n-1)/2 {
			lower = k
		}
		if sum > n/2 {
			return float64(lower+k) / 2e6
		}
	}
	return 0
}
func (d *reversalDetector) totalsBefore(at int64) reversalSample {
	i := sort.Search(len(d.samples), func(i int) bool { return d.samples[i].at >= at })
	if i == 0 {
		return reversalSample{}
	}
	return d.samples[i-1]
}
func (d *reversalDetector) baseline(at int64) (float64, float64) {
	if at-d.start < 120*secondUS {
		return 0, 0
	}
	var volume, prints [40]float64
	end := d.totalsBefore(at)
	for i := range volume {
		start := d.totalsBefore(at - int64(i+1)*3*secondUS)
		volume[i] = end.volume - start.volume
		prints[i] = float64(end.count - start.count)
		end = start
	}
	sort.Float64s(volume[:])
	sort.Float64s(prints[:])
	return (volume[19] + volume[20]) / 2, (prints[19] + prints[20]) / 2
}
func (d *reversalDetector) addSample(at int64, size float64) reversalSample {
	var last reversalSample
	if n := len(d.samples); n > 0 {
		last = d.samples[n-1]
	}
	last.at = at
	last.volume += size
	last.count++
	d.samples = append(d.samples, last)
	// Preserve one prefix before the lookback for exact subtraction.
	for len(d.samples) > 1 && d.samples[1].at < at-120*secondUS {
		d.samples = d.samples[1:]
	}
	return last
}

func (d *reversalDetector) nearby(p, width float64, at int64) []reversalZone {
	s := &d.structure
	cell := int(math.Floor(p * 2))
	if len(d.gex) > 0 && at > d.gexUntil {
		d.setGex(nil, 0)
	}
	if d.zones != nil && d.zoneRevision == s.revision && cell == d.zoneCell && d.zoneWidth == width {
		return d.zones
	}
	levels := make([]ReversalLevel, 0, 32)
	// A defended dime is already a swing. Other dimes may join a stronger
	// reference but may never start a zone of their own.
	near := func(price float64) bool { return math.Abs(price-p) < 1.5+2*width }
	for i := len(s.swings) - 1; i >= 0; i-- {
		l := s.swings[i]
		if l.side == d.side && near(l.Price) {
			levels = append(levels, l)
		}
	}
	for _, l := range []ReversalLevel{{s.dayLow, "Intraday low", 1, 0}, {s.dayHigh, "Intraday high", 1, 0},
		{s.preHigh, "Premarket high", 1, 0}, {s.preLow, "Premarket low", 1, 0}} {
		if l.Price > 0 && near(l.Price) {
			levels = append(levels, l)
		}
	}
	if s.openingMinutes == 5 && at >= d.session.OpenUS+5*60e6 {
		levels = append(levels, ReversalLevel{s.openingLow, "Opening range low", 1, 0}, ReversalLevel{s.openingHigh, "Opening range high", 1, 0})
	}
	for _, l := range d.daily {
		if near(l.Price) {
			levels = append(levels, l)
		}
	}
	if at >= d.gexAsOf && d.gexSpot > 0 && math.Abs(p/d.gexSpot-1) <= .02 {
		for _, l := range d.gex {
			if near(l.Price) {
				l.rank = 2
				levels = append(levels, l)
			}
		}
	}
	for i := max(1, cell-2); i <= cell+2; i++ {
		levels = append(levels, ReversalLevel{float64(i) / 2, "Round number", 3, 0})
	}
	n := len(levels)
	for _, l := range levels[:n] {
		dime := math.Round(l.Price*10) / 10
		if dime > 0 && math.Abs(dime-l.Price) <= width+priceEpsilon {
			levels = append(levels, ReversalLevel{dime, "Dime", 4, 0})
		}
	}
	d.zones = groupReversalLevels(levels, width)
	d.zoneRevision, d.zoneCell, d.zoneWidth = s.revision, cell, width
	return d.zones
}
func overlaps(a, b reversalZone) bool {
	return a.low <= b.high+priceEpsilon && a.high >= b.low-priceEpsilon
}

func (d *reversalDetector) approach(last, p, atSpread float64, at int64) {
	side := float64(d.side)
	if side*(p-last) >= 0 {
		return
	}
	tick := .01
	if last < 1 {
		tick = .0001
	} else if d.halfCentQuotes {
		tick = .005
	}
	for _, z := range d.nearby(last, max(2*tick, atSpread), at) {
		if z.rank == 4 || side*(last-z.Price) <= priceEpsilon || side*(p-z.Price) > z.width+priceEpsilon {
			continue
		}
		occupied := false
		for _, l := range d.locks {
			if overlaps(z, l.zone) {
				occupied = true
				break
			}
		}
		for _, v := range d.visits {
			if overlaps(z, v.zone) {
				occupied = true
				break
			}
		}
		if !occupied {
			d.visits = append(d.visits, reversalVisit{zone: z, spread: atSpread})
		}
	}
}

func (d *reversalDetector) trade(t Trade, q Quote, quoteUS int64) *ReversalAlert {
	at := t.ReceivedUS
	if at < d.session.StartUS || at >= d.session.EndUS || at < d.lastUS || t.Size <= 0 || !UpdatesVolume(t.Flags) {
		return nil
	}
	if t.ExchangeTimeMS <= 0 || at/1000-t.ExchangeTimeMS > 2000 || t.ExchangeTimeMS-at/1000 > 1000 {
		return nil
	}
	if d.lastUS > 0 && at-d.lastUS > 120*secondUS {
		d.clearTape()
	}
	if d.start == 0 {
		d.start = at
	}
	d.lastUS = at
	total := d.addSample(at, t.Size)
	if !UpdatesOpenClose(t.Flags) {
		return nil
	}
	minute := t.ExchangeTimeMS / 60000 * 60e6
	d.structure.closeBefore(minute, &d.session)
	d.structure.print(minute, t.Price)
	fresh := quoteUS > 0 && at >= quoteUS && at-quoteUS <= 2*secondUS && q.Bid > 0 && q.Ask > q.Bid
	if !fresh {
		q = Quote{}
	}
	if d.side == 0 {
		return nil
	}
	last := d.lastPrice
	d.lastPrice = t.Price
	if last == 0 {
		return nil
	}
	d.expireSpreads(at)
	if spread := d.spreadMedian(); spread > 0 {
		d.approach(last, t.Price, spread, at)
	}
	kept := d.visits[:0]
	var selected *ReversalAlert
	rank := 5
	for i := range d.visits {
		v := &d.visits[i]
		keep, alert := d.observeVisit(v, t, q, total)
		if keep {
			kept = append(kept, *v)
		}
		if alert != nil {
			d.locks = append(d.locks, reversalLock{zone: v.zone, fired: at})
			if v.zone.rank < rank {
				selected, rank = alert, v.zone.rank
			}
		}
	}
	d.visits = kept
	if selected != nil {
		d.alerts = append(d.alerts, *selected)
	}
	return selected
}

func (d *reversalDetector) observeVisit(v *reversalVisit, t Trade, q Quote, total reversalSample) (bool, *ReversalAlert) {
	side, at := float64(d.side), t.ReceivedUS
	if (v.start == 0 && side*(t.Price-v.zone.Price) > 2*v.zone.width) || (v.start > 0 && float64(at-v.start) > d.session.Settings.ReclaimSeconds*1e6) {
		return false, nil
	}
	depth := side * (v.zone.Price - t.Price)
	if v.start == 0 {
		if depth <= priceEpsilon {
			return true, nil
		}
		v.start = at
		v.breakQuote = d.quoteSerial
		v.volumeBase, v.printBase = d.baseline(at)
	}
	window := d.totalsBefore(at - 3*secondUS)
	if v.volumeBase > 0 {
		v.volumePeak = max(v.volumePeak, (total.volume-window.volume)/v.volumeBase)
	}
	if v.printBase > 0 {
		v.printPeak = max(v.printPeak, float64(total.count-window.count)/v.printBase)
	}
	atEdge := (d.side == 1 && math.Abs(t.Price-q.Bid) < priceEpsilon) || (d.side == -1 && math.Abs(t.Price-q.Ask) < priceEpsilon)
	if depth > 0 && atEdge && v.pressureStart == 0 {
		v.pressureStart = at
	}
	if v.pressureStart > 0 {
		elapsed := at - v.pressureStart
		if elapsed < secondUS {
			v.firstExtreme = max(v.firstExtreme, depth)
		} else if elapsed <= 3*secondUS && depth > 0 {
			v.laterExtreme = max(v.laterExtreme, depth)
			if atEdge {
				v.laterPressure = true
			}
		}
		if elapsed >= 3*secondUS && v.laterPressure && v.laterExtreme <= v.firstExtreme+d.session.Settings.StallSpreads*v.spread+priceEpsilon {
			v.stall = true
		}
	}
	reclaimed := d.quoteSerial > v.breakQuote && q.Bid > 0 && q.Ask > q.Bid && depth < -priceEpsilon && ((d.side == 1 && q.Bid >= v.zone.Price-priceEpsilon) || (d.side == -1 && q.Ask <= v.zone.Price+priceEpsilon))
	if !reclaimed {
		return true, nil
	}
	if max(v.volumePeak, v.printPeak) < d.session.Settings.ActivityMultiple && !v.stall {
		return false, nil
	}
	kind := "spring"
	if d.side < 0 {
		kind = "upthrust"
	}
	alert := ReversalAlert{Kind: kind, TimeUS: at, MinuteUS: t.ExchangeTimeMS / 60000 * 60e6,
		Level: v.zone.Name, Trigger: v.zone.Price, Elapsed: float64(at-v.start) / 1e6,
		VolumeRatio: v.volumePeak, PrintRatio: v.printPeak, Stall: v.stall, Three: d.three, Five: d.five}
	return false, &alert
}
