package tape

import (
	"math"
	"strings"
	"sync"
	"time"
)

type Classification string

const (
	BelowBid Classification = "below"
	AtBid    Classification = "bid"
	Between  Classification = "mid"
	AtAsk    Classification = "ask"
	AboveAsk Classification = "above"
)

type Trade struct {
	Imbalance      *ImbalanceWick `json:"imbalance,omitempty"`
	Reversal       *ReversalAlert `json:"reversal,omitempty"`
	Flags          uint8          `json:"f,omitempty"`
	Conditions     string         `json:"conditions,omitempty"`
	Seq            uint64         `json:"s"`
	ExchangeTimeMS int64          `json:"t"`
	ReceivedUS     int64          `json:"r"`
	Price          float64        `json:"p"`
	Size           float64        `json:"z"`
	Class          Classification `json:"c"`
	Side           int8           `json:"d"`
	Bid            float64        `json:"b,omitempty"`
	Ask            float64        `json:"a,omitempty"`
}

type Quote struct {
	DayVolume     float64 `json:"day_volume,omitempty"`
	DayVolumeMS   int64   `json:"day_volume_ms,omitempty"`
	Bid           float64 `json:"bid"`
	Ask           float64 `json:"ask"`
	BidSize       float64 `json:"bid_size"`
	AskSize       float64 `json:"ask_size"`
	PreviousClose float64 `json:"previous_close"`
	LastPrice     float64 `json:"last_price,omitempty"`
	LastTimeMS    int64   `json:"last_time_ms,omitempty"`
}

type FeedStatus struct {
	Epoch     uint64 `json:"epoch,omitempty"`
	Provider  string `json:"provider,omitempty"`
	Mode      string `json:"mode"`
	State     string `json:"state"`
	Message   string `json:"message,omitempty"`
	Connected bool   `json:"connected"`
	UpdatedMS int64  `json:"updated_ms"`
}

type Snapshot struct {
	ImbalanceWarmup []ImbalanceWick `json:"-"`
	Imbalances      []ImbalanceWick `json:"imbalances,omitempty"`

	ReversalWarmup []ReversalAlert    `json:"-"`
	Reversals      []ReversalAlert    `json:"reversals,omitempty"`
	ReversalStatus string             `json:"reversal_status,omitempty"`
	Absorption     AbsorptionSnapshot `json:"absorption"`
	Symbol         string             `json:"symbol"`
	Quote          Quote              `json:"quote"`
	Trades         []Trade            `json:"trades"`
	History        []string           `json:"history"`
	Status         FeedStatus         `json:"status"`
	Generation     uint64             `json:"generation"`
}

type Store struct {
	mu          sync.RWMutex
	tapes       map[string]*symbolTape
	active      string
	history     []string
	ringSize    int
	historySize int
	status      FeedStatus
}

type symbolTape struct {
	imbalance       imbalanceDetector
	imbalanceWarmup []ImbalanceWick

	reversal       reversalDetector
	reversalWarmup []ReversalAlert // immutable after a replay start or seek
	absorption     AbsorptionDetector
	quoteUS        int64
	mu             sync.RWMutex
	symbol         string
	items          []Trade
	start          int
	count          int
	nextSeq        uint64
	quote          Quote
	lastMarketMS   int64
	lastPrice      float64
	lastSide       int8
	generation     uint64
}

func NewStore(defaultSymbol string, ringSize, historySize int) *Store {
	symbol := NormalizeSymbol(defaultSymbol)
	s := &Store{
		tapes: make(map[string]*symbolTape), active: symbol,
		ringSize: ringSize, historySize: historySize,
		status: FeedStatus{State: "starting", UpdatedMS: time.Now().UnixMilli()},
	}
	s.tapes[symbol] = newSymbolTape(symbol, ringSize)
	s.history = []string{symbol}
	return s
}

func NormalizeSymbol(value string) string {
	value = strings.ToUpper(strings.TrimSpace(value))
	if len(value) < 1 || len(value) > 16 {
		return ""
	}
	for _, r := range value {
		if (r < 'A' || r > 'Z') && (r < '0' || r > '9') && r != '.' && r != '-' {
			return ""
		}
	}
	return value
}

