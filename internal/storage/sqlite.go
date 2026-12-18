package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	_ "modernc.org/sqlite"

	"tape-reading-tool/internal/config"
	"tape-reading-tool/internal/tape"
)

const schema = `
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  event_us INTEGER NOT NULL,
  market_time_us INTEGER NOT NULL,
  sequence_id INTEGER NOT NULL,
  received_us INTEGER NOT NULL DEFAULT 0,
  exchange_time_ms INTEGER NOT NULL DEFAULT 0,
  ring_seq INTEGER NOT NULL DEFAULT 0,
  price REAL NOT NULL,
  size REAL NOT NULL,
  class TEXT NOT NULL DEFAULT 'mid',
  side INTEGER NOT NULL DEFAULT 0,
  bid REAL NOT NULL DEFAULT 0,
  ask REAL NOT NULL DEFAULT 0,
  exchange TEXT NOT NULL DEFAULT '',
  conditions TEXT NOT NULL DEFAULT '',
  feed_type TEXT NOT NULL,
  unreported INTEGER NOT NULL,
  past_limit INTEGER NOT NULL,
  chart_eligible INTEGER NOT NULL,
  chart_exclusion_reason TEXT NOT NULL,
  source TEXT NOT NULL,
  provider TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trades_replay_idx ON trades(symbol, source, provider, event_us, id);
CREATE INDEX IF NOT EXISTS trades_rewind_idx ON trades(symbol, source, provider, ring_seq);
CREATE INDEX IF NOT EXISTS trades_market_time_idx ON trades(symbol, source, provider, market_time_us, sequence_id, id);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  event_us INTEGER NOT NULL,
  received_us INTEGER NOT NULL DEFAULT 0,
  bid REAL NOT NULL DEFAULT 0,
  ask REAL NOT NULL DEFAULT 0,
  bid_size REAL NOT NULL DEFAULT 0,
  ask_size REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  provider TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS quotes_replay_idx ON quotes(symbol, source, provider, event_us, id);
CREATE TABLE IF NOT EXISTS ui_events (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  event_us INTEGER NOT NULL,
  received_us INTEGER NOT NULL,
  kind TEXT NOT NULL,
  value_num REAL NOT NULL DEFAULT 0,
  value_text TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,
  provider TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ui_events_idx ON ui_events(symbol, received_us);
CREATE TABLE IF NOT EXISTS metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS minute_bars (
  symbol TEXT NOT NULL,
  provider TEXT NOT NULL,
  source TEXT NOT NULL,
  minute_us INTEGER NOT NULL,
  open REAL NOT NULL,
  high REAL NOT NULL,
  low REAL NOT NULL,
  close REAL NOT NULL,
  volume REAL NOT NULL,
  dollar_volume REAL NOT NULL DEFAULT 0,
  updated_us INTEGER NOT NULL,
  PRIMARY KEY(symbol, provider, source, minute_us)
);
CREATE INDEX IF NOT EXISTS minute_bars_range_idx ON minute_bars(symbol, provider, source, minute_us);
CREATE TABLE IF NOT EXISTS download_coverage (
  id INTEGER PRIMARY KEY,
  symbol TEXT NOT NULL,
  provider TEXT NOT NULL,
  kind TEXT NOT NULL,
  start_us INTEGER NOT NULL,
  end_us INTEGER NOT NULL,
  completed_us INTEGER NOT NULL,
  row_count INTEGER NOT NULL,
  CHECK(kind IN ('minute_bars','trades','quotes')),
  UNIQUE(symbol, provider, kind, start_us, end_us)
);
CREATE INDEX IF NOT EXISTS download_coverage_range_idx ON download_coverage(symbol, provider, kind, start_us, end_us);
INSERT OR IGNORE INTO metadata(key, value) VALUES ('schema_version', '4');
`

// SchemaVersion is the current layout. Version 3 is migrated additively; other
// historical and future versions are rejected without deleting the database.
const SchemaVersion = "4"

type TradeRecord struct {
	Symbol       string
	EventUS      int64
	MarketTimeUS int64
	SequenceID   uint64
	// RingSeq is the browser-visible sequence the in-memory tape ring assigned
	// to this print, or zero when the print never entered the ring. Live Rewind
	// backfill addresses events by this sequence, so it has to survive the ring.
	RingSeq              uint64
	ReceivedUS           int64
	ExchangeTimeMS       int64
	Price                float64
	Size                 float64
	Class                tape.Classification
	Side                 int8
	Bid                  float64
	Ask                  float64
	Exchange             string
	Conditions           string
	FeedType             string
	Unreported           bool
	PastLimit            bool
	ChartEligible        bool
	ChartExclusionReason string
	QuoteOutlier         bool
	Source               string
	Provider             string
}

type QuoteRecord struct {
	Symbol     string
	EventUS    int64
	ReceivedUS int64
	Bid        float64
	Ask        float64
	BidSize    float64
	AskSize    float64
	Source     string
	Provider   string
}

// UIEventRecord puts a display change on the same receipt timeline as the tape
// so a later rewind or replay can restore the view the trader was looking at.
type UIEventRecord struct {
	Symbol     string
	EventUS    int64
	ReceivedUS int64
	Kind       string
	ValueNum   float64
	ValueText  string
	Source     string
	Provider   string
}

const (
	UIEventSymbol   = "symbol"
	UIEventTickSize = "tick_size"
)

type Event struct {
	Conditions     string
	Flags          uint8
	ID             int64
	Kind           string
	Source         string
	Provider       string
	EventUS        int64
	MarketTimeUS   int64
	SequenceID     uint64
	ReceivedUS     int64
	ExchangeTimeMS int64
	Price          float64
	Size           float64
	Class          tape.Classification
	Side           int8
	Bid            float64
	Ask            float64
	BidSize        float64
	AskSize        float64
	ChartEligible  bool
}

type Range struct {
	Symbol   string `json:"symbol"`
	Source   string `json:"source"`
	Provider string `json:"provider"`
	StartUS  int64  `json:"start_us"`
	EndUS    int64  `json:"end_us"`
	Trades   int64  `json:"trades"`
	Quotes   int64  `json:"quotes"`
}

