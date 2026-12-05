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
		if r.URL.Path != "/adapter/expected-move" || q.Get("symbol") != "AAPL" || q.Has("view") || r.Header.Get("Authorization") != "Bearer gateway-test" {
			t.Error(q)
		}
		fmt.Fprint(w, `{"symbol":"AAPL","status":"ok","opening_status":"budget_limit","remaining":{"dollars":2,"quote_at":"2026-07-22T14:00:00Z"}}`)
	}))
	defer up.Close()
	s.cfg.Massive.GatewayURL = up.URL + "/adapter"
	s.cfg.Massive.GatewayToken = "gateway-test"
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
	s.cfg.Massive.GatewayURL = up.URL + "/adapter"
	s.cfg.Massive.GatewayToken = "gateway-test"
	w = request("symbol=AAPL")
	var got expectedMoveReply
	if json.Unmarshal(w.Body.Bytes(), &got) != nil || got.Remaining == nil || got.Remaining.Dollars != 2 || got.OpeningStatus != "budget_limit" || asOf != "" {
		t.Fatal(w.Body)
	}
	s.cfg.Massive.GatewayURL = ""
	if !strings.Contains(request("symbol=AAPL").Body.String(), "not_configured") {
		t.Fatal("missing config")
	}
}

func TestExpectedMoveDoesNotBypassUnavailableGateway(t *testing.T) {
	direct := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("Tape contacted the retired direct expected-move endpoint")
	}))
	defer direct.Close()
	t.Setenv("TAPE_MARKET_REGIME_URL", direct.URL)
	gateway := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "upstream unavailable", http.StatusBadGateway)
	}))
	defer gateway.Close()
	s := panelServer(t, "massive")
	t.Cleanup(s.gex.close)
	s.cfg.Massive.GatewayURL = gateway.URL
	w := httptest.NewRecorder()
	s.handleExpectedMove(w, httptest.NewRequest("GET", "/api/panel-data/expected-move?symbol=AAPL", nil))
	var reply expectedMoveReply
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &reply) != nil || reply.Status != "unavailable" || reply.Remaining != nil {
		t.Fatal(w.Code, w.Body)
	}
}
