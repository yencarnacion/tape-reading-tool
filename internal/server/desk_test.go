package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"tape-reading-tool/internal/config"
	"tape-reading-tool/internal/desk"
	"tape-reading-tool/internal/tape"
	"testing"
	"time"
)

type deskTransport func(*http.Request) (*http.Response, error)

func (f deskTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func TestDeskOfflineEditAndDismiss(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	os.Mkdir(home+"/.daidai", 0700)
	now := time.UnixMilli(1797346800000)
	// Derive a synthetic selection ID from the fixture clock.
	selectionID := fmt.Sprintf("00000000-0000-4000-8000-%012X", now.UnixMilli())
	c := desk.Click{Symbol: "ABC", Token: selectionID, Selected: now.UnixMilli(), Idea: &desk.Idea{Symbol: "ABC", Side: 1, Setup: "Second Chance", ID: "2026-12-15/ABC/sc/+1/1797346799000", At: 1797346799000, Basis: "next", Entry: 100.1, Stop: 99, Quality: 8, Rank: 6}}
	data, _ := json.Marshal(c)
	os.WriteFile(home+"/.daidai/signal-click.json", data, 0600)
	store := tape.NewStore("ABC", 100, 4)
	store.SetStatus(tape.FeedStatus{Mode: "massive", Connected: true})
	s := New(config.Defaults(), store, &stubFeed{})
	s.now = func() time.Time { return now }
	old := mirrorClient
	defer func() { mirrorClient = old }()
	online, manual := false, false
	mirrorClient = &http.Client{Transport: deskTransport(func(r *http.Request) (*http.Response, error) {
		if !online {
			return nil, errors.New("offline")
		}
		if r.Method != "GET" || r.Header.Get("X-Desk") != c.Token {
			t.Fatal("bad mirror")
		}
		v := c.View("YTT draft", 100.1, 99.5)
		if manual {
			v = desk.View{Click: c, Phase: "Manual stop", Note: "Manual stop · signal levels paused"}
		}
		b, _ := json.Marshal(v)
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(string(b)))}, nil
	})}
	call := func(method, token string, h http.HandlerFunc) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "http://127.0.0.1:8097/", strings.NewReader(`{"symbol":"ABC","desk_token":"`+c.Token+`"}`))
		r.RemoteAddr = "127.0.0.1:9000"
		r.Header.Set("X-Desk", "preview")
		r.Header.Set("X-Dismiss-Plan", token)
		w := httptest.NewRecorder()
		h(w, r)
		return w
	}
	if w := call("POST", "", s.handleTicker); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	view := func() desk.View {
		var v desk.View
		json.Unmarshal(call("GET", "", s.deskPlan).Body.Bytes(), &v)
		return v
	}
	if view().Phase != "Signals only" || view().Idea.Rank != 6 {
		t.Fatal(view())
	}
	online = true
	if view().Stop != 99.5 {
		t.Fatal(view())
	}
	manual = true
	if v := view(); v.Phase != "Manual stop" || v.Target != 0 || v.Stop != 0 {
		t.Fatalf("manual override must retire old signal levels: %+v", v)
	}
	online = false
	if view().Target != 0 {
		t.Fatal("stale")
	}
	if call("POST", "older", s.deskPlan).Code != 409 || call("POST", c.Token, s.deskPlan).Code != 200 || view().Token != "" || store.Active() != "ABC" {
		t.Fatal("dismiss")
	}
}

func TestDeskFeedModes(t *testing.T) {
	st := tape.NewStore("ABC", 100, 4)
	s := New(config.Defaults(), st, &stubFeed{})
	for _, mode := range []string{"live", "massive", "replay", "demo", ""} {
		st.SetStatus(tape.FeedStatus{Mode: mode, Connected: true})
		if s.deskLive() != (mode == "live" || mode == "massive") {
			t.Error(mode)
		}
	}
}