func (s *Store) Activate(symbol string) bool {
	symbol = NormalizeSymbol(symbol)
	if symbol == "" {
		return false
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.tapes[symbol]; !ok {
		s.tapes[symbol] = newSymbolTape(symbol, s.ringSize)
	}
	s.active = symbol
	history := []string{symbol}
	for _, item := range s.history {
		if item != symbol && len(history) < s.historySize {
			history = append(history, item)
		}
	}
	s.history = history
	return true
}

func (s *Store) Active() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.active
}

func (s *Store) Symbols() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]string(nil), s.history...)
}

func (s *Store) SetStatus(status FeedStatus) {
	status.UpdatedMS = time.Now().UnixMilli()
	s.mu.Lock()
	s.status = status
	s.mu.Unlock()
}

func (s *Store) Status() FeedStatus {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.status
}

func (s *Store) UpdateQuote(symbol string, bid, ask, bidSize, askSize float64) Quote {
	tape := s.getOrCreate(symbol)
	if tape == nil {
		return Quote{}
	}
	tape.mu.Lock()
	if bid > 0 {
		tape.quote.Bid = bid
	}
	if ask > 0 {
		tape.quote.Ask = ask
	}
	if bidSize >= 0 {
		tape.quote.BidSize = bidSize
	}
	if askSize >= 0 {
		tape.quote.AskSize = askSize
	}
	quote := tape.quote
	tape.mu.Unlock()
	return quote
}

// ClearTopOfBook removes a quote across gateway gaps without erasing the
// separately sourced previous-session reference close.
func (s *Store) ClearTopOfBook(symbol string) {
	t := s.getOrCreate(symbol)
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.absorption = AbsorptionDetector{}
	t.reversal.clearTape()
	t.imbalance = imbalanceDetector{alerts: t.imbalance.alerts}
	t.quoteUS = 0
	t.quote = Quote{PreviousClose: t.quote.PreviousClose, LastPrice: t.quote.LastPrice, LastTimeMS: t.quote.LastTimeMS}
}

// UpdateLastPrice hydrates the display from a provider snapshot without adding
// a synthetic print to the tape, volume, candles, recorder, or audio stream.
func (s *Store) UpdateLastPrice(symbol string, price float64, marketMS int64) {
	t := s.getOrCreate(symbol)
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	t.updateLastPriceLocked(price, marketMS)
}

func (t *symbolTape) updateLastPriceLocked(price float64, marketMS int64) {
	if price <= 0 || math.IsNaN(price) || math.IsInf(price, 0) || marketMS <= 0 || marketMS < t.quote.LastTimeMS {
		return
	}
	t.quote.LastPrice = price
	t.quote.LastTimeMS = marketMS
}

