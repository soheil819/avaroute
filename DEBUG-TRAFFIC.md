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
- Platform IKEv2, standalone SSH TUN and Just DNS do not yet expose reliable
  per-engine totals; the UI reports unavailable instead of estimating.
- If the account is known from an in-app subscription connection, Start and
  Stop query that account's cumulative usage using the existing read-only
  subscription API. Server and local observations have separate timestamps.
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
