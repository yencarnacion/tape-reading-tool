package feed

import (
	"encoding/json"
	"tape-reading-tool/internal/config"
	"tape-reading-tool/internal/marketgateway"
	"tape-reading-tool/internal/tape"
	"testing"
	"time"
)

func TestGatewayTradeConditionsReachTape(t *testing.T) {
	store := tape.NewStore("PCVX", 100, 1)
	f := NewGateway(config.MassiveConfig{}, store, nil)
	now := time.Now().UnixMilli()
	for _, test := range []struct {
		raw   string
		flags uint8
	}{{`{"p":75,"s":100}`, 31}, {`{"p":5,"s":1,"c":[37]}`, 28}, {`{"p":99,"s":200,"c":[10,2,41]}`, 12}, {`{"p":74,"s":100,"c":[32]}`, 12}, {`{"p":1,"s":100,"c":[999]}`, 8}} {
		f.event("PCVX", marketgateway.Event{Symbol: "PCVX", Channel: "T", EventMS: now, Data: json.RawMessage(test.raw)})
		tr := store.Snapshot("PCVX", 1).Trades[0]
		if tr.Flags != test.flags {
			t.Fatalf("%s: %+v", test.raw, tr)
		}
	}
}

func TestMassivePremarketCandles(t *testing.T) {
	store := tape.NewStore("AAOI", 100, 1)
	f := NewGateway(config.MassiveConfig{}, store, nil)
	directStore := tape.NewStore("AAOI", 100, 1)
	direct := NewMassive(config.MassiveConfig{}, directStore, nil)
	for _, tt := range []struct {
		at, conditions string
		want           uint8
	}{
		{"2026-10-08T09:18:00-04:00", "12", 31},
		{"2026-12-17T17:34:28-05:00", "12,22", 12},
		{"2026-10-08T09:19:00-04:00", "14,12,41", 31},
		{"2026-10-08T09:19:01-04:00", "12,37", 28},
		{"2026-10-08T09:19:02-04:00", "2,12", 12},
		{"2026-10-08T09:19:03-04:00", "13", 12},
		{"2026-10-08T09:30:00-04:00", "12", 28},
		{"2026-10-08T09:30:01-04:00", "0,14,41", 31},
	} {
		at, _ := time.Parse(time.RFC3339, tt.at)
		body := json.RawMessage(`{"p":117.18,"s":100,"c":[` + tt.conditions + `]}`)
		f.event("AAOI", marketgateway.Event{Symbol: "AAOI", Channel: "T", EventMS: at.UnixMilli(), Data: body})
		tr := store.Snapshot("AAOI", 1).Trades[0]
		if tr.Flags != tt.want {
			t.Errorf("%s conditions=%s: flags=%d, want %d", tt.at, tt.conditions, tr.Flags, tt.want)
		}
		var raw massiveStreamTrade
		if err := json.Unmarshal(body, &raw); err != nil {
			t.Fatal(err)
		}
		raw.Symbol, raw.Timestamp = "AAOI", at.UnixMilli()
		direct.handleSizedTrade(raw, at.Add(3*time.Hour))
		if got := directStore.Snapshot("AAOI", 1).Trades[0].Flags; got != tt.want {
			t.Errorf("direct feed %s conditions=%s: flags=%d, want %d", tt.at, tt.conditions, got, tt.want)
		}
	}
}

func TestQQQFormTAtFreshQuote(t *testing.T) {
	at := time.UnixMilli(1797598676034)
	for _, v := range []struct {
		price, bid, ask float64
		venue           int32
		age             time.Duration
		want            uint8
	}{
		{666.89, 663.83, 663.91, 4, 30 * time.Millisecond, 12},
		{660.00, 663.83, 663.91, 4, 30 * time.Millisecond, 12},
		{666.89, 666.88, 666.90, 4, 0, 31},
		{666.89, 663.83, 663.91, 4, time.Second, 31},
		{666.89, 663.83, 663.91, 11, 0, 31},
		{666.89, 663.83, 664.50, 4, 0, 31},
		{666.89, 663.83, 0, 4, 0, 31},
	} {
		s := tape.NewStore("QQQ", 32, 1)
		f := NewMassive(config.MassiveConfig{}, s, nil)
		s.UpdateQuoteAt("QQQ", v.bid, v.ask, 10, 10, at.Add(-v.age).UnixMicro())
		f.handleSizedTrade(massiveStreamTrade{Symbol: "QQQ", Price: v.price, Size: 166, Timestamp: at.UnixMilli(), Exchange: v.venue, Conditions: []int32{12}}, at)
		tr := s.Snapshot("QQQ", 1).Trades[0]
		if tr.Flags != v.want {
			t.Errorf("%+v: %+v", v, tr)
		}
	}
}

func TestGatewayTRFBook(t *testing.T) {
	s := tape.NewStore("QQQ", 32, 1)
	f := NewGateway(config.MassiveConfig{}, s, nil)
	at := time.Now()
	f.quote("QQQ", at.UnixMilli(), 663.83, 663.91, 1, 1, at)
	f.event("QQQ", marketgateway.Event{Symbol: "QQQ", Channel: "T", EventMS: at.UnixMilli(), Data: json.RawMessage(`{"p":666.89,"s":166,"x":4,"c":[12]}`)})
	tr := s.Snapshot("QQQ", 1).Trades[0]
	if tr.Flags != 12 || tr.Price != 666.89 || tr.Size != 166 {
		t.Fatal(tr)
	}
}
