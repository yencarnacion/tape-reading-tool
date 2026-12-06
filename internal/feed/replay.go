package feed

import (
	"context"
	"fmt"
	"io"
	"log"
	"sync"
	"time"

	"tape-reading-tool/internal/storage"
	"tape-reading-tool/internal/tape"
)

type ReplayRequest struct {
	Symbol   string  `json:"symbol"`
	Source   string  `json:"source"`
	Provider string  `json:"provider"`
	StartUS  int64   `json:"start_us"`
	EndUS    int64   `json:"end_us"`
	Speed    float64 `json:"speed"`
}

type ReplayState struct {
	State      string  `json:"state"`
	Symbol     string  `json:"symbol"`
	Source     string  `json:"source"`
	Provider   string  `json:"provider"`
	StartUS    int64   `json:"start_us"`
	EndUS      int64   `json:"end_us"`
	PositionUS int64   `json:"position_us"`
	Speed      float64 `json:"speed"`
	Message    string  `json:"message,omitempty"`
	Generation uint64  `json:"generation"`
}

// CueReport describes one completed reconstruction. The external control API
// turns it into the diagnostics an operator needs when a cue is slow or a
// generation is superseded.
type CueReport struct {
	Generation uint64
	Rows       int
	Duration   time.Duration
	PositionUS int64
}

// Cue reconstructs a bounded window through an exact target and publishes it as
// one new generation. Reconstruction runs on a detached tape, so the browser
// never sees a half-built symbol and the warmup is never delivered as
// incremental prints that the audio path would sound. The previous generation is
// cancelled before the read, so its in-flight events can no longer publish.
func (r *Replay) Cue(ctx context.Context, request ReplayRequest, warmupUS, targetUS int64, playing bool) (CueReport, error) {
	started := time.Now()
	request.Symbol = tape.NormalizeSymbol(request.Symbol)
	if request.Symbol == "" || warmupUS <= 0 || targetUS < warmupUS || request.EndUS < targetUS {
		return CueReport{}, fmt.Errorf("invalid cue range")
	}
	if (request.Source != "historical" && request.Source != "live") || (request.Provider != "ibkr" && request.Provider != "massive") {
		return CueReport{}, fmt.Errorf("cue requires a recorded source and a specific provider")
	}
	if request.Speed <= 0 {
		request.Speed = 1
	}
	// Cancelling first means a superseded generation stops applying events while
	// this cue reads, rather than racing the swap below.
	r.mu.Lock()
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
	r.generation++
	generation := r.generation
	r.mu.Unlock()
	stage := r.store.PrepareRebuild(request.Symbol)
	if stage == nil {
		r.abortCue(generation, "cue rejected an unusable symbol")
		return CueReport{}, fmt.Errorf("invalid cue symbol")
	}

	prior, err := r.absorptionWarmup(ctx, request, warmupUS)
	if err != nil {
		r.abortCue(generation, "absorption warmup failed")
		return CueReport{}, err
	}
	stage.SeedAbsorption(prior)
	rows, err := r.database.Events(ctx, request.Symbol, request.Source, request.Provider, warmupUS, targetUS)
	if err != nil {
		r.abortCue(generation, "cue read failed: "+err.Error())
		return CueReport{}, err
	}
	defer rows.Close()
	cursor := replayCursor{}
	rowCount := 0
	inputs := r.reversalReader(request)
	for rows.Next() {
		event, scanErr := storage.ScanEvent(rows)
		if scanErr != nil {
			r.abortCue(generation, "cue read failed: "+scanErr.Error())
			return CueReport{}, scanErr
		}
		if update := inputs(ctx, event.EventUS); update != nil {
			stage.SetReversalInputs(*update)
		}
		r.applyEventTo(stage, event)
		cursor = replayCursor{eventUS: event.EventUS, kind: event.Kind, id: event.ID, valid: true}
		rowCount++
	}
	if err := rows.Err(); err != nil {
		r.abortCue(generation, "cue read failed: "+err.Error())
		return CueReport{}, err
	}

	r.mu.Lock()
	if generation != r.generation {
		r.mu.Unlock()
		return CueReport{}, fmt.Errorf("cue superseded by a newer generation")
	}
	if !stage.Commit() {
		r.mu.Unlock()
		return CueReport{}, fmt.Errorf("cue superseded by a newer tape generation")
	}
	r.request = request
	r.cursor = cursor
	r.resumeUS = targetUS
	stateName := "paused"
	if playing {
		stateName = "replaying"
	}
	r.state = ReplayState{State: stateName, Symbol: request.Symbol, Source: request.Source, Provider: request.Provider, StartUS: targetUS, EndUS: request.EndUS, PositionUS: targetUS, Speed: request.Speed, Message: "external replay", Generation: generation}
	r.setFeedStatus(stateName, "external replay")
	r.mu.Unlock()
	if playing {
		// launch publishes its own generation. Report that one, or a later sync
		// would see a mismatch against a stale value and rebuild instead of
		// absorbing the drift it was sent to correct.
		r.launch(request, targetUS, cursor, "replaying")
		_, _, generation, _ = r.Position()
	}
	report := CueReport{Generation: generation, Rows: rowCount, Duration: time.Since(started), PositionUS: targetUS}
	log.Printf("external cue symbol=%s target_us=%d warmup_us=%d rows=%d generation=%d playing=%v duration=%s",
		request.Symbol, targetUS, warmupUS, report.Rows, report.Generation, playing, report.Duration.Round(time.Millisecond))
	return report, nil
}

