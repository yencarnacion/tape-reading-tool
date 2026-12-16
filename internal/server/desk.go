package server

import (
	"encoding/json"
	"io"
	"net"
	"net/http"
	"tape-reading-tool/internal/desk"
	"time"
)

func localDesk(r *http.Request) bool {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	h, _, _ := net.SplitHostPort(r.Host)
	return net.ParseIP(host).IsLoopback() && (h == "localhost" || net.ParseIP(h).IsLoopback())
}
func (s *Server) activeChoice(symbol string) desk.Click {
	s.deskMu.Lock()
	defer s.deskMu.Unlock()
	c := s.choice
	if c.Symbol != symbol || !s.deskLive() {
		return desk.Click{}
	}
	return c
}

var mirrorClient = &http.Client{Timeout: 220 * time.Millisecond, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

func mirror(c desk.Click) (v desk.View, ok bool) {
	req, _ := http.NewRequest("GET", "http://127.0.0.1:8176/api/desk-plan", nil)
	req.Header.Set("X-Desk", c.Token)
	resp, err := mirrorClient.Do(req)
	if err != nil {
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == 200 && json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&v) == nil && v.Token == c.Token && v.Symbol == c.Symbol && v.Idea != nil && *v.Idea == *c.Idea {
		ok = true
	}
	return
}
func (s *Server) deskPlan(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !localDesk(r) || r.Header.Get("X-Desk") != "preview" || (r.Header.Get("Origin") != "" && r.Header.Get("Origin") != "http://"+r.Host) {
		http.Error(w, "local only", 403)
		return
	}
	c := s.activeChoice(s.store.Active())
	if c.Token == "" || c.Token != desk.Current().Token || c.Dismissed() {
		writeJSON(w, 200, nil)
		return
	}
	if r.Method == "POST" {
		s.externalControlMu.Lock()
		defer s.externalControlMu.Unlock()
		if c.Idea != nil {
			if v, ok := mirror(c); ok && (v.Phase == "Submitted" || v.Phase == "Open · average fill") {
				http.Error(w, "submission in progress", 409)
				return
			}
		}
		if r.Header.Get("X-Dismiss-Plan") != c.Token || s.activeChoice(s.store.Active()).Token != c.Token || c.Dismiss() != nil {
			http.Error(w, "selection changed", 409)
			return
		}
		writeJSON(w, 200, nil)
		return
	}
	if r.Method != "GET" {
		http.Error(w, "read only", 405)
		return
	}
	v := desk.View{Click: c, Phase: "unavailable", Note: "No current valid signal levels · reselect a fresh setup"}
	if c.Idea != nil {
		m, ok := mirror(c)
		s.deskMu.Lock()
		if ok {
			s.mirrored = c.Token
			v = m
		} else if s.mirrored == c.Token {
			v.Note = "YTT disconnected · levels paused"
		} else if c.Valid(s.now()) {
			v = c.View("Signals only", c.Idea.Entry, c.Rounded())
		}
		s.deskMu.Unlock()
	}
	if s.activeChoice(s.store.Active()).Token != c.Token || c.Dismissed() {
		writeJSON(w, 200, nil)
		return
	}
	writeJSON(w, 200, v)
}

func (s *Server) deskLive() bool {
	m := s.store.Status().Mode
	return (m == "live" || m == "massive") && s.mode != "replay" && s.mode != "demo"
}
