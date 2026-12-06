package gexbot

import (
	"math"
	"sort"
)

// Archived near/next profiles, read on the receipt clock outside the tape lock.
// The same top-three, 15%-of-peak and 5%-of-spot selection as the chart.
func (s *Service) ReactionStrikes(symbol string, at int64) (prices []float64, until int64, spot float64) {
	if !RTH(at) {
		return
	}
	for _, kind := range Kinds[:2] {
		rows, _ := s.load(symbol, kind, at)
		i := indexAt(rows, at)
		if i < 0 || stale(rows[i], at) {
			continue
		}
		r := rows[i]
		peak := 0.0
		for _, item := range r.Strikes {
			peak = max(peak, math.Abs(item[1]))
		}
		selected := make([][2]float64, 0, 4)
		for _, item := range r.Strikes {
			if item[1] != 0 && math.Abs(item[1]) >= peak*.15 && math.Abs(item[0]/r.Spot-1) <= .05 {
				selected = append(selected, item)
			}
		}
		sort.SliceStable(selected, func(i, j int) bool { return math.Abs(selected[i][1]) > math.Abs(selected[j][1]) })
		for _, item := range selected[:min(3, len(selected))] {
			prices = append(prices, item[0])
		}
		if until == 0 || until > r.TimeMS+MaxAgeMS {
			until = r.TimeMS + MaxAgeMS
		}
		spot = r.Spot
	}
	return
}