// abortCue restores a truthful state after a reconstruction fails. The previous
// generation was already cancelled by then, so leaving the status at "replaying"
// would report playback that no longer exists - a controller polling status, or
// an operator watching the clock, would both be told the replay is still moving.
// The cursor and resume position are untouched, so the session can be resumed.
// A newer generation owns the state instead and is left alone.
func (r *Replay) abortCue(generation uint64, reason string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if generation != r.generation || r.state.State != "replaying" {
		return
	}
	r.state.State = "paused"
	r.state.Message = reason
	r.state.Generation = generation
	// Keep replay ownership until the public feed status agrees with the replay
	// state. Otherwise a newer cue can publish "replaying" in between these two
	// updates and then have this stale failure overwrite it with "paused".
	r.setFeedStatus("paused", reason)
}

// Track advances the authoritative historical clock without touching the tape.
// Fast follow uses it above the detailed speed threshold, where the detailed
// renderer would only fall further behind, and where the tape is explicitly
// labelled as suppressed rather than presented as current.
func (r *Replay) Track(symbol string, targetUS int64) error {
	symbol = tape.NormalizeSymbol(symbol)
	r.mu.Lock()
	defer r.mu.Unlock()
	if symbol == "" || symbol != r.state.Symbol {
		return fmt.Errorf("track requires the cued symbol")
	}
	if targetUS <= 0 || targetUS > r.request.EndUS {
		return fmt.Errorf("track timestamp is outside the cued range")
	}
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
	r.generation++
	r.state.State = "paused"
	r.state.Message = "fast follow"
	r.state.PositionUS = targetUS
	r.state.Generation = r.generation
	r.resumeUS = targetUS
	r.setFeedStatus("paused", "fast follow")
	return nil
}

// Position reports the authoritative replay clock so a controller can measure
// its own drift against it.
func (r *Replay) Position() (symbol string, positionUS int64, generation uint64, playing bool) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.state.Symbol, r.state.PositionUS, r.state.Generation, r.state.State == "replaying"
}

type RenderAudioEvent struct {
	TimeUS int64   `json:"time_us"`
	Side   int8    `json:"side"`
	Size   float64 `json:"size"`
}

type replayCursor struct {
	eventUS int64
	kind    string
	id      int64
	valid   bool
}

// Each reader owns its own cursor, including concurrent or superseded cues.
type ReversalReader func(context.Context, int64) *tape.ReversalUpdate

func (r *Replay) reversalReader(req ReplayRequest) ReversalReader {
	if r.ReversalInputs != nil {
		return r.ReversalInputs(req)
	}
	return func(context.Context, int64) *tape.ReversalUpdate { return nil }
}

type Replay struct {
	ReversalInputs  func(ReplayRequest) ReversalReader
	renderReversals ReversalReader
	database        *storage.Database
	store           *tape.Store

	mu         sync.RWMutex
	state      ReplayState
	request    ReplayRequest
	cursor     replayCursor
	resumeUS   int64
	cancel     context.CancelFunc
	generation uint64

	renderEvents []storage.Event
	renderIndex  int
}

