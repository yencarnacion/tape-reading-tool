// Package desk validates the one current, local macOS selection.
// Wire contract shared by Tape and Trade Controller. No broker instructions.
package desk

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type Idea struct {
	ID          string  `json:"id"`
	Symbol      string  `json:"symbol"`
	Setup       string  `json:"setup"`
	Basis       string  `json:"basis"`
	Side        int     `json:"side"`
	At          int64   `json:"at"`
	Entry       float64 `json:"entry"`
	Stop        float64 `json:"stop"`
	Rank        int     `json:"rank"`
	Quality     int     `json:"quality"`
	Provisional bool    `json:"provisional"`
}
type Click struct {
	Token    string `json:"token"`
	Symbol   string `json:"symbol"`
	Selected int64  `json:"selected"`
	Idea     *Idea  `json:"idea,omitempty"`
}
type View struct {
	Click
	Phase  string  `json:"phase"`
	Stop   float64 `json:"effective"`
	Entry  float64 `json:"reference"`
	Target float64 `json:"target"`
	Note   string  `json:"note,omitempty"`
}

var tokenRE = regexp.MustCompile("^[A-F0-9]{8}(-[A-F0-9]{4}){3}-[A-F0-9]{12}$")
var symbolRE = regexp.MustCompile("^[A-Z][A-Z0-9.]{0,9}$")
var lessons = map[string]string{"Hitchhiker": "hh", "Second Chance": "sc", "Backside": "bs", "Fashionably Late": "fl", "Rubberband": "rb", "Yamir · C1": "turn", "Opening range": "orb", "Failed break": "trap", "VWAP pullback": "pull", "Relative break": "rel"}
var ny, _ = time.LoadLocation("America/New_York")

func path(file string) string {
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".daidai", file)
}
func Current() (c Click) {
	f := path("signal-click.json")
	st, e := os.Lstat(f)
	if e != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0077 != 0 || st.Size() > 2048 {
		return
	}
	b, e := os.ReadFile(f)
	if e != nil || json.Unmarshal(b, &c) != nil || !tokenRE.MatchString(c.Token) || !symbolRE.MatchString(c.Symbol) {
		return Click{}
	}
	return c
}
func (c Click) Dismissed() bool {
	b, _ := os.ReadFile(path("signal-dismissed"))
	return c.Token != "" && string(b) == c.Token
}
func (c Click) Dismiss() error {
	if !tokenRE.MatchString(c.Token) || Current().Token != c.Token {
		return fmt.Errorf("selection changed")
	}
	f, e := os.CreateTemp(filepath.Dir(path("signal-dismissed")), ".dismiss-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	_, e = f.WriteString(c.Token)
	err := f.Close()
	if e != nil {
		return e
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path("signal-dismissed"))
}
func (c Click) Fresh(now time.Time) bool {
	return c.Selected > 0 && now.UnixMilli() >= c.Selected && now.UnixMilli()-c.Selected <= 4000
}
func (c Click) Valid(now time.Time) bool {
	p := c.Idea
	if p == nil || p.Symbol != c.Symbol || !symbolRE.MatchString(c.Symbol) || !tokenRE.MatchString(c.Token) || lessons[p.Setup] == "" || (p.Side != 1 && p.Side != -1) || p.Rank < 0 || p.Rank > 10 || p.Quality < 0 || p.Quality > 10 || p.Entry < .01 || p.Stop < .01 || p.Entry > 1e6 || p.Stop > 1e6 || float64(p.Side)*(p.Entry-p.Stop) < .0199999 || 2*p.Entry <= p.Stop {
		return false
	}
	local := now.In(ny)
	day := local.Format("2006-01-02")
	open := time.Date(local.Year(), local.Month(), local.Day(), 9, 30, 0, 0, ny).UnixMilli()
	if p.At < open || p.At > c.Selected || now.UnixMilli() < c.Selected || now.UnixMilli() >= open+23400000 || now.UnixMilli()-p.At > 1200000 || local.Weekday() == time.Saturday || local.Weekday() == time.Sunday {
		return false
	}
	prefix := fmt.Sprintf("%s/%s/%s/%+d/", day, p.Symbol, lessons[p.Setup], p.Side)
	if p.Basis == "edge" {
		n := int((p.At - open) / 60000)
		return n > 0 && p.At == open+int64(n)*60000 && p.ID == prefix+"form/"+strconv.Itoa(n) && now.UnixMilli()-p.At <= 65000
	}
	return (p.Basis == "next" || p.Basis == "trigger") && strings.HasPrefix(p.ID, prefix) && p.ID == prefix+strconv.FormatInt(p.At, 10) && c.Selected-p.At <= 120000
}
func (c Click) Rounded() float64 {
	if c.Idea.Side == 1 {
		return math.Floor(c.Idea.Stop*100+1e-7) / 100
	}
	return math.Ceil(c.Idea.Stop*100-1e-7) / 100
}
func (c Click) View(phase string, entry, stop float64) View {
	v := View{Click: c, Phase: phase, Entry: entry, Stop: stop}
	if stop > 0 && entry > 0 && float64(c.Idea.Side)*(entry-stop) > 1e-8 && 2*entry > stop {
		v.Target = 2*entry - stop
	} else {
		v.Note = "Stop missing or on wrong side"
	}
	return v
}
