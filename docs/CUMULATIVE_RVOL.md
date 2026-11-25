# Five-session cumulative RVOL API

The one-minute chart now shows one RVOL column per candle. The five-session cumulative calculation remains available to API clients. [Current chart guide](../README.md)

## Calculation

For a completed minute ending at time `t` in New York:

`RVOL(t) = today's cumulative RTH volume through t / mean(cumulative RTH volume through t for each of the 5 prior sessions)`

- RTH is **09:30 through 16:00 America/New_York**. Premarket and after-hours
  volume are excluded. This differs intentionally from the existing day-volume
  readout, which starts at 04:00.
- Use exactly five prior sessions with returned regular-session aggregates,
  never five calendar days or a mean of individual minute ratios. The current
  session is excluded from the baseline. Weekend/holiday dates without RTH
  bars do not count. A newly listed or continuously halted symbol with fewer
  than five represented sessions shows an insufficient-history state.
- Compare the same ET minute, including across daylight-saving changes.
  Empty intervals within a successfully fetched range have zero added volume;
  the cumulative sum carries forward. This experiment uses the fixed
  09:30–16:00 window on every session date; it does not detect early exchange
  closes, so that window can include post-close prints on half-days.
- Both numerator and denominator use the **selected provider's historical
  one-minute aggregates**. IBKR live prints are not added to IBKR history;
  Massive trades are not combined with an IBKR baseline. Providers can report
  different RVOL values because of differences in volume filtering.
- At **10:15 ET**, the latest eligible bar covers **10:14–10:15**. A request
  after the next minute boundary can refresh the current session's completed
  bars and pick up late or revised aggregates.
- A zero baseline yields no ratio. Unavailable history or fewer than five prior sessions produces an availability status.

## Data and lifecycle

The existing recording database must be enabled (the normal default). It holds
the aggregate cache; detailed historical ticks are not required. Both IBKR
live mode and Massive mode are supported, including the configured Massive
gateway. IBKR uses its existing live history connection; current-session
refreshes are limited to a one-day TRADES request. Massive uses its existing
REST/gateway configuration and subscription. No additional API key is introduced.

The study fetches today's completed RTH prefix and enough fully covered prior
history for five sessions, in paced weekly chunks bounded to 28 calendar days.
Only aggregate rows are read. Provider/source isolation, coverage checks, and
an exclusive upper time boundary prevent mixing partial recordings with full
historical volumes. It shares the background-history gate so it does not add
concurrent bulk history downloads. Same-minute requests share a cached result;
completed prior-session history persists on disk.

The legacy endpoint is `POST /api/cumulative-rvol?symbol=SYMBOL`. It accepts same-origin requests for the active ticker. The chart histogram computes its ratios locally from the chart bars.

Historical replay with an explicit IBKR or Massive provider uses the replay
clock, never wall time, and excludes forming/future minutes. A mixed-provider
replay and demo mode show an unavailable state instead of synthetic RVOL.

Provider references:

- [IBKR historical bars and volume filtering](https://interactivebrokers.github.io/tws-api/historical_bars.html)
- [Massive minute aggregates and empty intervals](https://www.massive.com/docs/rest/stocks/aggregates/custom-bars)

## Verification

```sh
go test ./internal/server -run CumulativeRVOL
```
