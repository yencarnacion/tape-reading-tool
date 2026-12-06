package storage

import (
	"context"
	"encoding/json"
	"tape-reading-tool/internal/tape"
	"time"
)

// Keep each as-of baseline in the tape database so replay of a live recording
// can reuse the exact daily series, including broker adjustment conventions.
func (d *Database) ReversalDaily(ctx context.Context, symbol, provider string, day time.Time) []tape.ReversalBar {
	var body string
	err := d.db.QueryRowContext(ctx, "SELECT value FROM metadata WHERE key=?", reversalDailyKey(symbol, provider, day)).Scan(&body)
	if err != nil {
		return nil
	}
	var bars []tape.ReversalBar
	if json.Unmarshal([]byte(body), &bars) != nil {
		return nil
	}
	return bars
}
func (d *Database) SaveReversalDaily(ctx context.Context, symbol, provider string, day time.Time, bars []tape.ReversalBar) error {
	body, err := json.Marshal(bars)
	if err != nil {
		return err
	}
	_, err = d.db.ExecContext(ctx, "INSERT OR REPLACE INTO metadata(key,value) VALUES(?,?)", reversalDailyKey(symbol, provider, day), string(body))
	return err
}
func reversalDailyKey(symbol, provider string, day time.Time) string {
	return "reversal-daily-v1/" + symbol + "/" + provider + "/" + day.Format(time.DateOnly)
}
