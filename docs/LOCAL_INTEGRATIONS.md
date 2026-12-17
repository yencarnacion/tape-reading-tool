# Optional local integrations

A clean checkout can run `./go.sh demo -chart -xtra` with no credentials or other apps.
IBKR live tape, ADR, stock replay, and audio retain their normal setup. All
integrations below are optional backend configuration; none is a build dependency.
Keep real settings in ignored `.env` or environment variables, and personal
notes, recordings, screenshots, and archives in ignored `local/`, `data/`, or
outside the repository. Publish synthetic examples only.

- **Options:** [gateway and archive contract](OPTIONS_GATEWAY.md).
- **Forecast:** [Kronos setup](KRONOS_FORECAST.md); defaults to loopback. Change
  `KRONOS_URL` locally for your service, or set `KRONOS_ENABLED=false`.
- **External replay:** [public control protocol](EXTERNAL_REPLAY_CONTROL.md).
  A controller can be changed without changing the tape reader.
- **Position overlay:** set `TAPE_POSITION_STATUS_URL` to a loopback HTTP(S)
  status endpoint. Unset means disabled. The older explicit setting
  `TRADING_TOOLS_STATUS_URL` remains supported for compatibility. There is no
  hardcoded service address. Redirects and URL credentials are rejected.

The position adapter's GET response is deliberately small:

```json
{
  "mode": "live",
  "SelectedSymbol": "TEST",
  "long_entry_stop": "99.75",
  "short_entry_stop": "101.05",
  "manual_stop_preview": "101.95",
  "ManagedSymbol": "TEST",
  "Position": {"symbol": "TEST", "quantity": -10, "average_price": "100.50"},
  "Stop": {"stop_price": "102.00"}
}
```

`Position` and `Stop` may be null. Money can be a number or decimal string.
The four selection and draft fields are optional. On matching tick and
one-minute charts, a manual stop appears as a thick solid amber **LONG STOP
DRAFT** or **SHORT STOP DRAFT** line even before a position exists. A
proposed replacement on the managed symbol appears as **EDIT STOP DRAFT**.
The working stop keeps its own label. An off-screen price gets a directional
badge. Matching prices use a single stop line. Drafts do not trigger sounds,
set targets or modify protection.

The adapter returns only the chart's symbol, quantity, average, stop and
applicable draft levels. It discards account metadata and unrelated fields.
`/api/trading-position` is loopback-only, rejects foreign browser origins
and disables caching. A connected live or Massive chart accepts live, demo and shadow drafts.
Simulated levels carry **DEMO** or **SHADOW** in the label. A demo chart
accepts only demo drafts. Disconnecting or switching symbols removes stale
drafts. Rewind, replay and render suppress current drafts.

Before publishing changes, run `python3 scripts/check-public-tree.py`. This
checks tracked and unignored candidate files for common credential literals,
personal absolute paths, deployment addresses, private chat links, and local
data artifacts. It is a guard, not proof against every possible secret; review
the diff and keep credentials out of source files in the first place.
