package server

import (
	"context"
	"os"
	"reflect"
	"testing"
	"time"

	"tape-reading-tool/internal/config"
	"tape-reading-tool/internal/feed"
	"tape-reading-tool/internal/storage"
	"tape-reading-tool/internal/tape"
)

// Replay a real selected recording through the live store entry points and an
// independent historical cue. Use a disposable copy of the tape database.
func TestReversalRecordedParity(t *testing.T) {
	path, symbol := os.Getenv("TAPE_REVERSAL_TEST_DB"), os.Getenv("TAPE_REVERSAL_TEST_SYMBOL")
	if path == "" || symbol == "" {
		t.Skip("requires an isolated recording and symbol")
	}
	cfg := config.Defaults()
	cfg.Storage.Path = path
	db, err := storage.Open(cfg.Storage)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	data, err := db.DataRange(ctx, symbol, "live", "massive")
	if err != nil || data.Trades == 0 {
		t.Fatal(data, err)
	}
	req := feed.ReplayRequest{Symbol: symbol, Provider: "massive", Source: "live", StartUS: data.StartUS, EndUS: min(data.EndUS, data.StartUS+12*60e6), Speed: 1}
	original := tape.NewStore(symbol, 2000, 1)
	reconstructed := tape.NewStore(symbol, 2000, 1)
	replay := feed.NewReplay(db, reconstructed, "live", "massive", 1)
	server := New(cfg, reconstructed, replay)
	server.SetMode("replay")
	server.AttachRecorder(db)
	read := server.newReversalInputs(req)
	rows, err := db.Events(ctx, symbol, req.Source, req.Provider, req.StartUS, req.EndUS)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		event, err := storage.ScanEvent(rows)
		if err != nil {
			t.Fatal(err)
		}
		if u := read(ctx, event.EventUS); u != nil {
			original.SetReversalInputs(symbol, *u)
		}
		if event.Kind == "quote" {
			original.UpdateQuoteAt(symbol, event.Bid, event.Ask, event.BidSize, event.AskSize, event.ReceivedUS)
			continue
		}
		original.AddTradeWithRules(symbol, time.UnixMilli(event.ExchangeTimeMS), time.UnixMicro(event.ReceivedUS), event.Price, event.Size, event.Flags, event.Conditions)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	rows.Close()
	expected := original.ChartSnapshot(symbol, 1)
	if len(expected.Reversals) == 0 {
		t.Fatalf("no qualifying examples; %s", expected.ReversalStatus)
	}
	if _, err := replay.Cue(ctx, req, req.StartUS, req.EndUS, false); err != nil {
		t.Fatal(err)
	}
	actual := reconstructed.ChartSnapshot(symbol, 1)
	if !reflect.DeepEqual(actual.Reversals, expected.Reversals) {
		t.Fatalf("replay got %v; live %v", actual.Reversals, expected.Reversals)
	}
	a := actual.Reversals[len(actual.Reversals)/2]
	if _, err := replay.Cue(ctx, req, max(req.StartUS, a.TimeUS-5e6), a.TimeUS-1, false); err != nil {
		t.Fatal(err)
	}
	for _, v := range reconstructed.ChartSnapshot(symbol, 1).Reversals {
		if v.TimeUS >= a.TimeUS {
			t.Fatal("future alert on backward seek")
		}
	}
	t.Logf("%s: %d matching alerts, sample %+v", symbol, len(actual.Reversals), a)
}