// UpdateDayVolume keeps the provider's accumulated counter separate from candle
// volumes. Price eligibility and minute-bar coverage must not truncate a day total.
func (s *Store) UpdateDayVolume(symbol string, volume float64, atMS int64) {
	if volume < 0 || math.IsNaN(volume) || math.IsInf(volume, 0) || atMS <= 0 {
		return
	}
	t := s.getOrCreate(symbol)
	if t == nil {
		return
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if atMS < t.quote.DayVolumeMS {
		return
	}
	t.quote.DayVolume, t.quote.DayVolumeMS = volume, atMS
}

// UpdatePreviousClose records the reference close supplied by the market-data feed.
func (s *Store) UpdatePreviousClose(symbol string, previousClose float64) {
	tape := s.getOrCreate(symbol)
	if tape == nil || previousClose <= 0 {
		return
	}
	tape.mu.Lock()
	tape.quote.PreviousClose = previousClose
	tape.mu.Unlock()
}

func (s *Store) AddTrade(symbol string, exchangeTime time.Time, received time.Time, price, size float64) Trade {
	tape := s.getOrCreate(symbol)
	if tape == nil || price <= 0 || size < 0 {
		return Trade{}
	}
	return tape.add(exchangeTime, received, price, size)
}

func (s *Store) AddRecordedTrade(symbol string, exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64) Trade {
	tape := s.getOrCreate(symbol)
	if tape == nil || price <= 0 || size < 0 {
		return Trade{}
	}
	return tape.addRecorded(exchangeTime, received, price, size, class, side, bid, ask)
}

// Quote reads only the current top of book. The live tick callback needs the
// quote for every print, and Snapshot copies the whole ring to return it, so
// this accessor keeps that path O(1) and allocation-free.
func (s *Store) Quote(symbol string) Quote {
	s.mu.RLock()
	tape := s.tapes[symbol]
	s.mu.RUnlock()
	if tape == nil {
		return Quote{}
	}
	tape.mu.RLock()
	defer tape.mu.RUnlock()
	return tape.quote
}

func (s *Store) Snapshot(symbol string, limit int) Snapshot { return s.snapshot(symbol, limit, false) }
func (s *Store) ChartSnapshot(symbol string, limit int) Snapshot {
	return s.snapshot(symbol, limit, true)
}
func (s *Store) snapshot(symbol string, limit int, chart bool) Snapshot {
	s.mu.RLock()
	if symbol == "" {
		symbol = s.active
	}
	tape := s.tapes[symbol]
	history := append([]string(nil), s.history...)
	status := s.status
	s.mu.RUnlock()
	if tape == nil {
		return Snapshot{Symbol: symbol, History: history, Status: status}
	}
	result := tape.snapshot(limit, chart)
	result.Symbol, result.History, result.Status = symbol, history, status
	return result
}

func (s *Store) Generation(symbol string) uint64 {
	s.mu.RLock()
	tape := s.tapes[symbol]
	s.mu.RUnlock()
	if tape == nil {
		return 0
	}
	return tape.Generation()
}

// Sink accepts reconstructed events. A live sink writes straight into the
// published tape; Rebuild hands out a detached one instead.
type Sink interface {
	UpdateQuote(bid, ask, bidSize, askSize float64)
	AddTrade(exchangeTime, received time.Time, price, size float64)
	AddRecordedTrade(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64)
}

// SymbolSink writes into the published tape for one symbol, which is what an
// ordinary streaming feed wants.
func (s *Store) SymbolSink(symbol string) Sink { return storeSink{store: s, symbol: symbol} }

type storeSink struct {
	store  *Store
	symbol string
}

// RebuildStage is a detached, ring-bounded symbol tape. Callers can stream an
// arbitrarily busy warmup into it without retaining the event set in memory,
// then publish the completed state in one atomic swap.
type RebuildStage struct {
	store              *Store
	symbol             string
	previous           *symbolTape
	previousGeneration uint64
	previousNextSeq    uint64
	previousQuote      Quote
	tape               *symbolTape
}

// PrepareRebuild starts a replacement of one symbol. Nothing the caller streams
// into the stage is visible until Commit, so a connected browser never observes
// a partially rebuilt symbol: the previous generation stays published until the
// new one is complete, and the finished state then arrives as a single snapshot
// instead of a burst of deltas that the audio path would sound as fresh prints.
// Sequence numbers continue past the replaced tape so a stale delta can never be
// mistaken for a new one. A nil result means the symbol was not usable.
func (s *Store) PrepareRebuild(symbol string) *RebuildStage {
	symbol = NormalizeSymbol(symbol)
	if symbol == "" {
		return nil
	}
	s.mu.RLock()
	previous := s.tapes[symbol]
	s.mu.RUnlock()
	staged := newSymbolTape(symbol, s.ringSize)
	var previousGeneration, previousNextSeq uint64
	var previousQuote Quote
	if previous != nil {
		previous.mu.RLock()
		previousGeneration = previous.generation
		previousNextSeq = previous.nextSeq
		previousQuote = previous.quote
		staged.generation = previousGeneration + 1
		staged.nextSeq = previousNextSeq
		staged.quote.PreviousClose = previousQuote.PreviousClose
		previous.mu.RUnlock()
	}
	return &RebuildStage{store: s, symbol: symbol, previous: previous,
		previousGeneration: previousGeneration, previousNextSeq: previousNextSeq,
		previousQuote: previousQuote, tape: staged}
}

func (r *RebuildStage) UpdateQuote(bid, ask, bidSize, askSize float64) {
	r.tape.UpdateQuote(bid, ask, bidSize, askSize)
}

func (r *RebuildStage) AddTrade(exchangeTime, received time.Time, price, size float64) {
	r.tape.AddTrade(exchangeTime, received, price, size)
}

func (r *RebuildStage) AddRecordedTrade(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64) {
	r.tape.AddRecordedTrade(exchangeTime, received, price, size, class, side, bid, ask)
}

// Commit publishes only if the symbol still points at the tape this stage was
// based on. That protects callers beyond Replay's own generation check from an
// older staged rebuild overwriting a newer publication.
func (r *RebuildStage) Commit() bool {
	if r == nil || r.store == nil || r.tape == nil {
		return false
	}
	s := r.store
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tapes[r.symbol] != r.previous {
		return false
	}
	// A writer can mutate the published tape without replacing its pointer.
	// Refuse that stale stage too, or its copied counter could reuse a sequence
	// assigned while the rebuild was in progress and discard that write.
	if r.previous != nil {
		r.previous.mu.RLock()
		unchanged := r.previous.generation == r.previousGeneration &&
			r.previous.nextSeq == r.previousNextSeq && r.previous.quote == r.previousQuote
		r.previous.mu.RUnlock()
		if !unchanged {
			return false
		}
	}
	s.tapes[r.symbol] = r.tape
	s.active = r.symbol
	history := []string{r.symbol}
	for _, item := range s.history {
		if item != r.symbol && len(history) < s.historySize {
			history = append(history, item)
		}
	}
	s.history = history
	return true
}

func (w storeSink) UpdateQuote(bid, ask, bidSize, askSize float64) {
	w.store.UpdateQuote(w.symbol, bid, ask, bidSize, askSize)
}

func (w storeSink) AddTrade(exchangeTime, received time.Time, price, size float64) {
	w.store.AddTrade(w.symbol, exchangeTime, received, price, size)
}

func (w storeSink) AddRecordedTrade(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64) {
	w.store.AddRecordedTrade(w.symbol, exchangeTime, received, price, size, class, side, bid, ask)
}

// Clear resets one symbol without reusing sequence numbers. Generation tells
// connected browsers to discard the previous replay before new prints arrive.
func (s *Store) Clear(symbol string) {
	tape := s.getOrCreate(symbol)
	if tape == nil {
		return
	}
	tape.mu.Lock()
	tape.start = 0
	tape.count = 0
	tape.quote = Quote{}
	tape.lastMarketMS = 0
	tape.lastPrice = 0
	tape.lastSide = 0
	tape.absorption = AbsorptionDetector{}
	tape.reversal = reversalDetector{}
	tape.reversalWarmup = nil
	tape.imbalance = imbalanceDetector{}
	tape.imbalanceWarmup = nil
	tape.quoteUS = 0
	tape.generation++
	tape.mu.Unlock()
}

// Since reports the generation the delivered prints came from. A caller that
// checked the generation in a separate call would otherwise be able to observe
// the old generation and then read prints out of a tape that has since been
// replaced, delivering a whole reconstruction as incremental prints.
func (s *Store) Since(symbol string, seq uint64, limit int) (trades []Trade, quote Quote, dropped uint64, more bool, generation uint64) {
	s.mu.RLock()
	tape := s.tapes[symbol]
	s.mu.RUnlock()
	if tape == nil {
		return nil, Quote{}, 0, false, 0
	}
	return tape.since(seq, limit)
}

// Range serves an explicit sequence window for Live Rewind backfill. The read is
// bounded by limit and reports the ring's own extent so the caller knows which
// part of the requested window has to come from durable storage instead. Holding
// the read lock for a bounded copy keeps this identical in character to the
// WebSocket Since path, so a rewind cannot stall the feed callback.
func (s *Store) Range(symbol string, fromSeq, toSeq uint64, limit int) (trades []Trade, quote Quote, oldest, newest uint64, more bool) {
	s.mu.RLock()
	tape := s.tapes[symbol]
	s.mu.RUnlock()
	if tape == nil {
		return nil, Quote{}, 0, 0, false
	}
	return tape.rangeSeq(fromSeq, toSeq, limit)
}

func (s *Store) getOrCreate(symbol string) *symbolTape {
	symbol = NormalizeSymbol(symbol)
	if symbol == "" {
		return nil
	}
	s.mu.RLock()
	tape := s.tapes[symbol]
	s.mu.RUnlock()
	if tape != nil {
		return tape
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if tape = s.tapes[symbol]; tape == nil {
		tape = newSymbolTape(symbol, s.ringSize)
		s.tapes[symbol] = tape
	}
	return tape
}

func newSymbolTape(symbol string, size int) *symbolTape {
	return &symbolTape{symbol: symbol, items: make([]Trade, size), nextSeq: 1, generation: 1}
}

func (t *symbolTape) Generation() uint64 {
	t.mu.RLock()
	defer t.mu.RUnlock()
	return t.generation
}

// The Sink methods let a detached tape be filled by exactly the same code path
// that fills a published one, so a reconstruction cannot drift from a replay.
func (t *symbolTape) UpdateQuote(bid, ask, bidSize, askSize float64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if bid > 0 {
		t.quote.Bid = bid
	}
	if ask > 0 {
		t.quote.Ask = ask
	}
	if bidSize >= 0 {
		t.quote.BidSize = bidSize
	}
	if askSize >= 0 {
		t.quote.AskSize = askSize
	}
}

func (t *symbolTape) AddTrade(exchangeTime, received time.Time, price, size float64) {
	if price <= 0 || size < 0 {
		return
	}
	t.add(exchangeTime, received, price, size)
}

func (t *symbolTape) AddRecordedTrade(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64) {
	if price <= 0 || size < 0 {
		return
	}
	t.addRecorded(exchangeTime, received, price, size, class, side, bid, ask)
}

func (t *symbolTape) add(exchangeTime, received time.Time, price, size float64) Trade {
	t.mu.Lock()
	defer t.mu.Unlock()
	class := classify(price, t.quote.Bid, t.quote.Ask)
	side := direction(class, price, t.lastPrice, t.lastSide)
	return t.appendLocked(exchangeTime, received, price, size, class, side, t.quote.Bid, t.quote.Ask, 0, "")
}

func (t *symbolTape) addRecorded(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64) Trade {
	t.mu.Lock()
	defer t.mu.Unlock()
	if class == "" {
		class = classify(price, t.quote.Bid, t.quote.Ask)
	}
	if bid <= 0 {
		bid = t.quote.Bid
	}
	if ask <= 0 {
		ask = t.quote.Ask
	}
	return t.appendLocked(exchangeTime, received, price, size, class, side, bid, ask, 0, "")
}

func (t *symbolTape) appendLocked(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64, flags uint8, conditions string) Trade {
	trade := Trade{
		Seq: t.nextSeq, ExchangeTimeMS: exchangeTime.UnixMilli(), ReceivedUS: received.UnixMicro(),
		Price: price, Size: size, Class: class, Side: side, Bid: bid, Ask: ask, Flags: flags, Conditions: conditions,
	}
	t.absorption.Add(trade, t.quoteUS)
	trade.Reversal = t.reversal.trade(trade, t.quote, t.quoteUS)
	trade.Imbalance = t.imbalance.trade(trade)
	t.nextSeq++
	if UpdatesLastPrice(flags) && size > 0 {
		t.updateLastPriceLocked(price, exchangeTime.UnixMilli())
	}
	if t.count < len(t.items) {
		idx := (t.start + t.count) % len(t.items)
		t.items[idx] = trade
		t.count++
	} else {
		t.items[t.start] = trade
		t.start = (t.start + 1) % len(t.items)
	}
	if UpdatesOpenClose(flags) && exchangeTime.UnixMilli() >= t.lastMarketMS {
		t.lastPrice = price
		t.lastMarketMS = exchangeTime.UnixMilli()
		if side != 0 {
			t.lastSide = side
		}
	}
	return trade
}

func (t *symbolTape) snapshot(limit int, chart bool) Snapshot {
	t.mu.RLock()
	defer t.mu.RUnlock()
	if limit <= 0 || limit > t.count {
		limit = t.count
	}
	result := make([]Trade, limit)
	first := t.count - limit
	for i := range result {
		result[i] = t.items[(t.start+first+i)%len(t.items)]
	}
	snap := Snapshot{ImbalanceWarmup: t.imbalanceWarmup, ReversalWarmup: t.reversalWarmup, Trades: result, Quote: t.quote, Generation: t.generation, Absorption: t.absorption.Snapshot(), ReversalStatus: t.reversal.status()}
	if chart {
		snap.Imbalances = append([]ImbalanceWick(nil), t.imbalance.alerts...)
		snap.Reversals = append([]ReversalAlert(nil), t.reversal.alerts...)
	}
	return snap
}

func (t *symbolTape) since(seq uint64, limit int) ([]Trade, Quote, uint64, bool, uint64) {
	t.mu.RLock()
	defer t.mu.RUnlock()
	if t.count == 0 || limit <= 0 {
		return nil, t.quote, 0, false, t.generation
	}
	oldest := t.items[t.start].Seq
	wanted := seq + 1
	var dropped uint64
	if wanted < oldest {
		dropped = oldest - wanted
		wanted = oldest
	}
	newest := t.nextSeq - 1
	if wanted > newest {
		return nil, t.quote, dropped, false, t.generation
	}
	available := int(newest - wanted + 1)
	count := available
	if count > limit {
		count = limit
	}
	result := make([]Trade, count)
	offset := int(wanted - oldest)
	for i := range result {
		result[i] = t.items[(t.start+offset+i)%len(t.items)]
	}
	return result, t.quote, dropped, available > count, t.generation
}

func (t *symbolTape) rangeSeq(fromSeq, toSeq uint64, limit int) ([]Trade, Quote, uint64, uint64, bool) {
	t.mu.RLock()
	defer t.mu.RUnlock()
	if t.count == 0 {
		return nil, t.quote, 0, 0, false
	}
	oldest := t.items[t.start].Seq
	newest := t.nextSeq - 1
	if fromSeq < oldest {
		fromSeq = oldest
	}
	if toSeq > newest {
		toSeq = newest
	}
	if limit <= 0 || fromSeq > toSeq {
		return nil, t.quote, oldest, newest, false
	}
	available := int(toSeq - fromSeq + 1)
	count := min(available, limit)
	result := make([]Trade, count)
	offset := int(fromSeq - oldest)
	for i := range result {
		result[i] = t.items[(t.start+offset+i)%len(t.items)]
	}
	return result, t.quote, oldest, newest, available > count
}

func classify(price, bid, ask float64) Classification {
	if bid <= 0 || ask <= 0 {
		return Between
	}
	epsilon := math.Max(math.Abs(price), 1) * 1e-9
	if price < bid-epsilon {
		return BelowBid
	}
	if math.Abs(price-bid) <= epsilon {
		return AtBid
	}
	if price > ask+epsilon {
		return AboveAsk
	}
	if math.Abs(price-ask) <= epsilon {
		return AtAsk
	}
	return Between
}

func direction(class Classification, price, lastPrice float64, lastSide int8) int8 {
	switch class {
	case BelowBid, AtBid:
		return -1
	case AtAsk, AboveAsk:
		return 1
	}
	if lastPrice > 0 {
		if price > lastPrice {
			return 1
		}
		if price < lastPrice {
			return -1
		}
	}
	return lastSide
}

func (s *Store) AddTradeWithRules(symbol string, exchangeTime, received time.Time, price, size float64, flags uint8, conditions string) Trade {
	return s.AddMassiveTrade(symbol, exchangeTime, received, price, size, flags, conditions, 0)
}

// AddMassiveTrade evaluates venue rules under the same lock as the stored book.
func (s *Store) AddMassiveTrade(symbol string, exchangeTime, received time.Time, price, size float64, flags uint8, conditions string, venue int32) Trade {
	t := s.getOrCreate(symbol)
	if t == nil || price <= 0 || size < 0 || math.IsNaN(price) || math.IsInf(price, 0) {
		return Trade{}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	bid, ask := t.quote.Bid, t.quote.Ask
	if t.quoteUS > 0 {
		flags = MassiveQuoteFlags(flags, venue, conditions, price, bid, ask, received.UnixMicro()-t.quoteUS)
	}
	class := classify(price, bid, ask)
	return t.appendLocked(exchangeTime, received, price, size, class, direction(class, price, t.lastPrice, t.lastSide), bid, ask, flags, conditions)
}
func (t *symbolTape) addRules(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64, flags uint8, conditions string) Trade {
	t.mu.Lock()
	defer t.mu.Unlock()
	if class == "" {
		bid, ask = t.quote.Bid, t.quote.Ask
		class = classify(price, bid, ask)
		side = direction(class, price, t.lastPrice, t.lastSide)
	}
	return t.appendLocked(exchangeTime, received, price, size, class, side, bid, ask, flags, conditions)
}

// Optional sink extension preserves condition policy through staged replay.
func (w storeSink) AddTradeRules(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64, flags uint8, conditions string) {
	if t := w.store.getOrCreate(w.symbol); t != nil {
		t.addRules(exchangeTime, received, price, size, class, side, bid, ask, flags, conditions)
	}
}
func (r *RebuildStage) AddTradeRules(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64, flags uint8, conditions string) {
	r.tape.addRules(exchangeTime, received, price, size, class, side, bid, ask, flags, conditions)
}
func (t *symbolTape) AddTradeRules(exchangeTime, received time.Time, price, size float64, class Classification, side int8, bid, ask float64, flags uint8, conditions string) {
	t.addRules(exchangeTime, received, price, size, class, side, bid, ask, flags, conditions)
}
