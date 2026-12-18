# tape-reading-tool

A compact tape reader for split-second scalping with IBKR or Massive market data. It renders tick bars, rolling 5/15/60-second tape pressure, and a narrow color-coded time-and-sales stream. Live trades and quotes can be recorded to SQLite and replayed later.

Local journals and review tools can use the documented [external historical replay control protocol](docs/EXTERNAL_REPLAY_CONTROL.md) to cue a symbol and exact timestamp.

![IREN historical replay showing the one-minute chart, tick bars, tape pressure, reference levels, and time and sales](docs/assets/iren-2026-07-22-0930-0932.gif)

_Deterministic IREN replay for July 22, 2026, from 09:30–09:32 ET with the optional reference levels enabled._

## What it does

- Connects to TWS or IB Gateway through the socket API.
- Can alternatively use the official Massive Go client for REST backfills and a live stocks WebSocket.
- Requests chart-quality `Last` tick-by-tick trades and a top-of-book quote stream.
- Aggregates `1T`, `10T`, `100T`, `1000T`, or custom tick bars in the browser.
- Shows total, buyer, and seller volume; signed delta and delta percent; shares and prints per second; midpoint movement in ticks; and relative pace for rolling 5, 15, and 60-second horizons.
- Treats 15 seconds as the primary tradeable pressure cycle, with 5 seconds for ignition and 60 seconds for context.
- Shows the maximum positive and minimum negative delta in large text, each with its signed dollar notional beneath it. The Live Rewind pane carries the same pair for the rewound instant.
- Shows the session volume since 04:00 ET beside the current candle's volume on the one-minute chart.
- Retains a recent ticker history and caches a configurable number of IBKR subscriptions for fast switching back.
- Runs the sound path through an `AudioWorklet` mixer with distinct buy/sell timbres and size-sensitive emphasis.
- Batches WebSocket delivery at frame-scale intervals without threshold-filtering prints.
- Records live trades and quotes with server-side microsecond receipt times using an asynchronous, batched SQLite writer.
- Downloads IBKR or Massive historical trades and quotes for backfill.
- Replays a selected range at 0.25x–10x with pause, resume, stop, and go-to-minute seeking.
- Re-renders the last 5, 15, or 30 seconds of live tape in a second pane, at 0.25x–2x and print by print, with every rolling metric recomputed for the rewound instant and no audio.
- Adds a replay-only one-minute candlestick chart with 09:30 session VWAP, 9 SMA, 20 SMA, 20-period/2-deviation Bollinger bands, and volume in its own pane.

The program is read-only. It does not place or manage orders.

Hover a minute, daily, or tick price chart to show crosshairs. The vertical guide
snaps to a candle; the right label shows the price at the pointer and the bottom
label shows that candle's Eastern time (or date for daily bars). Crosshairs also
work in replay and Live Rewind. Moving through volume panes keeps the time guide
without displaying a price for the volume scale. Leaving the chart clears them.

The **1m RVOL** switch shows one relative-volume column for each one-minute
price candle at the bottom of the chart. Each column divides that candle’s
volume by the average of the latest 20 one-minute volumes, including its own.
The forming minute updates as trades arrive. The next minute opens a new column.
Red is below 0.8×, blue begins at 0.8×, lighter blue at 1.25×, and the
lightest blue at 4×. Dotted lines mark those three thresholds.