type MinuteBar struct {
	TimeUS       int64   `json:"time_us"`
	Open         float64 `json:"open"`
	High         float64 `json:"high"`
	Low          float64 `json:"low"`
	Close        float64 `json:"close"`
	Volume       float64 `json:"volume"`
	DollarVolume float64 `json:"dollar_volume"`
}

// AddPrint applies one trade in market-time order. Recorded bars and the
// missing part of a live candle must honor the same independent field rules.
func (b *MinuteBar) AddPrint(price, size float64, flags uint8) {
	if tape.UpdatesOpenClose(flags) {
		if b.Open <= 0 {
			b.Open = price
		}
		b.Close = price
	}
	if tape.UpdatesHighLow(flags) {
		b.High = max(b.High, price)
		if b.Low <= 0 || price < b.Low {
			b.Low = price
		}
	}
	if tape.UpdatesVolume(flags) {
		b.Volume += size
		b.DollarVolume += price * size
	}
}

// SessionTradeStats aggregates only chart-eligible trades that were available
// by an authoritative instant. MarketTimeUS determines RTH membership; the
// receipt/event clock determines when a late report became knowable.
type SessionTradeStats struct {
	Open       float64
	High       float64
	HighTimeUS int64
	Low        float64
	LowTimeUS  int64
	Last       float64
	LastTimeUS int64
	Count      int64
}

type Coverage struct {
	Symbol      string `json:"symbol"`
	Provider    string `json:"provider"`
	Kind        string `json:"kind"`
	StartUS     int64  `json:"start_us"`
	EndUS       int64  `json:"end_us"`
	CompletedUS int64  `json:"completed_us"`
	RowCount    int64  `json:"row_count"`
}

type Interval struct {
	StartUS int64 `json:"start_us"`
	EndUS   int64 `json:"end_us"`
}

type queuedRecord struct {
	trade   *TradeRecord
	quote   *QuoteRecord
	uiEvent *UIEventRecord
}

type Database struct {
	db      *sql.DB
	path    string
	queue   chan queuedRecord
	done    chan struct{}
	batch   int
	flush   time.Duration
	close   sync.Once
	dropped atomic.Uint64
	errMu   sync.RWMutex
	lastErr error

	readerOnce sync.Once
	reader     *sql.DB
	readerErr  error
}

func Open(cfg config.StorageConfig) (*Database, error) {
	if err := os.MkdirAll(filepath.Dir(cfg.Path), 0o755); err != nil {
		return nil, fmt.Errorf("create storage directory: %w", err)
	}
	db, err := sql.Open("sqlite", cfg.Path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(4)
	for _, pragma := range []string{
		"PRAGMA journal_mode=WAL", "PRAGMA synchronous=NORMAL", "PRAGMA temp_store=MEMORY",
		"PRAGMA busy_timeout=5000", "PRAGMA foreign_keys=ON",
	} {
		if _, err := db.Exec(pragma); err != nil {
			db.Close()
			return nil, fmt.Errorf("sqlite %s: %w", pragma, err)
		}
	}
	var oldVersion string
	versionErr := db.QueryRow("SELECT value FROM metadata WHERE key='schema_version'").Scan(&oldVersion)
	if versionErr == nil && oldVersion != "3" && oldVersion != SchemaVersion {
		db.Close()
		return nil, fmt.Errorf("database schema %s is unsupported by this build", oldVersion)
	}
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("initialize sqlite schema: %w", err)
	}
	if versionErr == nil && oldVersion == "3" {
		if _, err := db.Exec("UPDATE metadata SET value=? WHERE key='schema_version'", SchemaVersion); err != nil {
			db.Close()
			return nil, fmt.Errorf("migrate sqlite schema 3 to %s: %w", SchemaVersion, err)
		}
	}
	flush, _ := time.ParseDuration(cfg.FlushInterval)
	result := &Database{
		db: db, path: cfg.Path, queue: make(chan queuedRecord, cfg.QueueSize),
		done: make(chan struct{}), batch: cfg.BatchSize, flush: flush,
	}
	go result.writeLoop()
	return result, nil
}

func (d *Database) Path() string { return d.path }

func (d *Database) RecordTrade(record TradeRecord) bool {
	record.Source = normalizeSource(record.Source)
	record.Provider = normalizeProvider(record.Provider)
	item := queuedRecord{trade: &record}
	select {
	case d.queue <- item:
		return true
	default:
		d.dropped.Add(1)
		return false
	}
}

func (d *Database) RecordQuote(record QuoteRecord) bool {
	record.Source = normalizeSource(record.Source)
	record.Provider = normalizeProvider(record.Provider)
	item := queuedRecord{quote: &record}
	select {
	case d.queue <- item:
		return true
	default:
		d.dropped.Add(1)
		return false
	}
}

// RecordUIEvent shares the non-blocking queue and batched writer the tape uses,
// so capturing a display change cannot add disk I/O to any feed callback.
func (d *Database) RecordUIEvent(record UIEventRecord) bool {
	record.Source = normalizeSource(record.Source)
	record.Provider = normalizeProvider(record.Provider)
	select {
	case d.queue <- queuedRecord{uiEvent: &record}:
		return true
	default:
		d.dropped.Add(1)
		return false
	}
}

func (d *Database) Dropped() uint64 { return d.dropped.Load() }

func (d *Database) LastError() error {
	d.errMu.RLock()
	defer d.errMu.RUnlock()
	return d.lastErr
}

func (d *Database) Close() error {
	d.close.Do(func() { close(d.queue); <-d.done })
	errs := []error{d.LastError(), d.db.Close()}
	if d.reader != nil {
		errs = append(errs, d.reader.Close())
	}
	return errors.Join(errs...)
}

// readOnly returns a connection pool that is separate from the recording pool.
// Live Rewind backfill reads must never compete with the batched writer for the
// recording connections, and WAL makes the concurrent read safe.
func (d *Database) readOnly() (*sql.DB, error) {
	d.readerOnce.Do(func() {
		reader, err := sql.Open("sqlite", "file:"+d.path+"?mode=ro")
		if err != nil {
			d.readerErr = err
			return
		}
		reader.SetMaxOpenConns(2)
		if _, err := reader.Exec("PRAGMA busy_timeout=2000"); err != nil {
			reader.Close()
			d.readerErr = err
			return
		}
		d.reader = reader
	})
	if d.readerErr != nil {
		return nil, d.readerErr
	}
	return d.reader, nil
}

