package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"time"

	"tape-reading-tool/internal/feed"
	"tape-reading-tool/internal/tape"
)

type expectedRange struct {
	Spot    float64   `json:"spot"`
	ATM     float64   `json:"atm"`
	Dollars float64   `json:"dollars"`
	Percent float64   `json:"percent"`
	Low     float64   `json:"low"`
	High    float64   `json:"high"`
	QuoteAt time.Time `json:"quote_at"`
}
type expectedMoveReply struct {
	Symbol        string         `json:"symbol"`
	Date          string         `json:"date,omitempty"`
	Status        string         `json:"status"`
	OpeningStatus string         `json:"opening_status,omitempty"`
	LastGood      *time.Time     `json:"last_good,omitempty"`
	Opening       *expectedRange `json:"opening,omitempty"`
	Remaining     *expectedRange `json:"remaining,omitempty"`
}

var expectedHTTP = &http.Client{Timeout: 18 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func (s *Server) handleExpectedMove(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		http.Error(w, "GET required", 405)
		return
	}
	if origin := r.Header.Get("Origin"); origin != "" {
		u, e := url.Parse(origin)
		if e != nil || u.Host != r.Host || (u.Scheme != "http" && u.Scheme != "https") {
			http.Error(w, "same origin required", 403)
			return
		}
	}
	symbol := tape.NormalizeSymbol(r.URL.Query().Get("symbol"))
	if symbol == "" || symbol != s.store.Active() {
		http.Error(w, "selected symbol required", 400)
		return
	}
	generation := s.store.Generation(symbol)
	answer := func(status string) { writeJSON(w, 200, expectedMoveReply{Symbol: symbol, Status: status}) }
	base := os.Getenv("TAPE_MARKET_REGIME_URL")
	if base == "" {
		answer("not_configured")
		return
	}
	up, err := url.Parse(base)
	if err != nil || up.Host == "" || (up.Scheme != "http" && up.Scheme != "https") || up.User != nil || up.RawQuery != "" || up.Fragment != "" {
		answer("not_configured")
		return
	}
	q := url.Values{"symbol": {symbol}, "view": {"expected-move"}}
	switch s.mode {
	case "replay", "render":
		reader, ok := s.feed.(*feed.Replay)
		if !ok || reader.Status().PositionUS <= 0 {
			answer("not_recorded")
			return
		}
		at, err := strconv.ParseInt(r.URL.Query().Get("through_us"), 10, 64)
		if err != nil || at <= 0 {
			http.Error(w, "replay clock required", 400)
			return
		}
		q.Set("as_of", time.UnixMicro(min(at, reader.Status().PositionUS)).UTC().Format(time.RFC3339Nano))
	case "massive", "live":
		if s.store.Status().Mode == "replay" || r.URL.Query().Has("through_us") {
			answer("context_changed")
			return
		}
	default:
		answer("offline")
		return
	}
	up.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(r.Context(), "GET", up.String(), nil)
	if err != nil {
		answer("unavailable")
		return
	}
	res, err := expectedHTTP.Do(req)
	if err != nil {
		answer("unavailable")
		return
	}
	defer res.Body.Close()
	var data expectedMoveReply
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 32<<10)).Decode(&data) != nil || data.Symbol != symbol || data.Status == "" {
		answer("unavailable")
		return
	}
	if s.store.Active() != symbol || s.store.Generation(symbol) != generation {
		answer("context_changed")
		return
	}
	writeJSON(w, 200, data)
}
