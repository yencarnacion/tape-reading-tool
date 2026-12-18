package storage

import (
	"context"
	"math"

	"tape-reading-tool/internal/tape"
)

// ReconcileMassiveChart prevents an unfiltered historical aggregate from
// restoring a rejected TRF price on chart reload. Never edit provider data
// on disk. Require a matching recorded extreme and matching full volume.
// With incomplete evidence, preserve the provider bar.
func (d *Database) ReconcileMassiveChart(ctx context.Context, symbol string, bars []MinuteBar) {
	const minute = 60_000_000
	symbol = tape.NormalizeSymbol(symbol)
	for i, b := range bars {
		if ctx.Err() != nil {
			return
		}
		if b.Volume <= 0 || b.High-b.Low < max(.10, b.Low*tape.MinTRFGap) {
			continue
		}
		end := b.TimeUS + minute - 1
		rows, err := d.db.QueryContext(ctx, `SELECT price,bid,ask,`+outlierSQL+` FROM trades
 WHERE symbol=? AND source='live' AND provider='massive' AND market_time_us BETWEEN ? AND ?
 AND exchange='4' AND conditions='12' AND (price=? OR price=?)`, symbol, b.TimeUS, end, b.High, b.Low)
		if err != nil {
			return
		}
		rejected := map[float64]bool{}
		for rows.Next() {
			var p, bid, ask float64
			var fresh bool
			if err := rows.Scan(&p, &bid, &ask, &fresh); err != nil {
				rows.Close()
				return
			}
			if fresh && tape.TRFOutlier(p, bid, ask) {
				rejected[p] = true
			}
		}
		rows.Close()
		if rows.Err() != nil {
			return
		}
		if len(rejected) == 0 {
			continue
		}
		clean, err := d.MinuteBars(ctx, symbol, "live", "massive", b.TimeUS, end)
		if err != nil || len(clean) != 1 || math.Abs(clean[0].Volume-b.Volume) > 0.00001 {
			continue
		}
		c := clean[0]
		if c.High > b.High || c.Low < b.Low || c.Low <= 0 {
			continue
		}
		if rejected[b.High] {
			b.High = c.High
		}
		if rejected[b.Low] {
			b.Low = c.Low
		}
		if rejected[b.Open] {
			b.Open = c.Open
		}
		if rejected[b.Close] {
			b.Close = c.Close
		}
		if b.High >= max(b.Open, b.Close) && b.Low <= min(b.Open, b.Close) {
			bars[i] = b
		}
	}
}
