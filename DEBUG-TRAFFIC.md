# AvaRoute Debug / on-device traffic monitor

Settings → Debug. Start a capture while the VPN is connected. The values are
cumulative native VPN-engine counter deltas (bytes, with decimal MB for
readability). No integration of instantaneous speed and no device-wide
TrafficStats measurement. Close Settings; the capture remains active in the
workspace. Reopen Debug and stop before disconnecting. Counter resets or
connection changes make the capture incomplete, preserving only the last
verified sample. No server delta is calculated for incomplete runs.

- Xray uses a fresh snapshot of the managed VPN inbound (tag `vpn`): this
  includes direct routes inside Xray but excludes the separate local-proxy
  inbounds. These are inner/accounted bytes, not encrypted interface bytes.
- WireGuard and AmneziaWG use native cumulative peer transfer statistics.
- OpenVPN, AnyConnect, SSTP and MMD SSH expose cumulative native counters from
  existing rate-sampling paths; samples may lag the UI by a few seconds.
- Experimental L2TP/IPsec counts successful inner IPv4 packet bytes from the
  native TUN path; this excludes outer ESP/UDP overhead. The local synthetic
  round-trip and counter tests passed; the live gateway connection remains
  unverified. See [L2TP/IPsec notes](L2TP-IPSEC-NOTES.md).
- Platform IKEv2, standalone SSH TUN and Just DNS do not yet expose reliable
  per-engine totals; the UI reports unavailable instead of estimating.
- If the account is known from an in-app subscription connection, Start and
  Stop query that account's cumulative usage using the existing read-only
  subscription API. A transient failure or missing counter gets one retry. If
  the starting observation is still unavailable, capture does not silently start:
  retry or explicitly start local-only capture. A failed end observation is
  reported, not substituted with a later cached total. Server and local observations
  have separate timestamps.
  Otherwise enter exact cumulative server totals in bytes manually. A server
  counter decrease/reset is not comparable. Account sharing, reporting delays,
  protocol overhead, direct routes and different accounting scopes can cause
  a difference, which is not proof of overbilling.
- Debug events are bounded to 200 in-memory app connection states, UI errors,
  known native error codes and capture events. No raw packet data, config,
  account token, credential, or raw engine access log is retained. The user
  may explicitly share the report or clear the events. Process termination
  discards the session.

Offline fixture: `node tests/check-debug-traffic.cjs`; native rate fixtures
remain under `tests/check-*-rates.sh`.

## 60-day on-device usage history

Native VPN services collect their own counter deltas independently of the React
screen and persist daily per-engine aggregates in SQLite under Android
`noBackupFilesDir`. The user chooses an inclusive range of local calendar
dates (today plus the previous 59 days), sees daily and range totals, and can
share the report. Rows are pruned on writes and app access; a dormant app
cannot run a pruning task until it is active again. There is no retroactive
history for traffic before installing this version. Historical rows store no account data, packet
contents, destination or remotely collected telemetry. The explicit Debug capture is still available. Automatic comparisons run in
the existing native VPN process for a known HTTPS subscription, once every
60 seconds while counter observations are fresh. A short-lived, single-use,
Android Keystore-encrypted handoff binds the subscription link to the newly
starting engine; the native process holds the link in memory during the
session. No link, account identifier, or credentials are written in the
comparison history. Quick tile Xray reconnects use the verified stored
subscription selection; other quick/manual connections without a reliably
associated account do not invent a server comparison. HTTP subscription
links are not polled automatically. No requests are made for unsupported
engines or after the sampler stops (an already in-flight request may finish).

Comparison uses consecutive observations with a valid local counter and
fresh server account total at each endpoint. A counter reset, missing
server reading, stale local sample, session change or midnight-crossing
interval does not generate a fabricated difference. A new valid baseline
is required after a failure. The two independent readings may not be
simultaneous and server usage reports may be delayed. Phone totals for the
matched windows and corresponding server deltas are persisted as daily
per-engine sums in the same private database. The difference is server
minus phone; negative and positive differences are shown around a zero
line in the optional difference view, with a dot for verified zero and
no marker for unknown days. The default chart overlays phone and server
daily usage on one zero-based scale, with a solid cyan line and dashed
amber line. It breaks both lines across missing paired days, and shows
markers for a single date or identical/zero consumption. The range report
refreshes locally while open, includes coverage limitations, daily
values and CSV sharing. Full on-device traffic is shown separately.
The 60-day window never infers old server usage, untracked time or exact
billing. Server usage may include activity on other devices.

Native observations are buffered for at most approximately 10 seconds during
normal active sampling, with final flush on normal teardown. An abrupt
process death, unsupported engine, failed native sample or database error can
leave an incomplete history. Counter resets are marked, never treated as
negative usage. An interval crossing midnight is attributed to the local day
of its ending sample (not fabricated as a fractional estimate). A date with
no observations is unknown, not zero. No wake lock or permanent background
service is added; native samplers only run with their existing VPN engine.

Offline native accumulator test: `bash tests/check-daily-traffic.sh`.

## Home subscription card

For the selected subscription on the visible Home screen, remaining data is
refreshed from the original server once every 60 seconds and on return to
the foreground. Duplicate requests within the refresh hook are suppressed.
This is independent of the VPN service's background comparison sampling;
no additional background timer is started for the Home card. A failed or
empty response retains the last valid values with an outdated badge.
The last successful read time is shown, and remaining time is recomputed
locally every 30 seconds from the server-provided expiry (with days/hours or
hours/minutes). Unknown or unlimited expiry is not converted into a fictitious
countdown. No profile or routes are changed by refreshing.

## Automatic live monitor

The Debug screen now reads the latest local snapshot about every two seconds
while connected. The native sampler writes it at most every three seconds,
and immediately after a server observation or a normal disconnect. The
snapshot includes observed session duration, phone upload/download, paired
phone/server totals, difference, and independent sample timestamps. It is
one latest row per engine, not another packet log; no raw URLs or identifiers
are stored. The same existing native server observer still reads the account
once per minute. The daily chart refreshes from the local database every
five seconds while its screen is open. No additional account polling or
background service is introduced. Disconnected, stale, resetting, waiting
and missing observations are labeled explicitly; the last valid paired
values do not masquerade as a current server difference.

Offline checks: `bash tests/check-comparison-monitor.sh`,
`node tests/check-live-monitor.cjs`, and
`python3 tests/check-daily-traffic-db.py`.

### Reset automatic comparison
In Settings → Debug → Automatic live monitoring, tap **Reset usage comparison** and confirm. This deletes only automatic comparison samples and live snapshots across engines. An ongoing VPN stays connected; the next valid baseline starts fresh. Daily on-device bytes, manually entered server reports and subscriptions are preserved. Two valid server samples are still required; an empty comparison is unknown, not zero.
