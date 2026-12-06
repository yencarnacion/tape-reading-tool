package feed

import (
	"context"
	"fmt"
	"time"

	"github.com/massive-com/client-go/v3/rest"
	"github.com/massive-com/client-go/v3/rest/gen"
	"tape-reading-tool/internal/storage"
)

// Direct Massive has the same completed-session context as the gateway and
// broker modes. Use a daily aggregate request rather than replaying old ticks.
func (f *Massive) DailyBars(ctx context.Context, symbol string, before time.Time, limit int) ([]storage.MinuteBar, error) {
	if f.cfg.APIKey == "" || limit < 1 || limit > 365 {
		return nil, fmt.Errorf("daily history unavailable")
	}
	loc, _ := time.LoadLocation("America/New_York")
	day := before.In(loc)
	end := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, loc)
	adjusted := false
	client := rest.NewWithOptions(f.cfg.APIKey, rest.WithTrace(false))
	response, err := client.GetStocksAggregatesWithResponse(ctx, symbol, 1, gen.Day, end.AddDate(0, 0, -limit*2-14).Format(time.DateOnly), end.AddDate(0, 0, -1).Format(time.DateOnly), &gen.GetStocksAggregatesParams{Adjusted: &adjusted, Sort: "asc"})
	if err != nil || rest.CheckResponse(response) != nil || response.JSON200 == nil {
		return nil, fmt.Errorf("daily history unavailable")
	}
	bars := []storage.MinuteBar{}
	if response.JSON200.Results != nil {
		for _, b := range *response.JSON200.Results {
			t := time.UnixMilli(int64(b.Timestamp)).In(loc)
			if t.Before(end) {
				bars = append(bars, storage.MinuteBar{TimeUS: time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC).UnixMicro(), Open: b.O, High: b.H, Low: b.L, Close: b.C, Volume: b.V})
			}
		}
	}
	return bars[max(0, len(bars)-limit):], nil
}