The pane reads the existing chart candles in live, demo, and historical replay.
It needs 20 observed one-minute bars with a positive average. The **VOL**
switch independently controls the raw one-minute volume pane. The RVOL switch
is off on a fresh profile and remembers the previous 5D RVOL switch setting
on upgrade. The separate **RVOL PACE** readout still uses one-minute pace.
AlgoCollective’s TradingView indicator on a two-minute chart with a 10-bar
lookback covers 20 minutes of continuous trading. Tape’s 20-bar lookback
covers that same time while showing each minute’s volume spike separately.
[TradingView indicator](https://www.tradingview.com/script/BZeVHovb-Relative-Volume-Indicator-RVOL/)

The one-minute chart also offers a saved **GEX ON/OFF** strike overlay (off by
default). Teal positive and amber negative bars align with option strikes on the
existing stock price scale. Choose a 0–30/60/120-day expiry window and hover a
strike for its estimated exposure and snapshot time. Prior-time dots compare
1/5/15/30-minute observations; **HISTORY** opens a recorded-snapshot slider, net
GEX timeline and largest strike changes. It uses the same
calls+/puts− assumption and quality gates as the GEX panel and works independently
of the lower-panel selection. See [Estimated GEX](docs/ESTIMATED_GEX.md#strike-overlay-on-the-one-minute-chart)
for units, interpretation and recorded-replay limits.

**Gexbot Quant context** is a separate, default-on **GB ON** control on the
one-minute chart. It shows nearest/next expiry concentrations and recent classified
transaction delta flow, including dated replay history when available. It uses
its own subscription and works with Massive options disabled. See
[Gexbot setup, interpretation, recording and replay](docs/GEXBOT.md).

The minute-chart volume pane distinguishes **DAY VOL · FEED** (Massive's
accumulated daily volume, including fractional shares) from **BAR VOL · 04:00 ET**
(the sum of available candle volumes). The feed counter matches the Watchlist
day total; it is supplied by A/AM aggregates and the premarket snapshot's
`min.dav`/`min.av`, without inserting a trade into the tape. Daily counters and
minute-bar sums can differ substantially, so candle sums are never presented as
that provider counter. Missing, stale, prior-date or future counters use the
explicit bar-volume fallback; replay/render always use that historical fallback.

## Analytics panels

Live options are **disabled by default**. Stocks Advanced continues to support the stock tape, charts, ADR, RVOL, and stock/ETF replay; it does not replace an options subscription. Startup and reset hide Massive IV, switch saved options-flow or estimated-GEX panels to **TICK CHART**, and turn the Massive **GEX** overlay off without making options requests. **ADR + TAPE** retains stock ADR and classified tape flow; the separately subscribed **Gexbot** overlay stays enabled. Existing offline IV/GEX archives remain playable: enable the **IV** checkbox during replay or explicitly select an archived options panel. To deliberately restore live options with a licensed gateway, set `MASSIVE_OPTIONS_ENABLED=true` on the gateway and `TAPE_OPTIONS_ENABLED=true` on the tape backend, then restart both. The tape backend accepts `MASSIVE_OPTIONS_ENABLED` as a fallback only when `TAPE_OPTIONS_ENABLED` is unset; the copied `.env.example` explicitly sets the tape flag to false. A configured gateway URL alone does not enable options. See [options gateway setup](docs/OPTIONS_GATEWAY.md).

The expanded ADR section includes options-volatility context through an optional local options gateway: ATM IV/change, observed IV peak, frozen implied-move usage, RV/IV, skew, classified flow changes, and visible divergence checks. It borrows space from the lower panel while preserving a compact Kronos view. No additional Massive key is used by this feature. See [Options volatility](docs/OPTIONS_VOLATILITY.md) for setup, calculation definitions, data-quality gates, and the local preview.

The analytics section inside the tick chart has a keyboard-accessible `PANEL` picker. It switches instantly between **Tape Pressure**, **ADR + Options Vol**, and **Blank** without reloading the page, reconnecting the WebSocket or market-data feed, clearing the chart/tape, or interrupting replay and audio. The selected panel and its settings are stored with the existing browser display settings.

ADR + Options Vol is the default. The ADR panel compares the current chart-eligible price with the running regular-session low and normalizes that move by the arithmetic mean of `High / Low - 1` for 20 prior completed RTH sessions. Its lookback can be changed from 5 through 60 sessions. It works through the same core-owned clock and data capabilities in IBKR live, Massive live, demo, historical replay, and deterministic render modes. When complete history from 09:30 ET or enough prior sessions cannot be proven, the panel shows an explicit incomplete, insufficient, or unavailable state instead of a number.

Live Rewind deliberately retains its own fixed Tape Pressure instance regardless of the live analytics selection. ADR continues to follow live time while the rewind pane reads earlier tape.

The version-1 panel architecture and ADR data rules are documented in [Panel API v1](docs/PANEL_API_V1.md) and [ADR from RTH Low](docs/ADR_RTH_EXTENSION.md). Relevant verification commands are:

```bash
node scripts/adr-panel-check.mjs
node scripts/panel-host-check.mjs
node scripts/replay-panel-check.mjs
go test ./...
go test -race ./...
node scripts/browser-check.mjs
```

## Requirements

- Go 1.23 or newer.
- TWS or IB Gateway running locally or on a reachable host.
- The TWS socket API enabled and the configured client ID available.
- Live market-data permissions for the instruments being watched.
- For Massive mode or backfill, a Massive subscription that includes the requested stock trades/quotes and a `MASSIVE_API_KEY`.
- A current Chromium, Chrome, Firefox, or Safari browser with AudioWorklet support.

IBKR's tick-by-tick behavior and request restrictions are documented in the [official tick-by-tick guide](https://interactivebrokers.github.io/tws-api/tick_data.html).

## Configure

Local defaults are in `.env` and detailed settings are in `config.yaml`.

```dotenv
IBKR_HOST=127.0.0.1
IBKR_PORT=7497
IBKR_CLIENT_ID=97
DEFAULT_TICKER=AAPL
PORT=8097
MASSIVE_API_KEY=replace_with_your_massive_api_key
TAPE_EXTERNAL_REPLAY_TOKEN=replace_with_your_private_random_token
```

Keep the real Massive key and control token only in `.env`; `.env` and the `data/` recording directory are ignored by Git. The app loads `.env` automatically. `config.yaml` deliberately leaves `massive.api_key` blank. Generate the token with `openssl rand -hex 32` and configure your external replay controller to send the same value.

Common socket ports are `7497` for TWS paper, `7496` for TWS live, `4002` for Gateway paper, and `4001` for Gateway live. Confirm the port in the API settings of the running TWS/Gateway instance.

The main settings worth changing during setup are:

```yaml
ibkr:
  exchange: SMART
  primary_exchange: ""
  market_data_type: 1
  subscription_cache: 3

tape:
  ring_size: 50000
  snapshot_trades: 12000
  websocket_batch: 16ms
  websocket_max_batch: 4096
```

`subscription_cache` keeps recent tick subscriptions alive for quick back-navigation and avoids immediately repeating the same tick-by-tick request. Keep it within the market-data capacity of the IBKR account.

## Run

Use the synthetic burst feed to verify the UI and sound without TWS:

```bash
./go.sh demo
```

Connect to IBKR:

```bash
./go.sh live
```

Add the replay-style one-minute price, indicator, and volume chart to IBKR live mode with:

```bash
./go.sh live -chart
```

Without `-chart`, live mode keeps the existing compact layout.

The small picture-in-picture context chart opens in **Daily** for each ticker. It shows up to 60 completed trading sessions (about three months), a blue 20-day simple moving average, and an **ABOVE 20D / BELOW 20D** readout comparing the current price with that average. The dotted price marker is labelled **PRE** for a premarket print, **POST** for an after-hours print, or **LAST** during regular hours. Before the first print, an available bid/ask midpoint is explicitly labelled **MID**; without a current price, the marker shows the last daily **CLOSE**. Historical replay uses only sessions completed before its own trading date; shorter histories show the actual available session count.

Use the **Daily / Intraday** toggle below the preview to return to the full-day map. That choice lasts until another ticker opens, including ticker history navigation or an externally controlled replay. Click the preview to move it between corners; its timeframe buttons keep it in place.

Add viewport-aware prior-day, pre-market, regular-session, and opening-price reference levels with:

```bash
./go.sh live -chart -xtra
```

`-xtra` also enables the chart when supplied without `-chart`. Reference lines are shown only while their prices fall within the visible candles' high/low range.
Demo mode accepts the same flags and uses synthetic reference prices so the presentation can be tested without an IBKR session.
Replay mode also accepts `-xtra` and derives available levels from its one-minute historical candles.

Connect to the Massive live stocks feed instead:

```bash
./go.sh massive -symbol IONQ
```

Both live modes continuously record trades and quotes into `data/tape.db`. Recording uses a large non-blocking queue, WAL mode, and batched commits so SQLite disk I/O does not run inside the feed callback. The terminal heartbeat reports dropped recording events if the queue is ever saturated.

Massive intraday charts use the trade's market timestamp and sale conditions. Timely Form T prints can set candles in extended sessions. Odd lots, average prices, late sales, derivative prices, corrected closes and prior reference reports cannot create a wick. For example, Form T with condition 22 is a prior reference even if delivered immediately. Its report and eligible volume remain on the tape. Historical provider bars can use different volume rules. Tick, minute, rewind and recorded-trade replay apply the same price filter without a price-distance cutoff. A genuine fast move still draws. Existing raw recordings are re-evaluated on read.

During regular trading hours, switching symbols or reconnecting partway through a minute can leave a gap between completed bars and live prints. Tape uses the real-time Massive gateway to fill the beginning of that candle, keeps live prints from the cutoff onward, and checks the completed minute after it closes. If the initial request fails or exceeds 10,000 prints, the chart continues live while it waits for the completed bar. Backfilled prints never enter Time & Sales, LAST, alerts, recordings, or rewind. Extended hours retain the existing quote checks for Form T prints.

The pre-market regression check exercises a local raw-trade gateway, the production server, and a headless browser, including history loading, consecutive new candles, the RTH transition, and after-hours updates:

```bash
go build -o /tmp/tape-reading-tool ./cmd/tape-reading-tool
TAPE_BINARY=/tmp/tape-reading-tool CHROME=/path/to/chrome node scripts/premarket-chart-check.mjs
```

Recorded trades keep the IBKR `tickAttribLast` attributes (`pastLimit`, `unreported`) along with the reporting exchange and special-conditions strings from `tickByTickAllLast`, plus the browser-visible tape sequence. Whether a print was a sweep, an ISO, or derivatively priced changes how a spike reads and is not reconstructable afterwards.

Schema version 3 intentionally has no migration path. Delete `data/tape.db` before starting this version if a database from an earlier version exists. The program reports an error and never silently deletes it.

Then open [http://localhost:8097](http://localhost:8097). `Ctrl-C` shuts down the HTTP server and IBKR connection cleanly.

An alternate config or listen address can be supplied from the CLI:

```bash
./go.sh live -config config.yaml -addr :8098
```

## Live Rewind

Live Rewind re-renders the last few seconds of tape in a second pane while the live tape keeps streaming, recording, and sounding. It exists for the moment a volume or delta spike was too fast to read: the same prints are re-drawn print by print, at a chosen speed, with every rolling metric recomputed for the rewound instant.

It is available in IBKR live mode, demo mode, and historical replay mode. Render and Massive streaming modes do not use it.

```bash
./go.sh live -rewind
```

`-rewind` reserves the pane beside the tape tool without enabling the one-minute chart. `./go.sh live -chart` reserves the same pane and shows the chart in it until a rewind starts. Reserving the pane at startup is deliberate: entering a rewind is a contents swap inside that pane's own rectangle, so the live tick chart, the live rolling horizons, and live time and sales never move, resize, or redraw because of a rewind. Compact screens keep the existing stacked arrangement.

| Key | Action |
|---|---|
| `←` | jump back 5 seconds and replay that segment automatically at 0.25× |
| `Shift`+`←` | jump back 15 seconds and replay automatically at 0.25× |
| `Ctrl`+`←` | jump back 30 seconds and replay automatically at 0.25× |
| `Space` | pause or resume; pausing latches the pane until LIVE is clicked |
| `,` / `.` | step one print backward or forward |
| `Esc` | return to live before a manual pause |

Each rewind shortcut captures a fixed segment ending at the position where the shortcut was pressed, starts it immediately at 0.25×, and returns to the current live view when that segment finishes. The pane's own controls can then change playback speed from 0.25× to 2× and set its tick-bar granularity independently of the live pane. Re-aggregating the same twenty seconds at a finer granularity is the point: it is the one thing a screen recording cannot do.

Shortcuts are inert while an input or select has focus, and `/` still focuses the ticker field. On macOS, `Ctrl`+`←` may be claimed by Mission Control's desktop switching; the pane's own controls cover the same actions.

Pressing Space or the pane's PAUSE control sets a manual hold. Resuming keeps that hold: when the segment finishes, the pane waits at its endpoint instead of returning to live. More rewind shortcuts can be started from the held position, and only an actual click on the pane's LIVE button dismisses it. A symbol change still exits rewind as a safety boundary. `rewind.auto_return_seconds` remains a fallback for an unpaused, inactive rewind that is not playing a segment. While rewound, the pane carries a badge reading `REWIND −18.4s` and a dashed amber frame. Amber is reserved for that chrome and never colors a price, a size, or a delta: the existing palette already spends amber on seller pressure and on downward price movement, so the pane is identified by the frame, the recessed background, and the literal badge text rather than by hue alone.

**The rewind pane produces no audio.** Live print cues and the tape-speed background continue unchanged throughout. The `AudioWorklet` is a live-state signal, and mixing replayed prints into it during a spike would corrupt the real-time read of the market. The intended ergonomic is ears live, eyes rewound.

Rewind reads a browser-side ring of events that have already been delivered; it adds no work to the feed callback and nothing to the recorder. The ring is bounded by receipt time rather than by print count, because the server's count-bounded ring holds about 100 seconds at 500 prints/s but only 25 at the 2,000 prints/s a halt resume produces, which is exactly when a rewind is wanted.

```yaml
rewind:
  enabled: true
  buffer_seconds: 180
  auto_return_seconds: 20
  max_prints_per_second: 2000
```

`buffer_seconds` × `max_prints_per_second` sizes a fixed columnar ring of ten `Float64` columns plus a side and a classification byte, so the default reserves 180 × 2000 × 82 bytes, or 29.5 MB, once and never grows. A sustained rate above `max_prints_per_second` shortens the retained span instead of the configured duration; the pane then reports the span it actually holds, for example `REWIND BUFFER 96s`. `buffer_seconds` defaults to 180 rather than 120 so a 30-second rewind still has a full 60-second window and its own 60-second pace baseline behind it. Configuration that would reserve more than 64 MB is rejected at startup.

A rolling window that reaches past the oldest retained event renders as `NO DATA` rather than as an understated volume.

When a client falls behind the server ring the UI reports `LAGGED`, which would otherwise leave a hole in the rewind buffer during the spike worth rewinding into. `GET /api/tape/range?symbol=<sym>&seq_from=<n>&seq_to=<n>` fills it, addressed by the same sequence numbers the browser sees, and returns the range in the same shape as a WebSocket batch. The in-memory ring answers whatever it still holds under one bounded read and the recording answers the rest through a separate read-only connection, so a rewind never contends with the feed callback or the batched writer. Only the range actually being rewound into is requested. Demo mode keeps no recording, so a hole there cannot be filled; the pane says so rather than displaying an incomplete window.

Symbol changes and tick-count changes are recorded as events on the same microsecond receipt timeline as the tape, so a recording can later be replayed with the view the trader was looking at.

## Historical backfill

Massive is the preferred backfill for tape practice because its historical stock records provide precise SIP timestamps and the official Go client handles paginated REST results. Download one interval with:

```bash
./go.sh download -provider massive -symbol IONQ \
  -start "2026-07-17 04:00:00" -end "2026-07-17 20:00:00"
```

Use `-rth` to retain only 09:30–16:00 ET. Re-running an identical provider/symbol/range replaces that slice rather than duplicating it.

Large Massive downloads automatically retry transient HTTP/TCP failures with bounded exponential backoff. A retry resumes inclusively from the last SIP nanosecond and suppresses already-processed sequence records at that timestamp, so it neither restarts the day nor duplicates the resume boundary.

IBKR backfill is also available while TWS or IB Gateway is running:

```bash
./go.sh download -provider ibkr -symbol IONQ \
  -start "2026-07-17 04:00:00" -end "2026-07-17 20:00:00"
```

IBKR uses a separate client ID and deliberately paced `reqHistoricalTicks` pages. Its historical timestamps have one-second resolution, so Massive is generally more suitable for reconstructing intrasecond tape pacing. For the live tape, choose the feed whose entitlement and latency best match the execution setup.

## Replay practice

Start replay mode against the local database:

```bash
./go.sh replay -symbol IONQ -provider massive -source historical
```

Open the browser and press `REPLAY`. Pick the provider/data source, start and end time, and speed, then press `PLAY`. `PAUSE` freezes the tape and all three receipt-time horizons. Enter any local date and minute in `Go to minute`, then press `GO` to clear the old tape and resume from that minute. `RESUME` continues from the exact stored event after the pause.

During replay, `←` opens the same independent Live Rewind tick-chart pane used in demo mode and redraws the preceding five seconds at 0.25× while the primary replay keeps advancing. Hold `Shift` for 15 seconds or `Ctrl` for 30 seconds.

On desktop, replay places the one-minute market chart beside the current tape-reading tool and keeps time and sales on the right. A prominent clock below the tick chart shows New York market time in live mode; in replay it follows the replay receipt timeline, freezes on pause, and jumps with `Go to minute`. The clock consumes space only from the tick-chart pane and is intentionally omitted from the small footer. Yellow is exact trade-weighted VWAP beginning at 09:30 ET, red is the 9-period simple moving average, blue is the 20-period simple moving average, and white is the 20-period Bollinger envelope at two population standard deviations. Volume is rendered in a dedicated pane below price. Compact screens stack the market chart above the tape tool.

In both live and replay modes, `RVOL PACE` sits below TAPE and above time and sales. It compares the forming one-minute candle's projected volume with the median volume of the previous 20 completed one-minute candles. Median volume is resistant to an isolated spike. Five seconds of neutral prior pace stabilizes the estimate at candle ignition, then rapidly gives way to observed volume. The large ratio, horizontal length cue, and redundant labels classify activity as `QUIET` below 0.75×, `NORMAL` through 1.24×, `ELEVATED` through 1.99×, or `SURGE` at 2× and above. An ordered slate-to-violet palette is reserved for RVOL so activity magnitude cannot be confused with the tape's directional colors. Live and replay also share the same enlarged rolling-window typography and narrow-panel column layout. In IBKR live mode, a cached, one-off request loads the latest 40 completed IBKR one-minute `TRADES` bars to warm the baseline immediately; the forming candle uses market time while the tape horizons use live microsecond receipt timestamps. This warmup runs asynchronously and does not use Massive data.

`replay.chart_right_gap_bars` in `config.yaml` controls the empty space between the newest candle and the price axis. It defaults to 5 and accepts values from 5 through 100.

For Massive/IBKR historical records, the provider event timestamp acts as the replay receipt clock because no downloader can recover the original local arrival time. Live recordings preserve and replay the actual microsecond server receipt timestamp.

## Deterministic MP4 render

Render a replay directly from recorded events:

```bash
./go.sh render -symbol IREN -date 2026-07-22 -start 09:27 -end 10:10
```

Render mode defaults to Massive historical data, a full same-day session warmup, 1920×1080 at 30 fps, H.264 video, and AAC audio. It processes the warmup without recording, advances the replay with an exact frame clock, renders the UI in headless Chrome, synthesizes the configured print cues and tape-rate sound from the same event timeline, and writes `exports/IREN-2026-07-22-0927-1010.mp4`. Chrome, Node.js, and FFmpeg must be installed. An existing output file is never overwritten.

While it runs, the command reports warmup and audio stages plus frame percentage, render throughput, replay time, and a rolling ETA. Deterministic frame capture can take longer than the replay's displayed duration, especially at 1080p/30 fps.

Useful overrides:

```bash
./go.sh render \
  -symbol IREN -provider massive -source historical \
  -date 2026-07-22 -start 09:27 -end 10:10 \
  -warmup session -resolution 1920x1080 -fps 30 \
  -codec h265 -quality 25 \
  -output exports/IREN-open.mp4
```

`-warmup` also accepts a duration such as `20m`. `-codec` accepts `h264`, `h265`, or `av1`. Higher CRF `-quality` values make smaller, lower-quality files. `-speed 2` maps two seconds of replay time into each output second while retaining deterministic frame and audio timing.

## Live diagnostics

`./go.sh live` prints bounded diagnostics to the terminal. The important stages are:

- `IBKR TCP probe succeeded`: the configured host and port are reachable.
- `IBKR API handshake complete`: TWS/Gateway accepted the client ID and protocol handshake.
- `next_valid_id ... API session is ready`: the API session completed startup.
- `IBKR subscription request`: quote and tick-by-tick `Last` requests were sent for the symbol.
- `IBKR first quote` and `IBKR first trade`: market data is reaching the application.
- `IBKR heartbeat`: every five seconds, reports connection state, bid/ask, cumulative quote/trade callbacks, last-event times, and the latest IBKR status message.

The last stage printed identifies the failure boundary. Common examples:

- `TCP probe failed ... connection refused`: wrong host/port, API socket disabled, or Gateway not listening yet.
- Stops after `API handshake starting`: trusted-IP, API-version, or duplicate-client-ID problem.
- Handshake succeeds but an `IBKR error` follows the subscription: contract definition or market-data entitlement problem.
- Quotes increase but trades remain zero: the top-of-book subscription works, but tick-by-tick trade data is unavailable or not entitled.

Gateway farm-status messages are printed as `IBKR notice`; request and entitlement failures are printed as `IBKR error`. Individual prints are not logged, so diagnostics remain usable during a fast market.

## Controls

- Enter a ticker and press `Enter` or `GO`. The input selects its full contents on focus for quick replacement.
- Use the arrow buttons and recent-ticker dropdown to revisit symbols.
- Select the tick count from the toolbar. `CUSTOM` opens the controls panel.
- Use `CONTROLS` to change visible bars, tape rows, pane visibility, size visibility, and every sound parameter. `Master` sets the volume of print cues and the reversal bell. `Tape speed sound` sets the background volume. `Small prints` sets an audible floor for isolated, low-size trades.
- Press `SOUND START` once to satisfy the browser's audio gesture requirement. The same button switches print cues, the reversal bell, and the enabled tape-speed background on or off together.
- Press `/` while outside an input to focus the ticker field.
- Press `←` to rewind the last five seconds into their own pane. See [Live Rewind](#live-rewind).

Browser settings are saved in local storage, so changes remain available on the next run without editing files.

## Trade classification

Time and sales uses the latest top-of-book quote at receipt time:

| Print | Color |
|---|---|
| Below bid | Magenta |
| At bid | Red |
| Between bid and ask | White |
| At ask | Green |
| Above ask | Yellow |

At-bid and below-bid size is negative delta. At-ask and above-ask size is positive delta. Prints between the quote use the standard tick rule: an uptick is positive, a downtick is negative, and an unchanged print carries the previous direction.

The dollar value shown with each delta is the bar's signed net execution notional: every print contributes its price times its size times its direction. It is buyer-initiated notional minus seller-initiated notional, not the share delta multiplied by a closing price. Above `1T`, where a bar holds prints at several prices, that distinction matters.

## Performance model

Live feed callbacks do constant, bounded work: quote lookup, classification, one ring write, and a non-blocking enqueue to the recorder. Each symbol uses a fixed-size ring rather than an ever-growing slice. WebSocket clients pull from sequence numbers in batches, so a slow client cannot block the feed callback or allocate a queue per print. If a client falls behind the ring, the UI reports the overwritten count as `LAGGED`.

Live Rewind is a read-only view over events already delivered to the browser. It adds nothing to the feed callback, the recorder, or the audio path, and it keeps its own dirty flag so a rewound pane never forces a live redraw. Its aggregate state is recomputed from the buffer rather than cached: at 30,000 buffered events a full recompute measures about 0.13 ms and a seek with a full pane re-aggregation about 0.03 ms, against budgets of 8 ms and 100 ms, so no state keyframes are kept.

The canvas redraws only when data or dimensions change. Time and sales reuses a fixed DOM row pool. Rolling horizon totals use cumulative counters and binary searches rather than rescanning the trade history. The three fixed rows refresh every 100 ms, while WebSocket delivery retains the configurable 16 ms default batch. Old browser history is pruned in chunks to avoid repeated front-of-array work at the open. The audio worklet receives every delivered print and performs synthesis off the main thread with a fixed voice pool. Above 60 trades per second it progressively thins, shortens, and lowers only small-print cues; large prints always bypass that limiter and take priority over small voices.

The optional tape-speed background follows the same rolling one-second receipt-time rate shown in the `TAPE` metric. It maps speed to both a rising low-frequency pitch and a faster amplitude pulse: approximately 126 Hz / 3.8 Hz at 30 prints/s, 179 Hz / 6.6 Hz at 123 prints/s, 263 Hz / 9.6 Hz at 300 prints/s, and 360 Hz / 12 Hz at 500 prints/s. It runs on a separate gain path and automatically ducks beneath the existing print cues.

## Verify

```bash
go test ./...
go test -race ./...
go build -buildvcs=false ./cmd/tape-reading-tool
node scripts/audio-worklet-check.mjs
node scripts/rewind-check.mjs
```

The rewind check needs no browser and no server. It asserts eviction by receipt time, sequence-gap detection, gap-free reassembly after backfill, the behavior at the buffer floor, and that aggregate state recomputed at a sequence through the rewind buffer equals the state the live path held at that sequence. It also reports seek and recompute timings against their budgets.

With demo mode running, the dependency-free browser check drives local Chrome at the two target widths and saves screenshots under `/tmp`:

```bash
node scripts/browser-check.mjs
```

The replay panel check needs no running server and no recorded data of its own. It generates a deterministic recording of two symbols over two consecutive sessions, starts the application in replay mode against it, and drives the real replay lifecycle in Chrome: a paused mid-session position, a backward seek across the running regular-session low, a backward seek into the previous session, a ticker change mid-replay, a reload while paused, and advancing past a later low that must not be visible before the replay reaches it.

```bash
node scripts/replay-panel-check.mjs
```

Started as `./go.sh demo -rewind`, the same check also drives Live Rewind: it compares the live panes' rectangles before, during, and after a rewind, counts live canvas paints in both states, and exercises automatic 0.25× playback, the manual-pause latch, additional held replays, independent granularity, print stepping, and both automatic and LIVE-button returns.

## Notes

- IBKR charts use only the `Last` stream. `AllLast`-only average-price, derivative, combo, and other non-chart reports are not subscribed to and cannot affect tape, OHLCV, indicators, last price, or scale. The centralized eligibility policy also excludes unreported and invalid/status callbacks. Five-second heartbeats report callback, eligible, exclusion, and recorder-drop counters without logging normal prints.
- Exchange timestamps in the IBKR tick callback have one-second resolution. They assign one-minute candles; the persisted arrival sequence deterministically orders prints within a second. Rolling horizons, replay pacing, tape-rate measurement, and audio scheduling use the separate server-side local receipt time recorded in microseconds; browser batch-processing time is not used.
- Price scales expand immediately for genuine eligible highs/lows. Contraction waits 1.5 seconds and then eases by elapsed time, avoiding redraw-rate-dependent breathing while never clipping a new market move.
- Massive live mode also stamps each event when the Go server receives it; neither provider's browser WebSocket batching time is used for rolling metrics.
- The referenced `ticksonic-original` repository returned GitHub 404 during implementation. The mixer and synthesis path here were implemented directly from the requested behavior.


## Automatic trendlines

The one-minute market chart includes a **TRENDLINES ON / OFF** button beside the
1 MIN and 90 DAY controls. It defaults to ON and remembers the browser's choice.
Reset Controls restores ON. Small/large support and resistance lines are computed
locally in a bounded worker using already-loaded candles; turning them off also
stops the worker. Tick, daily, and Live Rewind charts are unchanged.

After the chart opens, background history loading targets 5,000 completed
one-minute candles without blocking the initial chart or tape. It reuses cached
history and downloads missing ranges from IBKR live/replay or Massive live/historical
replay. IBKR replay uses a history-only TWS/IB Gateway connection with the configured
client ID plus 2 (default 99); keep that ID free. Replay history is capped at the replay clock. A recording database and
provider access are required; sparse/new tickers may have fewer candles.

See [Auto Trendlines](docs/AUTO_TRENDLINES.md) for the algorithm, confirmation delay,
performance limits, tests, and deliberate differences from TradingView.

### Experimental automatic Kronos panel

The lower chart section is a plugin slot with **KRONOS FORECAST** (default),
**TICK CHART** (original price chart), or **BLANK**. The ADR slot is independent.
Kronos refreshes automatically for completed one-minute bars on the IBKR live
feed or the optional Massive gateway. It displays large, uncalibrated model frequencies, not buy/sell signals.
Default service: `http://127.0.0.1:8787`; connection and private bearer key are
configured only on the tape backend. See [setup, interpretation, tests and
limitations](docs/KRONOS_FORECAST.md). Recorded replay uses its own clock and
completed local candles; demo and direct Massive streaming without the gateway
do not generate forecasts.

Optional services and publication hygiene: [Local integrations](docs/LOCAL_INTEGRATIONS.md).

## Optional Massive market-data gateway

IBKR remains the default. To select a Massive-compatible shared gateway, put `MARKET_DATA_PROVIDER=massive`, `MARKET_DATA_GATEWAY_URL` and the optional `MARKET_DATA_GATEWAY_TOKEN` in ignored `.env`. The URL points to your own adapter implementing the [gateway contract](docs/MARKET_DATA_GATEWAY.md). No private repository or provider API key is required in this client. Gateway errors stay visible; there is no automatic fallback to another provider.

### Options Flow in the lower panel

Choose **OPTIONS FLOW** from the lower panel picker to compare 15s, 60s, and 5m
options premium pressure with the stock tape. It uses actual options trades and
quotes through the configured local options gateway. Kronos and Tick Chart
remain selectable. [Setup, interpretation, quality gates, and limitations](docs/OPTIONS_FLOW.md).

### Estimated GEX in the lower panel

Choose **ESTIMATED GEX** from the lower panel picker for a compact positioning
proxy: teal ↔ **RANGE / FADE BIAS**, amber ⇅ **EXPANSION BIAS**, gray when balanced
or inputs are missing/stale. It uses the existing slot, with **DETAILS** for scope,
coverage and assumptions. The calls+/puts− convention assumes dealer positions;
its colors describe damping/amplification, not bullish/bearish direction.
Recorded snapshots support replay without using current chains for past sessions.
[Calculation, setup, interpretation and replay limits](docs/ESTIMATED_GEX.md).

## Daily run and Bollinger readouts

See [the daily-context guide](docs/DAILY_EXTENSION.md) for readouts, formula, data behavior and checks.

## Momentum context beside the tape

A compact readout above time and sales shows **C/AVG**, explicit **BUY / SELL** flow arrows, stock **TIRED / CLIMAX / TURN**, and **3m VOL**. Green ↑ means up/buying flow; coral ↓ means down/selling flow; amber ⚠ marks exhaustion or slowdown; violet shows volume magnitude. Daily **DAY / BB** values sit beside LAST rather than repeating in the rail. It stays within the existing tape rail, without changing chart sizes or adding a panel. On laptop-height windows, RVOL PACE uses a shorter horizontal layout. Click C/AVG (or focus it and press Enter) for the explanatory dialog; Escape closes it.

- C/AVG is latest same-session close / average of the latest 15 minute closes, including a developing candle when available. UP requires strictly greater than 1.02; DOWN strictly less than 0.98. Missing or stale minute context shows a dash.
- TIRED (25–59) and CLIMAX (60+) use DaiDai's stock-only accelerating-leg heuristic. Daily extension alone does not produce exhaustion. Seven consecutive completed minutes are required, and a preceding climax is retained within the last 16 completed minutes through its first turn. These labels work without options data and are separate from the options panel's existing exhaustion watch.
- PUSH, EASE, PULL, and FLIP measure classified flow and midpoint progress over 15 seconds, comparing the prior 15 seconds. FLIP also requires matching opposite flow over 5 seconds. Thin, stale, or incomplete tape shows QUIET / BUILD. **TURN** requires a completed minute close through the preceding three candles' lows/highs after a measurable preceding leg. FLIP and PULL are early warnings, not a completed turn. Automatic trendline confirmation keeps its own definition.
- DAY is the developing close-to-close daily run, including the current price. BB is signed percent beyond the upper (+) or lower (−) daily Bollinger band; IN means inside. Like DaiDai, bands use 19 prior closes plus current price, 20 periods and 2 population standard deviations. Daily history is shared with the Daily Map loader. Provider adjustment semantics can differ from DaiDai; equal arithmetic does not guarantee equal provider prices.
- 3m VOL is the last three completed minutes / median volume at the same clock window in up to five earlier loaded sessions, requiring three complete windows. It reuses prepared minute history through a bounded read of the local cache even when the market chart is hidden, with no additional provider request. The existing chart can still hydrate its own history in the background. A missing minute is unknown, not zero. RVOL PACE retains its separate projected-current-minute / recent-candle baseline. The optional 1m RVOL histogram compares each one-minute candle’s volume with its 20-bar average.
- A DaiDai ticker click can carry an optional `alert_context` snapshot containing direction, CONT, MR direction, industry and timestamp. It is shown in details as alert-time context, separate from current readings. Manual ticker selection or replay detach clears it. Future timestamps and mismatched symbols are rejected; an old aggregate-replay click is left without scores when the exact snapshot is unavailable. Legacy review ranks are never renamed CONT. The public tool does not recreate scanner-wide industry confirmation.

These are descriptive, uncalibrated heuristics, not probabilities or entry instructions. News, sentiment, catalyst quality, float rotation, and forced liquidation are unchecked. Replay calculations exclude later sessions and developing candles from completed-turn evidence. Live Rewind keeps the strip on the main live tape; it does not present these readings as rewound data.

Validation: `node scripts/momentum-context-check.mjs` and `CHROME=/path/to/chrome node scripts/momentum-context-browser-check.mjs`. The browser check uses synthetic local data and verifies the full dashboard at laptop sizes, text fit, available tape rows, dialog controls, ticker changes and replay cutoffs.

### Five-minute range boxes

On the **1 MIN** chart, **5m BOXES** groups candles into five-minute periods aligned to the clock (for example, 09:55 through 09:59 ET). The outline marks the five-minute high and low. The hollow left tick marks the open and the filled right tick marks the close. Both sit at their exact prices, with a light tint between them. Hover anywhere inside a box to thicken its border and see both prices in the chart legend. A rising period has a solid blue outline, a falling period has a dashed amber outline, and a flat period has a dotted gray outline. The current box grows with the tape in live and replay. The overlay starts enabled, and the chart remembers your choice.

On the **1 MIN** chart, click **INDICATORS** beside **90 DAY** to switch
**Spring / Upthrust triangles** and **Imbalance wicks** independently. Each
switch controls its chart markings and its alert sound in live and replay.
Both start on. The browser remembers your choices across tickers and reloads.
**SOUND OFF** mutes all audio. Press **Esc** or click outside to close the panel.

### Imbalance wicks

The **1 MIN** chart highlights a shallow pullback that reclaims the new candle’s open. Any immediately preceding up or down candle (C1) qualifies, regardless of body size. After an up C1, the first move away from C2’s open must be down. Its low must stay at or above C1’s close minus 15% of C1’s body. The first trade back **at or above C2’s open** confirms a bullish wick. A down C1 mirrors the rule with an initial rise and a trade back at or below the open. An exact 15% retracement and a reclaim exactly 15 seconds after the minute starts both qualify.

A **lemon-yellow wick with a circled plus below the candle** identifies a bullish reclaim. A **violet wick with a diamond minus above the candle** identifies a bearish reclaim. Both strokes are five pixels wide with a dark outline and mark the segment from C2’s open to the extreme reached before the reclaim. The highlight stays at those prices even if the candle later reverses and its body crosses the original wick. With **SOUND ON**, a reclaim plays a short mechanical telephone ring once per candle, slightly higher for bullish and lower for bearish. A simultaneous spring or upthrust rings its desk bell alongside the phone. Replay uses the recorded trade sequence and market timestamps. Reloading or seeking restores available markers silently. The bundled ring is a trimmed excerpt from DrNI’s CC0 recording. [FeTAp 611-2 telephone bell](https://freesound.org/people/DrNI/sounds/164036/)

### Spring and upthrust alerts

The one-minute chart marks a possible spring with a **sky-blue ▲ below the candle** and a possible upthrust with an **orange ▼ above it**. Hover the arrow for the trigger price, reference level, reclaim time, activity and daily slopes. **SOUND ON** rings a single desk bell on the qualifying print. **SOUND OFF** keeps the arrows visible. Reloading or seeking restores markers silently.

Use `./go.sh live -chart` or the regular replay controls. In `config.yaml`, the `reversals` section sets `activity_multiple` (1.5), `stall_spreads` (1) and `reclaim_seconds` (12). Restart the tool and replay the same interval to compare thresholds. Both directions use receipt-time trades and fresh two-sided quotes. Historical IBKR ticks have one-second timestamp resolution.

- The slope of the last three completed daily closes selects the direction. A slope smaller in magnitude than 5% of the 14-session ATR is flat, in which case the five-day slope decides. Two flat slopes suppress alerts. Replay uses the daily baseline saved with a live recording or prior completed sessions in the prepared database. The chart shows when more daily history is needed.
- Each visit freezes a reference. Confirmed one-minute swings take priority, followed by session levels, classic pivots through S2/R2, Gexbot near/next concentrations, and daily SMAs 9, 20 and 200 when available. The opening range uses 09:30–09:35 ET. Whole and half dollars also qualify. A dime can join a stronger level. The full width of a group fits within two price ticks or one median spread over the preceding two minutes, whichever is larger.
- A spring requires a print below the reference and then a fresh print above it with the bid back at or above support. An upthrust mirrors this at resistance using the ask. Either three-second shares or print count can qualify against the median of forty preceding three-second windows. Alternatively, aggressive prints can stall beyond the level with at most one spread of additional movement in the two seconds after the initial second.
- A repeat requires a fresh sweep after 20 seconds and a five-second departure at least twice the grouping width beyond the zone. The cooldown and departure can overlap.

### Absorption zones

The chart's **ABS ON** button enables volume- and volatility-adjusted absorption
areas in live, replay and Live Rewind. Green **BUY ABS** means suspected buyer
absorption of selling; red **SELL ABS** means suspected seller absorption of
buying. Labels show relative volume and `TESTING` / `HELD`; broken areas fade.
Hover for details, or hide the overlay with **ABS ON** or its Controls checkbox.
These are Level 1 estimates, not confirmed icebergs or buy/sell instructions.
The detector warms from recorded ticks on replay seeks and never uses future
candles. See [the method, controls and validation](docs/ABSORPTION.md).

**0DTE expected move.** Tape reads the selected ticker’s opening and remaining moves through the stock gateway configured by `MARKET_DATA_GATEWAY_URL` and its optional bearer token. The gateway owns the upstream Market Regime address. The same route serves live and replay requests. The one-minute chart’s **0DTE** button toggles the selected ticker’s fixed opening high and low. Dashed purple lines show the levels and arrows identify levels outside the visible price scale. **0DTE remaining** in the ADR panel shows the current dollar and percentage estimate, the implied price range and the New York quote time. This uses Ethan's Alpaca OPRA integration independently of the optional Massive IV panel. A historical opening budget limit affects only the opening range. Replay requests use the playback timestamp; an unrecorded remaining move is labeled. A disabled or unavailable integration leaves the rest of the tape operational.

## DaiDai Signals overlays

Use `./go-chart.sh` and select a current setup in the native DaiDai Signals
tab. Solid coral STOP and dashed mint TAKE PROFIT +1R use the same price
axis as candles and ticks. Left labels move around the Daily Map. Arrows
indicate offscreen levels. The small shared scale also works without bars.
This follows [Cleveland and McGill on graphical perception](https://www.sciencedirect.com/science/article/pii/S0020737386800190)
and [WCAG guidance on redundant cues](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html).

Signals only shows the reference and a cent-rounded stop without YTT.
A YTT draft reflects stop edits against the fixed reference. A confirmed
position uses its average fill and initial planned risk for +1R, with the
observed protective stop displayed separately. Missing or invalid levels
pause alerts. Enable Tape sound to hear a register at +1R or a buzzer at
STOP once per level and phase on fresh last-sale crossings. No sound is
evidence of a fill. Reconnects, edits and first prints initialize the
crossing check. **Dismiss plan** removes only the matching pending plan.
It never cancels a broker order. Select again for a new preview.

### Local YTT prices

With the local position bridge enabled, both live chart panes display thick
amber manual stop drafts, cyan average entry, short red dashes for the working
broker stop and long mint dashes for local YTT take profit. Labels show
direction, price, mode and state. Arrows mark levels beyond the visible range.
Waiting, paused and review targets use lavender and a written state. An explicit
YTT target supersedes the automatic +1R display and sounds for that side.
YTT watches the bid for a long exit and the ask for a short exit. Tape only
displays those levels and never submits orders. Closing YTT clears its local
targets. Replay does not inherit live targets.

For paused historical cues see docs/EXTERNAL_REPLAY_CONTROL.md and
DaiDai docs/SIGNALS.md. REPLAY references are silent and read-only.
