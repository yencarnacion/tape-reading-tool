package tape

import (
	"math"
	"sort"
)

// ReversalBar is either a completed daily session or a minute starting at TimeUS.
type ReversalBar struct {
	TimeUS                 int64
	Open, High, Low, Close float64
}

type ReversalLevel struct {
	Price float64
	Name  string
	rank  int // observed swing, session reference, calculated, round number
	side  int // +1 support, -1 resistance, 0 either approach
}

type ReversalSession struct {
	StartUS, EndUS, OpenUS, CloseUS int64
	Daily, Minutes                  []ReversalBar
	Forming                         ReversalBar
	Settings                        ReversalSettings
}

type ReversalSettings struct {
	ActivityMultiple float64 `yaml:"activity_multiple"`
	StallSpreads     float64 `yaml:"stall_spreads"`
	ReclaimSeconds   float64 `yaml:"reclaim_seconds"`
}

func DefaultReversalSettings() ReversalSettings {
	return ReversalSettings{ActivityMultiple: 1.5, StallSpreads: 1, ReclaimSeconds: 12}
}

func slope(bars []ReversalBar, count int) float64 {
	center := float64(count-1) / 2
	var sum, norm float64
	for i, b := range bars[len(bars)-count:] {
		x := float64(i) - center
		sum += x * b.Close
		norm += x * x
	}
	return sum / norm
}

func dailyReversalLevels(bars []ReversalBar) (three, five int, levels []ReversalLevel) {
	if len(bars) < 15 {
		return
	}
	var atr float64
	for i := len(bars) - 14; i < len(bars); i++ {
		b, prev := bars[i], bars[i-1].Close
		atr += max(b.High-b.Low, math.Abs(b.High-prev), math.Abs(b.Low-prev)) / 14
	}
	sign := func(v float64) int {
		if v == 0 || math.Abs(v)+1e-10 < .05*atr {
			return 0
		}
		if v > 0 {
			return 1
		}
		return -1
	}
	three, five = sign(slope(bars, 3)), sign(slope(bars, 5))
	b := bars[len(bars)-1]
	pp := (b.High + b.Low + b.Close) / 3
	rng := b.High - b.Low
	levels = []ReversalLevel{{b.Low, "Prior low", 1, 0}, {b.High, "Prior high", 1, 0}, {b.Close, "Prior close", 1, 0}, {b.Open, "Prior open", 1, 0},
		{pp, "Pivot", 2, 0}, {2*pp - b.High, "S1", 2, 0}, {pp - rng, "S2", 2, 0}, {2*pp - b.Low, "R1", 2, 0}, {pp + rng, "R2", 2, 0}}
	for _, ma := range []struct {
		n    int
		name string
	}{{9, "SMA 9"}, {20, "SMA 20"}, {200, "SMA 200"}} {
		if len(bars) < ma.n {
			continue
		}
		total := 0.0
		for _, b := range bars[len(bars)-ma.n:] {
			total += b.Close
		}
		levels = append(levels, ReversalLevel{total / float64(ma.n), ma.name, 2, 0})
	}
	return
}

type reversalZone struct {
	ReversalLevel
	low, high, width float64
}

// Grow each zone around the highest-priority remaining reference. Test the full
// span on every addition, so a string of nearby levels cannot chain together.
func groupReversalLevels(levels []ReversalLevel, width float64) []reversalZone {
	sort.SliceStable(levels, func(i, j int) bool { return levels[i].rank < levels[j].rank })
	zones := make([]reversalZone, 0, len(levels))
	for _, l := range levels {
		if l.Price <= 0 {
			continue
		}
		best := -1
		distance := math.Inf(1)
		for i, z := range zones {
			d := math.Abs(z.Price - l.Price)
			if max(z.high, l.Price)-min(z.low, l.Price) <= width+1e-8 && d < distance {
				best, distance = i, d
			}
		}
		if best < 0 {
			zones = append(zones, reversalZone{l, l.Price, l.Price, width})
			continue
		}
		zones[best].low = min(zones[best].low, l.Price)
		zones[best].high = max(zones[best].high, l.Price)
	}
	return zones
}

type reversalStructure struct {
	current                                                   ReversalBar
	recent                                                    []ReversalBar
	swings                                                    []ReversalLevel
	preHigh, preLow, openingHigh, openingLow, dayHigh, dayLow float64
	openingMinutes                                            int
	revision                                                  uint64
}

func extendRange(hi, lo *float64, b ReversalBar) {
	*hi = max(*hi, b.High)
	if *lo == 0 || b.Low < *lo {
		*lo = b.Low
	}
}
func (s *reversalStructure) complete(b ReversalBar, session *ReversalSession) {
	if n := len(s.recent); n > 0 && b.TimeUS <= s.recent[n-1].TimeUS {
		return
	}
	if b.High <= 0 || b.Low <= 0 || b.TimeUS < session.StartUS || b.TimeUS >= session.EndUS {
		return
	}
	s.revision++
	if b.TimeUS >= session.OpenUS-330*60e6 && b.TimeUS < session.OpenUS {
		extendRange(&s.preHigh, &s.preLow, b)
	}
	if b.TimeUS >= session.OpenUS && b.TimeUS < session.CloseUS {
		extendRange(&s.dayHigh, &s.dayLow, b)
		if b.TimeUS < session.OpenUS+5*60e6 {
			extendRange(&s.openingHigh, &s.openingLow, b)
			s.openingMinutes++
		}
	}
	s.recent = append(s.recent, b)
	if len(s.recent) < 3 {
		return
	}
	a, p, c := s.recent[0], s.recent[1], s.recent[2]
	s.recent = s.recent[1:]
	if a.TimeUS+60e6 != p.TimeUS || p.TimeUS+60e6 != c.TimeUS {
		return
	}
	if p.Low < a.Low && p.Low <= c.Low {
		s.addSwing(p.Low, "Swing low", 1)
	}
	if p.High > a.High && p.High >= c.High {
		s.addSwing(p.High, "Swing high", -1)
	}
}
func (s *reversalStructure) addSwing(p float64, name string, side int) {
	// Most recently established of equally ranked levels wins.
	for i, l := range s.swings {
		if math.Abs(l.Price-p) < 1e-7 && l.side == side {
			s.swings = append(s.swings[:i], s.swings[i+1:]...)
			break
		}
	}
	s.swings = append(s.swings, ReversalLevel{p, name, 0, side})
}
func (s *reversalStructure) closeBefore(minute int64, session *ReversalSession) {
	if s.current.TimeUS > 0 && minute > s.current.TimeUS {
		s.complete(s.current, session)
		s.current = ReversalBar{}
	}
}
func (s *reversalStructure) print(minute int64, p float64) {
	if s.current.TimeUS == 0 {
		s.current = ReversalBar{minute, p, p, p, p}
		return
	}
	if s.current.TimeUS == minute {
		extendRange(&s.current.High, &s.current.Low, ReversalBar{High: p, Low: p})
		s.current.Close = p
	}
}
