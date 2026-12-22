# Subscription device identity (HWID)

AvaRoute uses the interoperable subscription request headers documented by
[Remnawave](https://docs.rw/features/hwid-device-limit/),
[PasarGuard v5.6.0](https://github.com/PasarGuard/panel/blob/v5.6.0/tests/api/test_hwid.py),
and [3x-ui](https://github.com/MHSanaei/3x-ui/blob/main/docs/content/docs/en/config/clients.mdx).
This is not tied to one panel vendor or one VPN protocol.

- X-HWID: 64 hexadecimal characters, derived with HMAC-SHA256 from a
  cryptographically random per-install secret and the subscription server's
  canonical host/port. The secret is private, excluded from Android backup,
  and shared across the native VPN worker processes. An app update preserves
  the identity; reinstalling or clearing app data creates a new installation.
  Distinct providers cannot correlate using the HWID; alternate domains or
  custom ports can count as different provider identities.
- X-Device-OS: Android. X-Ver-OS and X-Device-Model are bounded,
  optional OS version and product model. No IMEI, hardware serial, Android ID,
  MAC address, advertising ID, contact data or raw installation secret.
- The same ID is used during subscription import, refresh, read-only
  usage-header polling, and verified same-origin native configuration
  downloads. No change is made to VPN packet traffic, update/ad requests,
  unrelated external services or arbitrary redirects. Explicitly imported
  HTTP links remain supported, but HTTPS is recommended because HTTP
  exposes request metadata in transit. Same-host HTTP-to-HTTPS
  upgrades preserve the ID.
- Standard rejection flags (blocked, limit reached, HWID required) and
  PasarGuard's explicit JSON 403 details are reported to the user.
  A generic HTTP failure is not assumed to be a device limit.
  The client does not rotate the ID or retry without it to bypass a device
  restriction. A corrupted private identity fails closed instead of taking
  another device slot.

**Compatibility:** any panel consuming these standard headers can recognize
AvaRoute. A provider with an unsupported User-Agent policy must allow the
existing AvaRoute subscription User-Agent (kept unchanged for compatibility).
Opaque subscription wrappers must forward the same headers to their
upstream if they enforce that upstream's device cap. The client does not
claim a live test against every panel or that servers without HWID support
will enforce limits. HWID identifies subscription fetches, not simultaneous
VPN connections; previously downloaded static configs are governed by the
server's own authorization and connection policy.

The Android app does not collect install IDs centrally or transmit these
headers to a telemetry service. This feature is for a user-selected
subscription provider's device-slot policy.

Offline integration: after compiling the Android release Kotlin classes,
run tests/check-hwid-integration.sh. This verifies a stable identity across
provider requests, separation of different providers/installs, actual HTTP
request headers, redirect policy, and explicit rejection handling without
using a production account.