func NewReplay(database *storage.Database, store *tape.Store, source, provider string, speed float64) *Replay {
	symbol := store.Active()
	return &Replay{
		database: database, store: store,
		state: ReplayState{State: "ready", Symbol: symbol, Source: source, Provider: provider, Speed: speed},
	}
}

func (r *Replay) Run(ctx context.Context) {
	r.setFeedStatus("ready", "choose a recording and press play")
	<-ctx.Done()
	r.stop(false)
}

func (r *Replay) SetSymbol(symbol string) {
	symbol = tape.NormalizeSymbol(symbol)
	if symbol == "" {
		return
	}
	r.mu.Lock()
	r.state.Symbol = symbol
	r.mu.Unlock()
}

func (r *Replay) DataRange(ctx context.Context, symbol, source, provider string) (storage.Range, error) {
	symbol = tape.NormalizeSymbol(symbol)
	if symbol == "" {
		return storage.Range{}, fmt.Errorf("invalid symbol")
	}
	return r.database.DataRange(ctx, symbol, source, provider)
}

func (r *Replay) MinuteBars(ctx context.Context, symbol, source, provider string, startUS, endUS int64, availableThroughUS ...int64) ([]storage.MinuteBar, error) {
	symbol = tape.NormalizeSymbol(symbol)
	if symbol == "" || startUS <= 0 || endUS < startUS {
		return nil, fmt.Errorf("invalid minute chart range")
	}
	return r.database.MinuteBars(ctx, symbol, source, provider, startUS, endUS, availableThroughUS...)
}

