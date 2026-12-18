package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"tape-reading-tool/internal/config"
	"tape-reading-tool/internal/feed"
	"tape-reading-tool/internal/storage"
	"tape-reading-tool/internal/tape"
)

func TestJoinedMinuteThroughGateway(t *testing.T) {
	start := time.Date(2026, 12, 18, 14, 55, 0, 0, time.UTC)
	cut := start.Add(30 * time.Second)
	end := start.Add(time.Minute)
	store := tape.NewStore("RKT", 100, 4)
	live := tape.FeedStatus{Mode: "live", Provider: "massive", Connected: true, State: "realtime", Epoch: 2}
	store.SetStatus(live)
	var calls atomic.Int32
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/rest/v3/trades/RKT":
			q := r.URL.Query()
			if q.Get("timestamp.gte") != fmt.Sprint(start.UnixNano()) ||
				q.Get("timestamp.lte") != fmt.Sprint(cut.UnixNano()-1) || q.Get("order") != "asc" {
				t.Errorf("incorrect market time bounds: %s", r.URL)
			}
			// Odd lot and prior-reference reports contribute volume only.
			// The last two records straddle the exact stream boundary.
			fmt.Fprintf(w, `{"results":[
				{"sip_timestamp":%d,"price":30,"size":1,"conditions":[37]},
				{"sip_timestamp":%d,"price":15.32,"size":750},
				{"sip_timestamp":%d,"price":1,"size":20,"conditions":[22]},
				{"sip_timestamp":%d,"price":15.38,"size":100,"decimal_size":"100.25"},
				{"sip_timestamp":%d,"price":15.375,"size":300}
			]}`, start.UnixNano(), start.Add(time.Second).UnixNano(), start.Add(2*time.Second).UnixNano(), cut.UnixNano()-1, cut.UnixNano())
		case fmt.Sprintf("/rest/v2/aggs/ticker/RKT/range/1/minute/%d/%d", start.UnixMilli(), end.UnixMilli()-1):
			fmt.Fprintf(w, `{"results":[{"t":%d,"o":15.32,"h":15.38,"l":15.32,"c":15.38,"v":44913,"vw":15.3643}]}`, start.UnixMilli())
		default:
			t.Errorf("unexpected gateway request: %s", r.URL)
			http.NotFound(w, r)
		}
	}))
	defer gateway.Close()
	cfg := config.Defaults()
	cfg.MarketDataProvider = "massive"
	cfg.Massive.GatewayURL = gateway.URL
	s := New(cfg, store, feed.NewGateway(cfg.Massive, store, nil))
	now := cut.Add(time.Second)
	s.now = func() time.Time { return now }
	request := func(symbol string, at time.Time, want int) storage.MinuteBar {
		t.Helper()
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/api/chart-minute?symbol="+symbol+"&through_ms="+strconv.FormatInt(at.UnixMilli(), 10), nil)
		s.handleChartMinute(w, r)
		if w.Code != want {
			t.Fatalf("status %d want %d: %s", w.Code, want, w.Body)
		}
		var out struct {
			Symbol    string            `json:"symbol"`
			ThroughMS int64             `json:"through_ms"`
			Bar       storage.MinuteBar `json:"bar"`
		}
		if want == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || out.Symbol != symbol || out.ThroughMS != at.UnixMilli() ||
				out.Bar.TimeUS != start.UnixMicro() || out.Bar.Open != 15.32 || out.Bar.Low != 15.32 || out.Bar.High != 15.38 || out.Bar.Close != 15.38 {
				t.Fatalf("unexpected chart response %s (%v)", w.Body, err)
			}
		}
		return out.Bar
	}
	if bar := request("RKT", cut, 200); bar.Volume != 871.25 {
		t.Fatalf("prefix counted a boundary print or dropped volume: %+v", bar)
	}
	request("RKT", end, 400) // The full bar is still in the future.
	now = end.Add(3 * time.Second)
	if bar := request("RKT", end, 200); bar.Volume != 44913 {
		t.Fatalf("completed bar: %+v", bar)
	}
	if len(store.Snapshot("RKT", 100).Trades) != 0 {
		t.Fatal("chart history leaked into the trade stream")
	}
	request("MSFT", end, 409)
	request("RKT", start, 400)
	for _, field := range []string{"replay", "delayed", "ibkr"} {
		status := live
		switch field {
		case "replay":
			status.Mode = "replay"
		case "delayed":
			status.State = "delayed"
		case "ibkr":
			status.Provider = "ibkr"
		}
		store.SetStatus(status)
		request("RKT", end, 409)
	}
	store.SetStatus(live)
	now = now.Add(-3 * time.Hour)
	request("RKT", now, 204) // No unquoted Form T backfill in extended hours.
	if calls.Load() != 2 {
		t.Fatalf("unexpected provider calls: %d", calls.Load())
	}
}
