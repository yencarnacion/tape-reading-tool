package tape

import (
	"testing"
	"time"
)

func TestImbalanceWick(t *testing.T) {
	const minute = 1_800_000_000_000
	for _, side := range []int{1, -1} {
		for _, tc := range []struct {
			name                 string
			body, depth, reclaim float64
			when                 int64
			want                 bool
		}{
			{"touch at both boundaries", 1, .15, 0, 15000, true},
			{"cross early with very small C1", .01, .001, .02, 50, true},
			{"past depth", 1, .1501, .01, 5000, false},
			{"past deadline", 1, .10, 0, 15001, false},
			{"partial recovery", 1, .10, -.01, 15000, false},
			{"flat C1", 0, .01, 0, 3000, false},
			{"no excursion", 1, 0, .01, 5000, false},
			{"first move follows C1", 1, -.01, 0, 5000, false},
		} {
			t.Run(tc.name, func(t *testing.T) {
				s := NewStore("TEST", 3, 1)
				print := func(ms int64, offset float64) Trade {
					at := time.UnixMilli(minute + ms)
					return s.AddTrade("TEST", at, at, 50+float64(side)*offset, 100)
				}
				print(-60000, -tc.body)
				print(-1, 0)
				print(0, 0)
				print(5, 0)
				if print(10, -tc.depth).Imbalance != nil {
					t.Fatal("fired before reclaim")
				}
				w := print(tc.when, tc.reclaim).Imbalance
				if (w != nil) != tc.want {
					t.Fatalf("side %d wick = %+v", side, w)
				}
				if tc.want {
					want := ImbalanceWick{MinuteUS: minute * 1000, TimeUS: (minute + tc.when) * 1000, Open: 50, Extreme: 50 - float64(side)*tc.depth}
					if *w != want {
						t.Fatalf("got %+v, want %+v", *w, want)
					}
					print(tc.when+1, -2)
					if print(tc.when+2, 0).Imbalance != nil {
						t.Fatal("second chime")
					}
					print(40000, -3)
					got := s.ChartSnapshot("TEST", 1).Imbalances
					if len(got) != 1 || got[0] != want {
						t.Fatalf("lost or repainted wick: %+v", got)
					}
				}
			})
		}
	}
}

func TestImbalanceOpeningSequenceAndPriceRules(t *testing.T) {
	const base = 1_800_000_000_000
	for _, tc := range []struct {
		name                 string
		first, second, third float64
		firstFlags           uint8
		want                 bool
	}{
		{"wrong first move", 50.01, 49.99, 50, 0, false},
		{"breach before a smaller dip", 49.84, 49.99, 50, 0, false},
		{"volume-only away print ignored", 55, 49.99, 50, RulesPresent | TradeVolume, true},
		{"volume-only dip cannot create wick", 49.99, 50, 50, RulesPresent | TradeVolume, false},
		{"range-eligible dip", 49.97, 49.99, 50, RulesPresent | PriceHighLow, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var d imbalanceDetector
			print := func(ms int64, p float64, flags uint8) *ImbalanceWick {
				return d.trade(Trade{ExchangeTimeMS: base + ms, Price: p, Size: 10, Flags: flags})
			}
			print(-60000, 49, 0)
			print(-50, 50, 0)
			print(0, 50, 0)
			print(1000, tc.first, tc.firstFlags)
			print(2000, tc.second, 0)
			if got := print(3000, tc.third, 0); (got != nil) != tc.want {
				t.Fatalf("got %+v", got)
			}
		})
	}
}

func TestImbalanceGapSequenceAndSeed(t *testing.T) {
	const base = 1_800_000_000_000
	for _, tc := range []struct {
		name                                         string
		barAge, openOffset, dipOffset, reclaimOffset int64
		open, dip                                    float64
		want                                         bool
	}{
		{"gap down outside C1 band", 60000, 0, 1000, 2000, 49.86, 49.84, false},
		{"late first trade uses minute clock", 60000, 14000, 14999, 15001, 50, 49.94, false},
		{"same timestamp retains provider order", 60000, 1000, 1000, 1000, 50, 49.95, true},
		{"disordered reclaim", 60000, 1000, 2000, 1500, 50, 49.95, false},
		{"missing adjacent C1", 120000, 0, 1000, 2000, 50, 49.99, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var d imbalanceDetector
			d.seed(&ReversalSession{Minutes: []ReversalBar{{TimeUS: (base - tc.barAge) * 1000, Open: 49, Close: 50}}})
			print := func(ms int64, p float64) *ImbalanceWick {
				return d.trade(Trade{ExchangeTimeMS: base + ms, Price: p, Size: 1})
			}
			print(tc.openOffset, tc.open)
			print(tc.dipOffset, tc.dip)
			if got := print(tc.reclaimOffset, tc.open); (got != nil) != tc.want {
				t.Fatalf("got %+v", got)
			}
		})
	}
}

func TestImbalanceAndReversalCanSharePrint(t *testing.T) {
	for _, side := range []int{1, -1} {
		f := newReversalFixture(side)
		for i := 122; i < 180; i++ {
			f.print(float64(i), .20, 10)
		}
		f.print(180, -.50, 10)
		for i := 181; i < 236; i++ {
			f.print(float64(i), .20, 10)
		}
		f.print(239, .02, 10)
		f.print(240, .02, 10)
		f.print(241, -.01, 150)
		trade := f.print(242, .02, 10)
		if trade.Imbalance == nil || trade.Reversal == nil {
			t.Fatalf("side %d: imbalance=%+v reversal=%+v", side, trade.Imbalance, trade.Reversal)
		}
	}
}
