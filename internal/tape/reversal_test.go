package tape

import (
	"math"
	"testing"
	"time"
)

const reversalTestStart int64 = 1_800_000_000_000_000

type reversalFixture struct {
	store *Store
	side  int
}

func newReversalFixture(side int) *reversalFixture {
	f := &reversalFixture{NewStore("ABC", 1000, 1), side}
	session := ReversalSession{StartUS: reversalTestStart, EndUS: reversalTestStart + 8*3600e6, OpenUS: reversalTestStart + 3600e6, CloseUS: reversalTestStart + 7*3600e6, Settings: DefaultReversalSettings()}
	for i := 0; i < 20; i++ {
		c := 47.48 + float64(side*(i-19))
		session.Daily = append(session.Daily, ReversalBar{Open: c + 1, High: c + 2, Low: c - 2, Close: c})
	}
	// Move the other previous-day references away, leaving the pivot at 47.48.
	b := &session.Daily[19]
	b.Close += .30
	b.High -= .30
	b.Open += .5
	f.store.SetReversalInputs("ABC", ReversalUpdate{Session: &session})
	for i := 0; i <= 121; i++ {
		f.print(float64(i), .2, 10)
	}
	return f
}

// Signed offset is positive on the original approach side of the trigger.
func (f *reversalFixture) print(seconds, offset, size float64) Trade {
	p := 47.48 + float64(f.side)*offset
	bid, ask := p, p+.01
	if f.side < 0 {
		bid, ask = p-.01, p
	}
	if offset > 0 {
		if f.side > 0 {
			bid, ask = p-.01, p
		} else {
			bid, ask = p, p+.01
		}
	}
	us := reversalTestStart + int64(seconds*1e6)
	f.store.UpdateQuoteAt("ABC", bid, ask, 100, 100, us)
	return f.store.AddTrade("ABC", time.UnixMicro(us), time.UnixMicro(us), p, size)
}
func TestReversalOnQualifyingPrintAndRepeat(t *testing.T) {
	for _, side := range []int{1, -1} {
		f := newReversalFixture(side)
		f.print(122, .02, 10)
		if f.print(123, -.01, 100).Reversal != nil {
			t.Fatal("bell on break")
		}
		if f.print(124, 0, 10).Reversal != nil {
			t.Fatal("touch confirmed")
		}
		a := f.print(129, .01, 10).Reversal
		if a == nil || math.Abs(a.Trigger-47.48) > 1e-7 || a.Elapsed != 6 || a.Level != "Pivot" || a.Three != side {
			t.Fatalf("side %d bad alert %+v", side, a)
		}
		f.print(131, -.01, 100)
		if f.print(132, .01, 10).Reversal != nil {
			t.Fatal("repeat during chop")
		}
		f.print(150, -.01, 100)
		if f.print(151, .01, 10).Reversal != nil {
			t.Fatal("cooldown alone rearmed")
		}
		for i := 152; i <= 158; i++ {
			f.print(float64(i), .10, 10)
		}
		f.print(159, -.01, 100)
		if f.print(160, .01, 10).Reversal == nil {
			t.Fatal("missing new visit", side)
		}
		if len(f.store.ChartSnapshot("ABC", 1).Reversals) != 2 {
			t.Fatal("reconnect history")
		}
	}
}
func TestReversalStallTimeoutAndFlat(t *testing.T) {
	f := newReversalFixture(1)
	f.print(122, .02, 1)
	f.print(123, -.03, 1)
	f.print(123.8, -.04, 1)
	f.print(125.4, -.05, 1)
	a := f.print(126.1, .01, 1).Reversal
	if a == nil || !a.Stall || a.VolumeRatio >= 1.5 || a.PrintRatio >= 1.5 {
		t.Fatalf("stall-only alert %+v", a)
	}
	f = newReversalFixture(-1)
	f.print(122, .02, 10)
	f.print(123, -.02, 100)
	if f.print(135.01, .01, 10).Reversal != nil {
		t.Fatal("late reclaim")
	}
	f = newReversalFixture(1)
	f.print(122, .02, 1)
	f.print(123, -.03, 1)
	f.print(124.1, -.08, 1)
	if f.print(126.2, .01, 1).Reversal != nil {
		t.Fatal("continuing breakdown scored as stall")
	}
	bars := make([]ReversalBar, 15)
	for i := range bars {
		bars[i] = ReversalBar{High: 51, Low: 49, Close: 50}
	}
	if a, b, _ := dailyReversalLevels(bars); a != 0 || b != 0 {
		t.Fatalf("flat slopes %d %d", a, b)
	}
	for i, v := range []float64{50, 48.8, 47.4, 47.8, 48.2} {
		bars[10+i].Close = v
	}
	if a, b, _ := dailyReversalLevels(bars); a != 1 || b != -1 {
		t.Fatalf("mixed slopes %d %d", a, b)
	}
}
func TestReversalNeedsAFreshBookOnTheReclaim(t *testing.T) {
	f := newReversalFixture(1)
	f.print(122, .02, 10)
	at := time.UnixMicro(reversalTestStart + 123e6)
	// An isolated print can sweep the pivot while the old bid stays above it.
	f.store.AddTrade("ABC", at, at, 47.47, 150)
	if v := f.store.AddTrade("ABC", at, at, 47.49, 10); v.Reversal != nil {
		t.Fatal("reclaimed against the pre-break quote")
	}
	if v := f.print(124, .01, 10); v.Reversal == nil {
		t.Fatal("fresh bid and confirming trade should alert")
	}
}

func TestReversalZoneTriggerAndWidth(t *testing.T) {
	levels := []ReversalLevel{{47.48, "Pivot", 2, 0}, {47.50, "Round", 3, 0}, {47.52, "MA", 2, 0}}
	z := groupReversalLevels(levels, .02)
	if len(z) != 2 || z[0].Price != 47.48 {
		t.Fatal(z)
	}
	for _, v := range z {
		if v.high-v.low > .0200001 {
			t.Fatal("chained zone", v)
		}
	}
	levels = append(levels, ReversalLevel{47.50, "Swing low", 0, 1})
	if z = groupReversalLevels(levels, .02); z[0].Price != 47.50 {
		t.Fatal(z)
	}
}