func (r *Replay) RenderAudioEvents(ctx context.Context, symbol, source, provider string, startUS, endUS int64) ([]RenderAudioEvent, error) {
	rows, err := r.database.Events(ctx, tape.NormalizeSymbol(symbol), source, provider, startUS, endUS)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	events := make([]RenderAudioEvent, 0, 32768)
	for rows.Next() {
		event, scanErr := storage.ScanEvent(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		if event.Kind != "trade" || !event.ChartEligible {
			continue
		}
		receivedUS := event.ReceivedUS
		if receivedUS <= 0 || event.Source == "historical" {
			receivedUS = event.EventUS
		}
		events = append(events, RenderAudioEvent{TimeUS: receivedUS, Side: event.Side, Size: event.Size})
	}
	return events, rows.Err()
}

func (r *Replay) Status() ReplayState {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return r.state
}

func (r *Replay) Start(request ReplayRequest) error {
	request.Symbol = tape.NormalizeSymbol(request.Symbol)
	if request.Symbol == "" || request.StartUS <= 0 || request.EndUS <= request.StartUS {
		return fmt.Errorf("symbol and a valid start/end range are required")
	}
	if request.Source != "live" && request.Source != "historical" && request.Source != "all" {
		return fmt.Errorf("source must be live, historical, or all")
	}
	if request.Provider != "ibkr" && request.Provider != "massive" && request.Provider != "all" {
		return fmt.Errorf("provider must be ibkr, massive, or all")
	}
	if request.Speed < 0.1 || request.Speed > 20 {
		return fmt.Errorf("speed must be between 0.1 and 20")
	}
	dataRange, err := r.database.DataRange(context.Background(), request.Symbol, request.Source, request.Provider)
	if err != nil {
		return err
	}
	if dataRange.Trades == 0 || request.StartUS > dataRange.EndUS || request.EndUS < dataRange.StartUS {
		return fmt.Errorf("no %s/%s trades for %s in that range", request.Provider, request.Source, request.Symbol)
	}
	r.stop(false)
	r.store.Activate(request.Symbol)
	r.store.Clear(request.Symbol)
	r.launch(request, request.StartUS, replayCursor{}, "replaying")
	return nil
}

// PrepareRender builds replay state synchronously from warmupUS through the
// first output timestamp. Unlike interactive replay, render mode never reads
// the wall clock; the caller explicitly advances it with StepRender.
func (r *Replay) PrepareRender(request ReplayRequest, warmupUS int64) error {
	request.Symbol = tape.NormalizeSymbol(request.Symbol)
	if request.Symbol == "" || request.StartUS <= 0 || request.EndUS <= request.StartUS {
		return fmt.Errorf("symbol and a valid start/end range are required")
	}
	if request.Source != "live" && request.Source != "historical" && request.Source != "all" {
		return fmt.Errorf("source must be live, historical, or all")
	}
	if request.Provider != "ibkr" && request.Provider != "massive" && request.Provider != "all" {
		return fmt.Errorf("provider must be ibkr, massive, or all")
	}
	if warmupUS <= 0 || warmupUS > request.StartUS {
		warmupUS = request.StartUS
	}
	rows, err := r.database.Events(context.Background(), request.Symbol, request.Source, request.Provider, warmupUS, request.EndUS)
	if err != nil {
		return err
	}
	defer rows.Close()
	events := make([]storage.Event, 0, 65536)
	for rows.Next() {
		event, scanErr := storage.ScanEvent(rows)
		if scanErr != nil {
			return scanErr
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(events) == 0 {
		return fmt.Errorf("no %s/%s events for %s in that range", request.Provider, request.Source, request.Symbol)
	}

	r.mu.Lock()
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
	r.generation++
	r.request = request
	r.renderEvents = events
	r.renderReversals = r.reversalReader(request)
	r.renderIndex = 0
	r.cursor = replayCursor{}
	r.resumeUS = request.StartUS
	r.state = ReplayState{
		State: "paused", Symbol: request.Symbol, Source: request.Source, Provider: request.Provider,
		StartUS: request.StartUS, EndUS: request.EndUS, PositionUS: warmupUS,
		Speed: request.Speed, Message: fmt.Sprintf("deterministic render %s/%s", request.Provider, request.Source), Generation: r.generation,
	}
	r.setFeedStatus("paused", "deterministic render")
	r.mu.Unlock()

	r.store.Activate(request.Symbol)
	r.store.Clear(request.Symbol)
	prior, err := r.absorptionWarmup(context.Background(), request, warmupUS)
	if err != nil {
		return err
	}
	r.store.SeedAbsorption(request.Symbol, prior)
	_, err = r.StepRender(request.StartUS)
	return err
}

// StepRender applies all recorded events through targetUS and returns the
// newest browser trade sequence. Calls must be monotonic.
func (r *Replay) StepRender(targetUS int64) (uint64, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.state.Message == "" || r.renderEvents == nil {
		return 0, fmt.Errorf("render is not prepared")
	}
	if targetUS < r.state.PositionUS || targetUS > r.request.EndUS {
		return 0, fmt.Errorf("render timestamp is outside the prepared range")
	}
	for r.renderIndex < len(r.renderEvents) && r.renderEvents[r.renderIndex].EventUS <= targetUS {
		event := r.renderEvents[r.renderIndex]
		if u := r.renderReversals(context.Background(), event.EventUS); u != nil {
			r.store.SetReversalInputs(r.request.Symbol, *u)
		}
		r.applyEvent(r.request, event)
		r.cursor = replayCursor{eventUS: event.EventUS, kind: event.Kind, id: event.ID, valid: true}
		r.renderIndex++
	}
	r.resumeUS = targetUS
	r.state.PositionUS = targetUS
	snapshot := r.store.Snapshot(r.request.Symbol, 1)
	if len(snapshot.Trades) == 0 {
		return 0, nil
	}
	return snapshot.Trades[len(snapshot.Trades)-1].Seq, nil
}

func (r *Replay) applyEvent(request ReplayRequest, event storage.Event) {
	r.applyEventTo(r.store.SymbolSink(request.Symbol), event)
}

// applyEventTo is the single event-application rule. Streaming replay, render
// warmup, and external cue reconstruction all use it, so a rebuilt tape is
// identical to one that was replayed print by print.
func (r *Replay) applyEventTo(sink tape.Sink, event storage.Event) {
	receivedUS := event.ReceivedUS
	if receivedUS <= 0 || event.Source == "historical" {
		receivedUS = event.EventUS
	}
	received := time.UnixMicro(receivedUS)
	if event.Kind == "quote" {
		if timed, ok := sink.(interface {
			UpdateQuoteAt(float64, float64, float64, float64, int64)
		}); ok {
			timed.UpdateQuoteAt(event.Bid, event.Ask, event.BidSize, event.AskSize, receivedUS)
		} else {
			sink.UpdateQuote(event.Bid, event.Ask, event.BidSize, event.AskSize)
		}
		return
	}
	if !event.ChartEligible && (event.Provider != "massive" || event.Flags == tape.RulesPresent || event.Size <= 0) {
		return
	}
	exchangeMS := event.ExchangeTimeMS
	if exchangeMS <= 0 {
		exchangeMS = event.MarketTimeUS / 1000
	}
	if event.Provider == "massive" {
		if ruleSink, ok := sink.(interface {
			AddTradeRules(time.Time, time.Time, float64, float64, tape.Classification, int8, float64, float64, uint8, string)
		}); ok {
			class := event.Class
			if event.Source == "historical" {
				class = ""
			}
			ruleSink.AddTradeRules(time.UnixMilli(exchangeMS), received, event.Price, event.Size, class, event.Side, event.Bid, event.Ask, event.Flags, event.Conditions)
			return
		}
	}
	if event.Source == "historical" {
		sink.AddTrade(time.UnixMilli(exchangeMS), received, event.Price, event.Size)
		return
	}
	sink.AddRecordedTrade(time.UnixMilli(exchangeMS), received, event.Price, event.Size, event.Class, event.Side, event.Bid, event.Ask)
}

func (r *Replay) Pause() error {
	r.mu.Lock()
	if r.state.State != "replaying" {
		r.mu.Unlock()
		return fmt.Errorf("replay is not running")
	}
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
	r.generation++
	r.state.State = "paused"
	r.state.Message = "paused"
	r.state.Generation = r.generation
	r.setFeedStatus("paused", "replay paused")
	r.mu.Unlock()
	return nil
}

func (r *Replay) Resume() error {
	r.mu.RLock()
	if r.state.State != "paused" {
		r.mu.RUnlock()
		return fmt.Errorf("replay is not paused")
	}
	request := r.request
	cursor := r.cursor
	fromUS := r.resumeUS
	r.mu.RUnlock()
	if fromUS <= 0 {
		fromUS = request.StartUS
	}
	r.launch(request, fromUS, cursor, "replaying")
	return nil
}

func (r *Replay) SeekTo(targetUS int64) error {
	r.mu.RLock()
	request := r.request
	r.mu.RUnlock()
	if request.Symbol == "" {
		return fmt.Errorf("start a replay before seeking")
	}
	if targetUS < request.StartUS || targetUS > request.EndUS {
		return fmt.Errorf("seek minute is outside the selected replay range")
	}
	r.stop(false)
	r.store.Clear(request.Symbol)
	r.launch(request, targetUS, replayCursor{}, "replaying")
	return nil
}

func (r *Replay) Stop() {
	r.stop(true)
}

func (r *Replay) stop(updateStatus bool) {
	r.mu.Lock()
	if r.cancel != nil {
		r.cancel()
		r.cancel = nil
	}
	r.generation++
	r.state.State = "stopped"
	r.state.Message = "stopped"
	r.state.Generation = r.generation
	if updateStatus {
		r.setFeedStatus("stopped", "replay stopped")
	}
	r.mu.Unlock()
}

func (r *Replay) launch(request ReplayRequest, fromUS int64, cursor replayCursor, stateName string) {
	r.mu.Lock()
	if r.cancel != nil {
		r.cancel()
	}
	r.generation++
	generation := r.generation
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel = cancel
	r.request = request
	r.cursor = cursor
	r.resumeUS = fromUS
	position := fromUS
	if cursor.valid {
		position = cursor.eventUS
	}
	r.state = ReplayState{
		State: stateName, Symbol: request.Symbol, Source: request.Source, Provider: request.Provider,
		StartUS: request.StartUS, EndUS: request.EndUS, PositionUS: position,
		Speed: request.Speed, Message: fmt.Sprintf("%.2fx %s/%s", request.Speed, request.Provider, request.Source), Generation: generation,
	}
	r.setFeedStatus("replaying", fmt.Sprintf("%.2fx %s/%s", request.Speed, request.Provider, request.Source))
	r.mu.Unlock()
	go r.play(ctx, generation, request, fromUS, cursor)
}

func (r *Replay) play(ctx context.Context, generation uint64, request ReplayRequest, fromUS int64, cursor replayCursor) {
	if !cursor.valid {
		stage, err := r.absorptionWarmup(ctx, request, fromUS)
		if err != nil {
			r.finish(generation, "error", err.Error())
			return
		}
		r.mu.Lock()
		if generation != r.generation {
			r.mu.Unlock()
			return
		}
		r.store.SeedAbsorption(request.Symbol, stage)
		r.mu.Unlock()
	}

	rows, err := r.database.Events(ctx, request.Symbol, request.Source, request.Provider, fromUS, request.EndUS)
	if err != nil {
		r.finish(generation, "error", err.Error())
		return
	}
	defer rows.Close()
	inputs := r.reversalReader(request)
	var baseEventUS int64
	var baseWall time.Time
	for rows.Next() {
		event, err := storage.ScanEvent(rows)
		if err != nil {
			r.finish(generation, "error", err.Error())
			return
		}
		if cursor.valid && compareEvent(event, cursor) <= 0 {
			continue
		}
		update := inputs(ctx, event.EventUS)
		if baseEventUS == 0 {
			baseEventUS = event.EventUS
			baseWall = time.Now()
		}
		due := baseWall.Add(time.Duration(float64(event.EventUS-baseEventUS)/request.Speed) * time.Microsecond)
		if err := waitUntil(ctx, due); err != nil {
			return
		}
		if !r.applyCurrent(generation, request, event, update) {
			return
		}
	}
	if err := rows.Err(); err != nil && !errorsIsCancellation(err) {
		r.finish(generation, "error", err.Error())
		return
	}
	r.finish(generation, "complete", "replay complete")
}

func (r *Replay) applyCurrent(generation uint64, request ReplayRequest, event storage.Event, update *tape.ReversalUpdate) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if generation != r.generation {
		return false
	}
	if update != nil {
		r.store.SetReversalInputs(request.Symbol, *update)
	}
	r.applyEvent(request, event)
	r.cursor = replayCursor{eventUS: event.EventUS, kind: event.Kind, id: event.ID, valid: true}
	r.resumeUS = event.EventUS
	r.state.PositionUS = event.EventUS
	return true
}

func (r *Replay) finish(generation uint64, stateName, message string) {
	r.mu.Lock()
	if generation != r.generation {
		r.mu.Unlock()
		return
	}
	r.cancel = nil
	r.state.State = stateName
	r.state.Message = message
	r.setFeedStatus(stateName, message)
	r.mu.Unlock()
}

// setFeedStatus publishes the state the browser renders. Every caller that also
// changes r.state must call this while still holding r.mu, so the two can never
// be reordered: publishing after the lock is released lets a newer transition
// land in between and then be overwritten by an already stale status, leaving
// the browser and a polling controller permanently disagreeing. The play
// goroutine is why this matters - finish runs there, ordered against a cue by
// nothing else. Startup's "ready" is the one caller with no state to agree with.
func (r *Replay) setFeedStatus(stateName, message string) {
	r.store.SetStatus(tape.FeedStatus{Mode: "replay", State: stateName, Connected: stateName != "error", Message: message})
}

func compareEvent(event storage.Event, cursor replayCursor) int {
	if event.EventUS != cursor.eventUS {
		if event.EventUS < cursor.eventUS {
			return -1
		}
		return 1
	}
	eventRank := 1
	if event.Kind == "quote" {
		eventRank = 0
	}
	cursorRank := 1
	if cursor.kind == "quote" {
		cursorRank = 0
	}
	if eventRank != cursorRank {
		return eventRank - cursorRank
	}
	if event.ID < cursor.id {
		return -1
	}
	if event.ID > cursor.id {
		return 1
	}
	return 0
}

func waitUntil(ctx context.Context, due time.Time) error {
	delay := time.Until(due)
	if delay <= 0 {
		return nil
	}
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func errorsIsCancellation(err error) bool {
	return err == context.Canceled || err == io.EOF
}

// A seek/restart warms the detector from recorded ticks, never completed bars.
// Five minutes of baseline plus fifteen minutes of visible zones is bounded.
func (r *Replay) absorptionWarmup(ctx context.Context, request ReplayRequest, beforeUS int64) (*tape.RebuildStage, error) {
	stage := r.store.PrepareRebuild(request.Symbol)
	if stage == nil {
		return nil, fmt.Errorf("invalid absorption symbol")
	}
	start := beforeUS - tape.AbsorptionLookbackUS
	if start < 1 {
		start = 1
	}
	if beforeUS <= start {
		return stage, nil
	}
	rows, err := r.database.Events(ctx, request.Symbol, request.Source, request.Provider, start, beforeUS-1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	inputs := r.reversalReader(request)
	for rows.Next() {
		event, err := storage.ScanEvent(rows)
		if err != nil {
			return nil, err
		}
		if update := inputs(ctx, event.EventUS); update != nil {
			stage.SetReversalInputs(*update)
		}
		r.applyEventTo(stage, event)
	}
	return stage, rows.Err()
}
