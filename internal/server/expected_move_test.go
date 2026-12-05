package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestExpectedMoveProxy(t *testing.T) {
	f := newReplayPanelFixture(t)
	s := f.server
	clock, _, _, _ := s.panelClock()
	var asOf string
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		asOf = q.Get("as_of")
		if q.Get("symbol") != "AAPL" || q.Get("view") != "expected-move" {
			t.Error(q)
		}
		fmt.Fprint(w, `{"symbol":"AAPL","status":"ok","opening_status":"budget_limit","remaining":{"dollars":2,"quote_at":"2026-07-22T14:00:00Z"}}`)
	}))
	defer up.Close()
	t.Setenv("TAPE_MARKET_REGIME_URL", up.URL+"/api/v1/market")
	request := func(query string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		s.handleExpectedMove(w, httptest.NewRequest("GET", "/api/panel-data/expected-move?"+query, nil))
		return w
	}
	w := request(fmt.Sprintf("symbol=AAPL&through_us=%d", clock.Add(time.Hour).UnixMicro()))
	if w.Code != 200 || asOf != clock.UTC().Format(time.RFC3339Nano) {
		t.Fatal(w.Code, w.Body, asOf, clock)
	}
	if request("symbol=SPY").Code != 400 {
		t.Fatal("unselected symbol accepted")
	}
	s = panelServer(t, "massive")
	t.Cleanup(s.gex.close)
	w = request("symbol=AAPL")
	var got expectedMoveReply
	if json.Unmarshal(w.Body.Bytes(), &got) != nil || got.Remaining == nil || got.Remaining.Dollars != 2 || got.OpeningStatus != "budget_limit" || asOf != "" {
		t.Fatal(w.Body)
	}
	t.Setenv("TAPE_MARKET_REGIME_URL", "")
	if !strings.Contains(request("symbol=AAPL").Body.String(), "not_configured") {
		t.Fatal("missing config")
	}
}