// TradesByRingSeq serves the Live Rewind backfill range that the in-memory ring
// has already overwritten. Rows are matched on the persisted ring sequence and
// restricted to receipts from the running process, because the ring restarts its
// numbering when the program restarts.
func (d *Database) TradesByRingSeq(ctx context.Context, symbol string, fromSeq, toSeq uint64, minReceivedUS int64, limit int, providers ...string) ([]tape.Trade, error) {
	if symbol == "" || fromSeq == 0 || toSeq < fromSeq || limit < 1 {
		return nil, fmt.Errorf("invalid ring sequence range")
	}
	reader, err := d.readOnly()
	if err != nil {
		return nil, err
	}
	provider := "ibkr"
	if len(providers) > 0 {
		provider = providers[0]
	}
	if provider != "ibkr" && provider != "massive" {
		return nil, fmt.Errorf("specific live provider required")
	}
	rows, err := reader.QueryContext(ctx, `SELECT ring_seq,exchange_time_ms,received_us,price,size,class,side,bid,ask,provider,conditions,`+outlierSQL+`
	  FROM trades WHERE symbol=? AND source='live' AND provider=?
	    AND ring_seq>=? AND ring_seq<=? AND received_us>=? AND (chart_eligible=1 OR (provider='massive' AND unreported=0 AND chart_exclusion_reason IN ('','massive_sale_condition','massive_quote_outlier')))
	  ORDER BY ring_seq LIMIT ?`, symbol, provider, fromSeq, toSeq, minReceivedUS, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	trades := make([]tape.Trade, 0, min(limit, 4096))
	for rows.Next() {
		var trade tape.Trade
		var tradeProvider string
		var checkBook bool
		if err := rows.Scan(&trade.Seq, &trade.ExchangeTimeMS, &trade.ReceivedUS, &trade.Price,
			&trade.Size, &trade.Class, &trade.Side, &trade.Bid, &trade.Ask, &tradeProvider, &trade.Conditions, &checkBook); err != nil {
			return nil, err
		}
		trade.Flags = recordedFlags(tradeProvider, trade.Conditions, trade.Price, trade.Size, trade.ExchangeTimeMS*1000, checkBook, trade.Bid, trade.Ask)
		trades = append(trades, trade)
	}
	return trades, rows.Err()
}

func (d *Database) writeLoop() {
	defer close(d.done)
	ticker := time.NewTicker(d.flush)
	defer ticker.Stop()
	items := make([]queuedRecord, 0, d.batch)
	flush := func() {
		if len(items) == 0 {
			return
		}
		if err := d.writeBatch(context.Background(), items); err != nil {
			d.setError(err)
			d.dropped.Add(uint64(len(items)))
		}
		items = items[:0]
	}
	for {
		select {
		case item, ok := <-d.queue:
			if !ok {
				flush()
				return
			}
			items = append(items, item)
			if len(items) >= d.batch {
				flush()
			}
		case <-ticker.C:
			flush()
		}
	}
}

func (d *Database) writeBatch(ctx context.Context, items []queuedRecord) error {
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	tradeStmt, err := tx.PrepareContext(ctx, `INSERT INTO trades
    (symbol,event_us,market_time_us,sequence_id,ring_seq,received_us,exchange_time_ms,price,size,class,side,bid,ask,exchange,conditions,feed_type,unreported,past_limit,chart_eligible,chart_exclusion_reason,source,provider)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer tradeStmt.Close()
	quoteStmt, err := tx.PrepareContext(ctx, `INSERT INTO quotes
    (symbol,event_us,received_us,bid,ask,bid_size,ask_size,source,provider) VALUES (?,?,?,?,?,?,?,?,?)`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer quoteStmt.Close()
	// Display changes are rare next to prints, so their statement is prepared
	// only for the batches that actually contain one.
	var uiStmt *sql.Stmt
	defer func() {
		if uiStmt != nil {
			uiStmt.Close()
		}
	}()
	for _, item := range items {
		if item.trade != nil {
			r := item.trade
			normalizeTradeRecord(r)
			if _, err := tradeStmt.ExecContext(ctx, r.Symbol, r.EventUS, r.MarketTimeUS, r.SequenceID, r.RingSeq, r.ReceivedUS, r.ExchangeTimeMS, r.Price, r.Size, r.Class, r.Side, r.Bid, r.Ask, r.Exchange, r.Conditions, r.FeedType, r.Unreported, r.PastLimit, r.ChartEligible, r.ChartExclusionReason, r.Source, r.Provider); err != nil {
				tx.Rollback()
				return err
			}
		}
		if item.quote != nil {
			r := item.quote
			if _, err := quoteStmt.ExecContext(ctx, r.Symbol, r.EventUS, r.ReceivedUS, r.Bid, r.Ask, r.BidSize, r.AskSize, r.Source, r.Provider); err != nil {
				tx.Rollback()
				return err
			}
		}
		if item.uiEvent != nil {
			r := item.uiEvent
			if uiStmt == nil {
				uiStmt, err = tx.PrepareContext(ctx, `INSERT INTO ui_events
	    (symbol,event_us,received_us,kind,value_num,value_text,source,provider) VALUES (?,?,?,?,?,?,?,?)`)
				if err != nil {
					tx.Rollback()
					return err
				}
			}
			if _, err := uiStmt.ExecContext(ctx, r.Symbol, r.EventUS, r.ReceivedUS, r.Kind, r.ValueNum, r.ValueText, r.Source, r.Provider); err != nil {
				tx.Rollback()
				return err
			}
		}
	}
	return tx.Commit()
}

func (d *Database) InsertTrades(ctx context.Context, records []TradeRecord) error {
	items := make([]queuedRecord, len(records))
	for i := range records {
		records[i].Source = normalizeSource(records[i].Source)
		records[i].Provider = normalizeProvider(records[i].Provider)
		items[i].trade = &records[i]
	}
	return d.writeBatch(ctx, items)
}

func (d *Database) InsertQuotes(ctx context.Context, records []QuoteRecord) error {
	items := make([]queuedRecord, len(records))
	for i := range records {
		records[i].Source = normalizeSource(records[i].Source)
		records[i].Provider = normalizeProvider(records[i].Provider)
		items[i].quote = &records[i]
	}
	return d.writeBatch(ctx, items)
}

// UpsertMinuteBars replaces provider aggregates deterministically. Callers add
// coverage only after the complete provider request has succeeded.
func (d *Database) UpsertMinuteBars(ctx context.Context, symbol, provider string, bars []MinuteBar) error {
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	provider, err := resolveProvider(provider)
	if err != nil {
		return err
	}
	if symbol == "" {
		return fmt.Errorf("a symbol is required")
	}
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx, `INSERT INTO minute_bars
      (symbol,provider,source,minute_us,open,high,low,close,volume,dollar_volume,updated_us)
      VALUES (?,?, 'historical',?,?,?,?,?,?,?,?)
      ON CONFLICT(symbol,provider,source,minute_us) DO UPDATE SET
      open=excluded.open,high=excluded.high,low=excluded.low,close=excluded.close,
      volume=excluded.volume,dollar_volume=excluded.dollar_volume,updated_us=excluded.updated_us`)
	if err != nil {
		tx.Rollback()
		return err
	}
	defer stmt.Close()
	now := time.Now().UnixMicro()
	for _, b := range bars {
		if b.TimeUS <= 0 || b.High < b.Low {
			tx.Rollback()
			return fmt.Errorf("invalid minute bar")
		}
		if _, err := stmt.ExecContext(ctx, symbol, provider, b.TimeUS, b.Open, b.High, b.Low, b.Close, b.Volume, b.DollarVolume, now); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

func (d *Database) MarkCoverage(ctx context.Context, c Coverage) error {
	c.Symbol = strings.ToUpper(strings.TrimSpace(c.Symbol))
	provider, err := resolveProvider(c.Provider)
	if err != nil {
		return err
	}
	c.Provider = provider
	if c.Symbol == "" || !validCoverageKind(c.Kind) || c.StartUS <= 0 || c.EndUS < c.StartUS || c.RowCount < 0 {
		return fmt.Errorf("invalid completed coverage")
	}
	if c.CompletedUS <= 0 {
		c.CompletedUS = time.Now().UnixMicro()
	}
	_, err = d.db.ExecContext(ctx, `INSERT INTO download_coverage(symbol,provider,kind,start_us,end_us,completed_us,row_count)
      VALUES(?,?,?,?,?,?,?) ON CONFLICT(symbol,provider,kind,start_us,end_us) DO UPDATE SET
      completed_us=excluded.completed_us,row_count=excluded.row_count`, c.Symbol, c.Provider, c.Kind, c.StartUS, c.EndUS, c.CompletedUS, c.RowCount)
	return err
}

// InvalidateCoverage removes a range that is about to be replaced while
// preserving completed coverage on either side. This must happen before a
// downloader deletes existing rows: if the replacement later fails, coverage
// must describe the remaining durable data rather than the old successful
// request.
func (d *Database) InvalidateCoverage(ctx context.Context, symbol, provider, kind string, startUS, endUS int64) error {
	provider, err := resolveProvider(provider)
	if err != nil {
		return err
	}
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	if symbol == "" || !validCoverageKind(kind) || startUS <= 0 || endUS < startUS {
		return fmt.Errorf("invalid coverage invalidation")
	}
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT start_us,end_us,completed_us FROM download_coverage
      WHERE symbol=? AND provider=? AND kind=? AND end_us>=? AND start_us<=?`,
		symbol, provider, kind, startUS, endUS)
	if err != nil {
		tx.Rollback()
		return err
	}
	type remainder struct{ start, end, completed int64 }
	remainders := make([]remainder, 0, 4)
	for rows.Next() {
		var existingStart, existingEnd, completed int64
		if err := rows.Scan(&existingStart, &existingEnd, &completed); err != nil {
			rows.Close()
			tx.Rollback()
			return err
		}
		if existingStart < startUS {
			remainders = append(remainders, remainder{existingStart, startUS - 1, completed})
		}
		if existingEnd > endUS {
			remainders = append(remainders, remainder{endUS + 1, existingEnd, completed})
		}
	}
	// Rows.Close reports the driver's close error, never the iteration error, so
	// Err has to be read separately. Without this a truncated read would produce
	// short remainders and the delete below would still commit, destroying
	// coverage for data that is still in the database.
	if err := rows.Err(); err != nil {
		rows.Close()
		tx.Rollback()
		return err
	}
	if err := rows.Close(); err != nil {
		tx.Rollback()
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM download_coverage
      WHERE symbol=? AND provider=? AND kind=? AND end_us>=? AND start_us<=?`,
		symbol, provider, kind, startUS, endUS); err != nil {
		tx.Rollback()
		return err
	}
	for _, item := range remainders {
		table, timestampColumn := kind, "event_us"
		if kind == "minute_bars" {
			table, timestampColumn = "minute_bars", "minute_us"
		}
		var rowCount int64
		if err := tx.QueryRowContext(ctx, `SELECT COUNT(*) FROM `+table+`
		  WHERE symbol=? AND provider=? AND source='historical' AND `+timestampColumn+`>=? AND `+timestampColumn+`<=?`,
			symbol, provider, item.start, item.end).Scan(&rowCount); err != nil {
			tx.Rollback()
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO download_coverage
		  (symbol,provider,kind,start_us,end_us,completed_us,row_count) VALUES(?,?,?,?,?,?,?)
		  ON CONFLICT(symbol,provider,kind,start_us,end_us) DO UPDATE SET
		  completed_us=excluded.completed_us,row_count=excluded.row_count`,
			symbol, provider, kind, item.start, item.end, item.completed, rowCount); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

func validCoverageKind(kind string) bool {
	return kind == "minute_bars" || kind == "trades" || kind == "quotes"
}

func (d *Database) CoverageIntervals(ctx context.Context, symbol, provider, kind string, startUS, endUS int64) (covered, missing []Interval, err error) {
	resolved, err := resolveProvider(provider)
	if err != nil {
		return nil, nil, err
	}
	symbol = strings.ToUpper(strings.TrimSpace(symbol))
	if symbol == "" || startUS <= 0 || endUS < startUS || !validCoverageKind(kind) {
		return nil, nil, fmt.Errorf("invalid coverage requirement")
	}
	rows, err := d.db.QueryContext(ctx, `SELECT start_us,end_us FROM download_coverage
      WHERE symbol=? AND provider=? AND kind=? AND end_us>=? AND start_us<=? ORDER BY start_us,end_us`,
		symbol, resolved, kind, startUS, endUS)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var a, b int64
		if err := rows.Scan(&a, &b); err != nil {
			return nil, nil, err
		}
		if a < startUS {
			a = startUS
		}
		if b > endUS {
			b = endUS
		}
		if len(covered) == 0 || a > covered[len(covered)-1].EndUS+1 {
			covered = append(covered, Interval{a, b})
		} else if b > covered[len(covered)-1].EndUS {
			covered[len(covered)-1].EndUS = b
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	next := startUS
	for _, iv := range covered {
		if iv.StartUS > next {
			missing = append(missing, Interval{next, iv.StartUS - 1})
		}
		if iv.EndUS >= next {
			next = iv.EndUS + 1
		}
	}
	if next <= endUS {
		missing = append(missing, Interval{next, endUS})
	}
	return covered, missing, nil
}

func (d *Database) HasCoverage(ctx context.Context, symbol, provider, kind string, startUS, endUS int64) (bool, error) {
	_, missing, err := d.CoverageIntervals(ctx, symbol, provider, kind, startUS, endUS)
	return err == nil && len(missing) == 0, err
}

// CoverageRecords lists the completed downloads themselves, which is what a
// coverage inspection reports rather than the merged intervals.
func (d *Database) CoverageRecords(ctx context.Context, symbol, provider string) ([]Coverage, error) {
	query := `SELECT symbol,provider,kind,start_us,end_us,completed_us,row_count FROM download_coverage`
	args := []any{}
	conditions := []string{}
	if symbol = strings.ToUpper(strings.TrimSpace(symbol)); symbol != "" {
		conditions = append(conditions, "symbol=?")
		args = append(args, symbol)
	}
	if provider = strings.TrimSpace(provider); provider != "" && !strings.EqualFold(provider, "all") {
		resolved, err := resolveProvider(provider)
		if err != nil {
			return nil, err
		}
		conditions = append(conditions, "provider=?")
		args = append(args, resolved)
	}
	if len(conditions) > 0 {
		query += " WHERE " + strings.Join(conditions, " AND ")
	}
	rows, err := d.db.QueryContext(ctx, query+" ORDER BY symbol,provider,kind,start_us", args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := make([]Coverage, 0, 32)
	for rows.Next() {
		var record Coverage
		if err := rows.Scan(&record.Symbol, &record.Provider, &record.Kind, &record.StartUS, &record.EndUS, &record.CompletedUS, &record.RowCount); err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

// MinuteBarRange reports the cached-bar extent inside a window. The replay chart
// uses it to reach back to context that has no detailed prints, such as a
// premarket session or the previous trading day.
func (d *Database) MinuteBarRange(ctx context.Context, symbol, provider string, startUS, endUS int64) (firstUS, lastUS, count int64, err error) {
	resolved, err := resolveProvider(provider)
	if err != nil {
		return 0, 0, 0, err
	}
	var first, last, total sql.NullInt64
	err = d.db.QueryRowContext(ctx, `SELECT MIN(minute_us),MAX(minute_us),COUNT(*) FROM minute_bars
      WHERE symbol=? AND source='historical' AND provider=? AND minute_us>=? AND minute_us<=?`,
		strings.ToUpper(strings.TrimSpace(symbol)), resolved, startUS, endUS).Scan(&first, &last, &total)
	if err != nil {
		return 0, 0, 0, err
	}
	return first.Int64, last.Int64, total.Int64, nil
}

// RecentMinuteBarStart finds bounded completed-bar context without assuming
// calendar days contain a fixed number of traded minutes.
func (d *Database) RecentMinuteBarStart(ctx context.Context, symbol, provider string, beforeUS int64, limit int) (int64, error) {
	resolved, err := resolveProvider(provider)
	if err != nil {
		return 0, err
	}
	if limit < 1 || limit > 5000 {
		return 0, fmt.Errorf("minute-bar context limit must be 1 through 5000")
	}
	var first sql.NullInt64
	err = d.db.QueryRowContext(ctx, `SELECT MIN(minute_us) FROM (
      SELECT minute_us FROM minute_bars WHERE symbol=? AND source='historical'
      AND provider=? AND minute_us<? ORDER BY minute_us DESC LIMIT ?)`,
		strings.ToUpper(strings.TrimSpace(symbol)), resolved, beforeUS, limit).Scan(&first)
	return first.Int64, err
}

// RecentCachedMinuteBars reads compact aggregates only, never detailed prints.
func (d *Database) RecentCachedMinuteBars(ctx context.Context, symbol, provider string, beforeUS int64, limit int) ([]MinuteBar, error) {
	resolved, err := resolveProvider(provider)
	if err != nil {
		return nil, err
	}
	if limit < 1 || limit > 5000 {
		return nil, fmt.Errorf("invalid candle limit")
	}
	rows, err := d.db.QueryContext(ctx, `SELECT minute_us,open,high,low,close,volume,dollar_volume FROM
	 (SELECT * FROM minute_bars WHERE symbol=? AND provider=? AND source='historical' AND minute_us<?
	 ORDER BY minute_us DESC LIMIT ?) ORDER BY minute_us`, tape.NormalizeSymbol(symbol), resolved, beforeUS, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	bars := make([]MinuteBar, 0, limit)
	for rows.Next() {
		var bar MinuteBar
		if err := rows.Scan(&bar.TimeUS, &bar.Open, &bar.High, &bar.Low, &bar.Close, &bar.Volume, &bar.DollarVolume); err != nil {
			return nil, err
		}
		bars = append(bars, bar)
	}
	return bars, rows.Err()
}

// CachedMinuteBars reads only provider aggregates in [startUS, endUS). RVOL
// must not substitute tick-derived volume for either side of its comparison.
func (d *Database) CachedMinuteBars(ctx context.Context, symbol, provider string, startUS, endUS int64) ([]MinuteBar, error) {
	resolved, err := resolveProvider(provider)
	if err != nil {
		return nil, err
	}
	if startUS <= 0 || endUS <= startUS || endUS-startUS > int64(35*24*time.Hour/time.Microsecond) {
		return nil, fmt.Errorf("invalid aggregate range")
	}
	rows, err := d.db.QueryContext(ctx, `SELECT minute_us,open,high,low,close,volume,dollar_volume
	 FROM minute_bars WHERE symbol=? AND provider=? AND source='historical' AND minute_us>=? AND minute_us<? ORDER BY minute_us`,
		tape.NormalizeSymbol(symbol), resolved, startUS, endUS)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	bars := make([]MinuteBar, 0)
	for rows.Next() {
		var bar MinuteBar
		if err := rows.Scan(&bar.TimeUS, &bar.Open, &bar.High, &bar.Low, &bar.Close, &bar.Volume, &bar.DollarVolume); err != nil {
			return nil, err
		}
		bars = append(bars, bar)
	}
	return bars, rows.Err()
}

// coveredMinute answers the per-minute precedence question from one merged
// interval list instead of one query per minute, which keeps a full session
// chart to a single bounded coverage read.
func coveredMinute(covered []Interval, minuteUS, minuteSize int64) bool {
	for _, interval := range covered {
		if interval.StartUS <= minuteUS && interval.EndUS >= minuteUS+minuteSize-1 {
			return true
		}
	}
	return false
}

func (d *Database) DeleteRange(ctx context.Context, symbol, source, provider string, startUS, endUS int64) error {
	source = normalizeSource(source)
	provider = normalizeProvider(provider)
	tx, err := d.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	for _, table := range []string{"trades", "quotes"} {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+" WHERE symbol=? AND source=? AND provider=? AND event_us>=? AND event_us<=?", symbol, source, provider, startUS, endUS); err != nil {
			tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

func (d *Database) DataRange(ctx context.Context, symbol, source, provider string) (Range, error) {
	filter, args, err := dataFilter(source, provider)
	if err != nil {
		return Range{}, err
	}
	args = append([]any{symbol}, args...)
	query := `SELECT MIN(event_us), MAX(event_us), SUM(trades), SUM(quotes) FROM (
    SELECT event_us, 1 AS trades, 0 AS quotes FROM trades WHERE symbol=? AND ` + filter + `
    UNION ALL
    SELECT event_us, 0 AS trades, 1 AS quotes FROM quotes WHERE symbol=? AND ` + filter + `)`
	queryArgs := append(append([]any{}, args...), args...)
	var start, end sql.NullInt64
	var trades, quotes sql.NullInt64
	if err := d.db.QueryRowContext(ctx, query, queryArgs...).Scan(&start, &end, &trades, &quotes); err != nil {
		return Range{}, err
	}
	return Range{Symbol: symbol, Source: source, Provider: provider, StartUS: start.Int64, EndUS: end.Int64, Trades: trades.Int64, Quotes: quotes.Int64}, nil
}

func (d *Database) Events(ctx context.Context, symbol, source, provider string, startUS, endUS int64) (*sql.Rows, error) {
	filter, sourceArgs, err := dataFilter(source, provider)
	if err != nil {
		return nil, err
	}
	query := `SELECT id,kind,source,provider,event_us,market_time_us,sequence_id,received_us,exchange_time_ms,price,size,class,side,bid,ask,bid_size,ask_size,chart_eligible,conditions,excluded,check_book FROM (
	    SELECT 'trade' AS kind,source,provider,event_us,market_time_us,sequence_id,received_us,exchange_time_ms,price,size,class,side,bid,ask,0 AS bid_size,0 AS ask_size,chart_eligible,conditions,(unreported=1 OR chart_exclusion_reason NOT IN ('','massive_sale_condition','massive_quote_outlier')) AS excluded,` + outlierSQL + ` AS check_book,id
	      FROM trades WHERE symbol=? AND ` + filter + ` AND event_us>=? AND event_us<=?
	    UNION ALL
	    SELECT 'quote' AS kind,source,provider,event_us,event_us AS market_time_us,0 AS sequence_id,received_us,0 AS exchange_time_ms,0 AS price,0 AS size,'' AS class,0 AS side,bid,ask,bid_size,ask_size,1 AS chart_eligible,'' AS conditions,0 AS excluded,0 AS check_book,id
      FROM quotes WHERE symbol=? AND ` + filter + ` AND event_us>=? AND event_us<=?
  ) ORDER BY event_us, CASE kind WHEN 'quote' THEN 0 ELSE 1 END, id`
	args := []any{symbol}
	args = append(args, sourceArgs...)
	args = append(args, startUS, endUS, symbol)
	args = append(args, sourceArgs...)
	args = append(args, startUS, endUS)
	return d.db.QueryContext(ctx, query, args...)
}

// MinuteBars aggregates exact trade prints up to endUS. Keeping this on the
// replay API prevents a browser reload or seek from exposing the unfinished
// portion of the current minute.
func (d *Database) MinuteBars(ctx context.Context, symbol, source, provider string, startUS, endUS int64, availableThroughUS ...int64) ([]MinuteBar, error) {
	filter, filterArgs, err := dataFilter(source, provider)
	if err != nil {
		return nil, err
	}
	query := `SELECT market_time_us,price,size,provider,conditions,bid,ask,` + outlierSQL + ` FROM trades WHERE symbol=? AND ` + filter + ` AND market_time_us>=? AND market_time_us<=? AND (chart_eligible=1 OR (provider='massive' AND unreported=0 AND chart_exclusion_reason IN ('','massive_sale_condition','massive_quote_outlier')))`
	args := []any{symbol}
	args = append(args, filterArgs...)
	args = append(args, startUS, endUS)
	// Forecasts need an independent arrival cutoff as well as a market-time
	// window. Preserve the existing chart aggregation API when no cutoff is set.
	if len(availableThroughUS) > 0 {
		query += ` AND (CASE WHEN source='live' AND received_us>0 THEN received_us ELSE event_us END)<=?`
		args = append(args, availableThroughUS[0])
	}
	query += ` ORDER BY market_time_us,sequence_id,id`
	rows, err := d.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tradeBars := make(map[int64]MinuteBar)
	for rows.Next() {
		var eventUS int64
		var price, size float64
		var tradeProvider, conditions string
		var checkBook bool
		var bid, ask float64
		if err := rows.Scan(&eventUS, &price, &size, &tradeProvider, &conditions, &bid, &ask, &checkBook); err != nil {
			return nil, err
		}
		minuteUS := eventUS - eventUS%int64(time.Minute/time.Microsecond)
		flags := recordedFlags(tradeProvider, conditions, price, size, eventUS, checkBook, bid, ask)
		bar := tradeBars[minuteUS]
		bar.TimeUS = minuteUS
		bar.AddPrint(price, size, flags)
		tradeBars[minuteUS] = bar
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// A provider aggregate is safe only for a minute that has fully elapsed.
	// The forming minute always comes exclusively from eligible prints through
	// endUS, which prevents future high/low/close/volume leakage.
	minuteSize := int64(time.Minute / time.Microsecond)
	currentMinute := endUS - endUS%minuteSize
	cached := make(map[int64]MinuteBar)
	// Cached aggregates only exist for a specific historical provider. Anything
	// else - live recordings, or a combined provider view - stays entirely
	// trade-derived, exactly as it was before bars were cached.
	resolved, resolveErr := resolveProvider(provider)
	useCached := source == "historical" && !strings.EqualFold(provider, "all") && resolveErr == nil
	if useCached {
		barRows, err := d.db.QueryContext(ctx, `SELECT minute_us,open,high,low,close,volume,dollar_volume FROM minute_bars
          WHERE symbol=? AND source='historical' AND provider=? AND minute_us>=? AND minute_us<? ORDER BY minute_us`,
			symbol, resolved, startUS-startUS%minuteSize, currentMinute)
		if err != nil {
			return nil, err
		}
		for barRows.Next() {
			var b MinuteBar
			if err := barRows.Scan(&b.TimeUS, &b.Open, &b.High, &b.Low, &b.Close, &b.Volume, &b.DollarVolume); err != nil {
				barRows.Close()
				return nil, err
			}
			cached[b.TimeUS] = b
		}
		// Close does not surface an iteration error, and silently dropping cached
		// bars would quietly shorten the chart instead of failing the request.
		if err := barRows.Err(); err != nil {
			barRows.Close()
			return nil, err
		}
		if err := barRows.Close(); err != nil {
			return nil, err
		}
	}
	// One bounded coverage read answers the precedence question for every minute
	// in the window. Exact trade-derived data wins whenever a completed download
	// proves the whole minute is present; otherwise the provider aggregate stands
	// alone, so the two sources are never added together.
	var tradeCoverage []Interval
	if len(tradeBars) > 0 && useCached {
		var err error
		tradeCoverage, _, err = d.CoverageIntervals(ctx, symbol, resolved, "trades", startUS-startUS%minuteSize, endUS)
		if err != nil {
			return nil, err
		}
	}
	for minute, b := range tradeBars {
		if b.Open <= 0 || b.Close <= 0 {
			continue
		}
		if minute == currentMinute {
			cached[minute] = b
			continue
		}
		complete := !useCached || coveredMinute(tradeCoverage, minute, minuteSize)
		if complete || cached[minute].TimeUS == 0 {
			cached[minute] = b
		}
	}
	keys := make([]int64, 0, len(cached))
	for minute := range cached {
		if minute <= currentMinute {
			keys = append(keys, minute)
		}
	}
	sort.Slice(keys, func(i, j int) bool { return keys[i] < keys[j] })
	bars := make([]MinuteBar, 0, len(keys))
	for _, minute := range keys {
		bars = append(bars, cached[minute])
	}
	return bars, nil
}

func (d *Database) EligibleSessionTradeStats(ctx context.Context, symbol, source, provider string, marketStartUS, marketEndUS, throughUS int64) (SessionTradeStats, error) {
	filter, filterArgs, err := dataFilter(source, provider)
	if err != nil {
		return SessionTradeStats{}, err
	}
	query := `SELECT market_time_us,price,size,provider,conditions,bid,ask,` + outlierSQL + `,CASE WHEN source='live' AND received_us>0 THEN received_us ELSE event_us END AS available_us
      FROM trades WHERE symbol=? AND ` + filter + ` AND market_time_us>=? AND market_time_us<=? AND (chart_eligible=1 OR (provider='massive' AND unreported=0 AND chart_exclusion_reason IN ('','massive_sale_condition','massive_quote_outlier')))
      AND (CASE WHEN source='live' AND received_us>0 THEN received_us ELSE event_us END)<=?
      ORDER BY available_us,sequence_id,id`
	args := []any{strings.ToUpper(strings.TrimSpace(symbol))}
	args = append(args, filterArgs...)
	args = append(args, marketStartUS, marketEndUS, throughUS)
	rows, err := d.db.QueryContext(ctx, query, args...)
	if err != nil {
		return SessionTradeStats{}, err
	}
	defer rows.Close()
	var result SessionTradeStats
	for rows.Next() {
		var marketUS, availableUS int64
		var price, size float64
		var tradeProvider, conditions string
		var checkBook bool
		var bid, ask float64
		if err := rows.Scan(&marketUS, &price, &size, &tradeProvider, &conditions, &bid, &ask, &checkBook, &availableUS); err != nil {
			return SessionTradeStats{}, err
		}
		flags := recordedFlags(tradeProvider, conditions, price, size, marketUS, checkBook, bid, ask)
		oc, hl := tape.UpdatesOpenClose(flags), tape.UpdatesHighLow(flags)
		if !oc && !hl {
			continue
		}
		if oc {
			if result.Open <= 0 {
				result.Open = price
			}
			if marketUS >= result.LastTimeUS {
				result.Last, result.LastTimeUS = price, marketUS
			}
		}
		if hl && (result.High <= 0 || price > result.High) {
			result.High, result.HighTimeUS = price, marketUS
		}
		if hl && (result.Low <= 0 || price < result.Low) {
			result.Low, result.LowTimeUS = price, marketUS
		}
		result.Count++
	}
	return result, rows.Err()
}

func ScanEvent(rows *sql.Rows) (Event, error) {
	var event Event
	var excluded, checkBook bool
	err := rows.Scan(&event.ID, &event.Kind, &event.Source, &event.Provider, &event.EventUS, &event.MarketTimeUS, &event.SequenceID, &event.ReceivedUS, &event.ExchangeTimeMS, &event.Price, &event.Size, &event.Class, &event.Side, &event.Bid, &event.Ask, &event.BidSize, &event.AskSize, &event.ChartEligible, &event.Conditions, &excluded, &checkBook)

	if event.Kind == "trade" && event.Provider == "massive" {
		if event.ExchangeTimeMS > 0 {
			event.MarketTimeUS = event.ExchangeTimeMS * 1000
		}
		event.Flags = recordedFlags(event.Provider, event.Conditions, event.Price, event.Size, event.MarketTimeUS, checkBook, event.Bid, event.Ask)
		if excluded {
			event.Flags = tape.RulesPresent
		}
		event.ChartEligible = tape.UpdatesOpenClose(event.Flags)
	}
	return event, err
}

// New writes preserve the decision. For older recordings, check the
// indexed quote history only for off-market TRF reports. Use exactly the
// recorded book, and never borrow a quote from after the execution arrived.
var outlierSQL = fmt.Sprintf(`CASE
 WHEN chart_exclusion_reason='massive_quote_outlier' THEN 1
 WHEN provider='massive' AND source='live' AND exchange='4' AND conditions='12'
 AND (price>ask+0.10 OR price<bid-0.10) AND bid>0 AND ask>bid THEN EXISTS (
 SELECT 1 FROM quotes q WHERE q.symbol=trades.symbol AND q.source='live' AND q.provider='massive'
 AND q.event_us BETWEEN trades.event_us-%d AND trades.event_us
 AND q.bid=trades.bid AND q.ask=trades.ask)
 ELSE 0 END`, tape.QuoteWindowUS)

func recordedFlags(provider, conditions string, price, size float64, marketUS int64, checkBook bool, bid, ask float64) uint8 {
	if provider != "massive" {
		return 0
	}
	if ok, _ := tape.ChartEligibility(tape.TradeEligibilityInput{Price: price, Size: size}); !ok {
		return tape.RulesPresent
	}
	flags := tape.MassiveIntradayFlags(conditions, time.UnixMicro(marketUS))
	if checkBook && tape.TRFOutlier(price, bid, ask) {
		return flags &^ (tape.PriceOpenClose | tape.PriceHighLow | tape.PriceLast)
	}
	return flags
}

func normalizeTradeRecord(r *TradeRecord) {
	if r.MarketTimeUS <= 0 {
		r.MarketTimeUS = r.EventUS
	}
	if r.ReceivedUS <= 0 {
		r.ReceivedUS = r.EventUS
	}
	if r.EventUS <= 0 {
		r.EventUS = r.ReceivedUS
	}
	if r.ExchangeTimeMS <= 0 {
		r.ExchangeTimeMS = r.MarketTimeUS / 1000
	}
	if r.FeedType == "" {
		r.FeedType = tape.FeedLast
	}
	if r.Provider == "massive" && !r.Unreported && (r.ChartExclusionReason == "" || r.ChartExclusionReason == "massive_sale_condition") {
		flags := recordedFlags(r.Provider, r.Conditions, r.Price, r.Size, r.MarketTimeUS, r.QuoteOutlier, r.Bid, r.Ask)
		r.ChartEligible = tape.UpdatesOpenClose(flags)
		if r.QuoteOutlier {
			r.ChartExclusionReason = "massive_quote_outlier"
		} else if !r.ChartEligible {
			r.ChartExclusionReason = "massive_sale_condition"
		}
	}
	if !r.ChartEligible && r.ChartExclusionReason == "" {
		r.ChartEligible, r.ChartExclusionReason = tape.ChartEligibility(tape.TradeEligibilityInput{FeedType: r.FeedType, Price: r.Price, Size: r.Size, Unreported: r.Unreported})
	}
}

func (d *Database) setError(err error) {
	d.errMu.Lock()
	d.lastErr = err
	d.errMu.Unlock()
}

func normalizeSource(source string) string {
	if source == "historical" {
		return source
	}
	return "live"
}

func normalizeProvider(provider string) string {
	if provider == "massive" {
		return provider
	}
	return "ibkr"
}

// resolveProvider is the strict form used by the externally reachable coverage
// and minute-bar APIs. normalizeProvider coerces anything it does not recognise
// to ibkr, which is safe for internal callers that only pass canonical values
// but would silently answer a request about the wrong provider.
func resolveProvider(provider string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "ibkr":
		return "ibkr", nil
	case "massive":
		return "massive", nil
	}
	return "", fmt.Errorf("provider must be ibkr or massive")
}

func dataFilter(source, provider string) (string, []any, error) {
	var clause string
	var args []any
	switch strings.ToLower(source) {
	case "live", "historical":
		clause = "source=?"
		args = append(args, strings.ToLower(source))
	case "all":
		clause = "source IN ('live','historical')"
	default:
		return "", nil, fmt.Errorf("invalid source %q", source)
	}
	switch strings.ToLower(provider) {
	case "ibkr", "massive":
		clause += " AND provider=?"
		args = append(args, strings.ToLower(provider))
	case "all":
		clause += " AND provider IN ('ibkr','massive')"
	default:
		return "", nil, fmt.Errorf("invalid provider %q", provider)
	}
	return clause, args, nil
}
