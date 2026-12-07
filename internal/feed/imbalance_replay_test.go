package feed

import (
	"context"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"tape-reading-tool/internal/config"
	"tape-reading-tool/internal/storage"
	"tape-reading-tool/internal/tape"
)

func TestImbalanceWickReplayAcrossReclaim(t *testing.T) {
	cfg := config.Defaults().Storage
	cfg.Path = filepath.Join(t.TempDir(), "wick.db")
	db, err := storage.Open(cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	const base int64 = 1_800_000_000_000_000
	const minute int64 = 60_000_000
	var rows []storage.TradeRecord
	live := tape.NewStore("TEST", 2, 1)
	for i, v := range []struct {
		ms    int64
		price float64
	}{
		{0, 49}, {59500, 50}, {60000, 50}, {62000, 49.9}, {75000, 50}, {80000, 49.4},
		{119900, 49}, {120000, 49}, {121000, 49.1}, {123000, 49}, {145000, 50.5},
	} {
		us := base + v.ms*1000
		rows = append(rows, storage.TradeRecord{Symbol: "TEST", SequenceID: uint64(i + 1), EventUS: us, ReceivedUS: us, MarketTimeUS: us, Price: v.price, Size: 10, Source: "live", Provider: "massive"})
		live.AddTradeWithRules("TEST", time.UnixMicro(us), time.UnixMicro(us), v.price, 10, tape.MassiveTradeFlags(""), "")
	}
	if err := db.InsertTrades(ctx, rows); err != nil {
		t.Fatal(err)
	}
	want := live.ChartSnapshot("TEST", 1).Imbalances
	if len(want) != 2 || want[0].Extreme != 49.9 || want[1].Extreme != 49.1 {
		t.Fatalf("live wicks %+v", want)
	}
	store := tape.NewStore("TEST", 2, 1)
	r := NewReplay(db, store, "live", "massive", 1)
	request := ReplayRequest{Symbol: "TEST", Source: "live", Provider: "massive", StartUS: base, EndUS: base + 145e6, Speed: 20}
	cue := func(start, target int64) {
		t.Helper()
		if _, err := r.Cue(ctx, request, start, target, false); err != nil {
			t.Fatal(err)
		}
	}
	cue(base+minute+5e6, request.EndUS)
	if got := store.ChartSnapshot("TEST", 1).Imbalances; !reflect.DeepEqual(got, want) {
		t.Fatalf("cue: %+v, want %+v", got, want)
	}
	request.EndUS = want[0].TimeUS
	cue(base+minute+5e6, want[0].TimeUS-1)
	if got := store.ChartSnapshot("TEST", 1).Imbalances; len(got) != 0 {
		t.Fatalf("future wick on backward cue: %+v", got)
	}
	if err := r.Resume(); err != nil {
		t.Fatal(err)
	}
	waitReplayState(t, r, "complete")
	if got := store.ChartSnapshot("TEST", 1).Imbalances; !reflect.DeepEqual(got, want[:1]) {
		t.Fatalf("resume: %+v, want %+v", got, want[:1])
	}
	request.StartUS = want[1].TimeUS - 1
	request.EndUS = base + 145e6
	if err := r.Start(request); err != nil {
		t.Fatal(err)
	}
	waitReplayState(t, r, "complete")
	snap := store.ChartSnapshot("TEST", 2)
	if !reflect.DeepEqual(snap.ImbalanceWarmup, want[:1]) || !reflect.DeepEqual(snap.Imbalances, want) {
		t.Fatalf("restart: warmup %+v, chart %+v", snap.ImbalanceWarmup, snap.Imbalances)
	}
	if snap.Trades[0].Imbalance == nil || *snap.Trades[0].Imbalance != want[1] {
		t.Fatalf("missing audible reclaim trade: %+v", snap.Trades)
	}
}
