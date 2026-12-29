# AvaRoute 3.0.1 UI/UX Quality Audit & Stabilization Report

Branch: `review/gemini-3.0.1` (baseline `581006d`)  
Scope: React Native / TSX UI, theme tokens, localization dictionaries, and UI regression checks (native Kotlin/Go engines, signing, dependencies, and server configs preserved untouched).

## 1. Screen Blinking & Polling Stabilization

- **Local proxy / LAN polling (`LocalProxySettings.tsx`, `SharedSettings.tsx`, `VpnWorkspace.tsx`)**:
  - Root cause: `LocalProxySettings` remained mounted inside `SharedSettings` even when the modal was closed or another Settings tab (`connection`, `appearance`, `language`, `debug`) was active, polling `NativeModules.AvaLocalProxy.lanStatus()` every 2000ms without an in-flight guard or `AppState` check, returning a new object reference on every poll (`setLanStatus(status)`), flashing `"Waiting for VPN"` before initial resolution, and resetting `lanStatus` to `null` on transient errors (collapsing card height).
  - Fix: Added `active` prop to `LocalProxySettings`, wired via `SharedSettings` `onSectionChange={setSettingsSection}` so `LocalProxySettings` only polls when `visible && settingsOpen && settingsSection === 'apps'` and `expanded && localProxy.enabled && localProxy.lan`. Added `sameLanStatus`, `inFlight` lock, `AppState.currentState === 'active'` guard, `lanProbed` initial probe state, and last-snapshot retention on transient rejection.
- **Root workspace status & Just DNS polling (`VpnWorkspace.tsx`)**:
  - Root cause: `fetchStatuses()` (2300ms) and `dnsNative.dnsVpnStatus()` (1500ms) unconditionally replaced `states` and `dns` with fresh objects on every interval, triggering whole-tree re-renders and overwriting user typing in `dnsDraft`.
  - Fix: Added `sameStates` and `sameDns` equality checks, `dnsPollInFlight` lock, `AppState` guard in `refreshDns`, and guarded `dnsDraft` sync so it only updates from `current.resolver` while Just DNS is active (`connected`/`connecting`/`stopping`). Deduplicated `dashboardViewport` and `dashboardPreludeHeight` `onLayout` updates (`>= 1px` change).
- **Always-mounted Settings panels (`AvaTrafficHistoryPanel.tsx`, `AvaLiveTrafficPanel.tsx`, `AvaDebug.tsx`, `KillSwitchSettings.tsx`, `ExitTimeZone.tsx`, `WireGuardClientPanel.tsx`)**:
  - Added `active` gating in `SharedSettings` -> `AvaDebugPanel` -> `AvaLiveTrafficPanel` / `AvaTrafficHistoryPanel` (`settingsSection === 'debug'`) and `KillSwitchSettings` / `useExitGps` / `useExitTimeZone` (`settingsSection === 'connection'`).
  - Eliminated the 5s button/opacity blink in `AvaTrafficHistoryPanel` via `hasResult` ref + silent background refresh (`load(true)`) + `sameHistoryResult`.
  - Added `sameLiveSnapshot`, `KillSwitchSettings` `sameState` + `inFlight` + `AppState` guard, `ExitTimeZone` `sameZone`, and `WireGuardClientPanel` metrics equality + `AppState` guard.
- **Initial map jump & icon flash (`AvaHomeMap.tsx`, `XraySettings.tsx`)**:
  - Added `measuredRef` in `AvaHomeMap` (`HomeMap`) so initial layout snaps immediately instead of animating from `{0, 0}`.
  - Replaced `setAppIcons({})` clears in `XrayAppTrafficPanel` with `appIconsRef` delta fetching so app icons stay stable while searching or paging.

## 2. Screen-by-Screen UI/UX, Accessibility & Theme Refinements

- **Home & Dashboard (`AvaNeonDashboard.tsx`, `AvaAccountStrip.tsx`, `AvaAppUpdates.tsx`, `VpnWorkspace.tsx`)**:
  - Normalized orb status fallback (`Connected`, `Connecting…`, `Disconnected`), added `accessibilityState={{busy: !!o.latencyPending}}` on latency probe button and pressed state for long-press-only `onEdit`, and simplified redundant ink ternary.
  - Added `inset` prop on `AvaAccountStrip` (used flush in stored subscription account view), raised stacked metric breakpoint (`width / fontScale < 320`), matched horizontal gutter, and added `writingDirection` on HWID error messages.
  - Centered `AvaAppUpdateBanner` (`maxWidth: 540`) and added primary emphasis (`actionInk` via `LayoutPalette | ActiveLayoutPalette`) plus note typography spacing on update panels.
- **Subscriptions & Profile Library (`VpnWorkspace.tsx`, `VpnProtocolDesign.tsx`, `XraySubscriptionGesture.tsx`)**:
  - Fixed `compactToolbar` (`< 420` / `fontScale > 1.25`) and `stackLibraryControls` (`< 356` / `fontScale > 1.25`), added `numberOfLines={1} adjustsFontSizeToFit` on toolbar/action/saved-row `ControlLabel`s, moved `{!dashboardHome && notices}` below `screenHeading`, fixed `detectBadge` hierarchy, included `profileSubtitle` in `librarySelection`, and increased contrast between `selectedSubRow` (`accentSoft` / `cardActive`) and `subscriptionUtility`.
  - Removed `padding: 10` layout shift on `ProtocolCard` focus, removed rigid `aspectRatio: 1` vertical clipping on 2-column profile cards (`minHeight: 152`), applied ASCII-digit `sans-serif` styling on pure-ASCII titles with digits, and replaced the hardcoded `#5445bd` share drawer background in `XraySubscriptionGesture` with slate `#1f5c73` default and palette-backed high-contrast colors from `VpnWorkspace`.
- **Long-Press Config Editor, JSON & DNS (`VpnWorkspace.tsx`, `AnyConnectEditor.tsx`, `JustDns.tsx`, `XrayQrPreview.tsx`)**:
  - Added `useReduceMotion()`, Android dark top safe-area inset (`palette.hero` + light `StatusBar`), sticky `modalHeader` outside `KeyboardAvoidingView`, `radiogroup`/`radio` semantics + accent contrast on Resolver transport options, `number-pad` keyboard + numeral normalization on Port fields, `errorCard` containers for XOR warnings and save errors, `"Saving…"` label while saving, and error clearing on close.
  - Added active field border focus states and error banner treatment in `AnyConnectEditor`, `JustDns`, `ExtraVpnPanel`, `WireGuardClientPanel`, `XraySettingsPanel`, `AvaServiceSettings`, and `AndroidVpnSetup`, plus `SharedSettings`-style Android top inset + `StatusBar` in `XrayQrPreview`.
- **Settings, Traffic & Debug (`XraySettings.tsx`, `LocalProxySettings.tsx`, `AvaDebug.tsx`, `AvaLiveTrafficPanel.tsx`, `AvaTrafficHistoryPanel.tsx`, `AvaManualTrafficPanel.tsx`, `TrafficCharts.tsx`, `ExitTimeZone.tsx`, `KillSwitchSettings.tsx`)**:
  - Converted Xray IPv6 control to an accessible `Switch` row using `p.line`/`p.accentSoft` track and `p.accent`/`p.muted` thumb colors.
  - Expanded Local Proxy disclosure width (`flex: 1` on Enable label), added port field focus borders, separated selectable `username`/`password` lines at `fontSize: 15`, and added an initial `"Checking local network status…"` state before the first LAN probe completes.
  - Fixed RTL row ordering (`direction: 'ltr'` + `row-reverse` / `writingDirection`), `tabular-nums`, button `minHeight: 44` / pressed feedback, localized `TrafficRateChart`/`TrafficVolumeChart` semicolon separators, and `DifferenceChart` localized `accessibilityLabel`.
- **Admin Dashboard & Theme Integrity (`App.tsx`)**:
  - Wired `useReduceMotion()` on `moreOpen` and `form` modals, added Android dark top safe-area inset + light `StatusBar` on fullscreen `form` modal, replaced hardcoded `#3a6055` and `#c9cabe` row/state borders with `palette.line`, stacked `resourceCell`/`usageTile` at `100%` for `compactMetrics`, added `direction: 'ltr'` to RTL-flipped flex containers, added pressed feedback to `Button`, and added `adjustsFontSizeToFit` on `bottomNavLabel`.
- **Localization (`VpnTranslations.ts`, `AdminTranslations.ts`, `AppLanguage.ts`)**:
  - Populated missing UI strings across `en`, `fa`, `tr`, `lrc`, `ckb`, `ru`, and `zh-Hans` (keeping `en` and `fa` `ui()` strings intact and fixing missing `AdminTranslations` theme/debug keys).

## 3. Modified / Added Workspace Files

Modified (`28` files): `AdminTranslations.ts`, `AndroidVpnSetup.tsx`, `AnyConnectEditor.tsx`, `App.tsx`, `AppLanguage.ts`, `AvaAccountStrip.tsx`, `AvaAppUpdates.tsx`, `AvaDebug.tsx`, `AvaHomeMap.tsx`, `AvaLiveTrafficPanel.tsx`, `AvaManualTrafficPanel.tsx`, `AvaNeonDashboard.tsx`, `AvaServiceSettings.tsx`, `AvaTrafficHistoryPanel.tsx`, `ExitTimeZone.tsx`, `ExtraVpnPanel.tsx`, `JustDns.tsx`, `KillSwitchSettings.tsx`, `LocalProxySettings.tsx`, `SharedSettings.tsx`, `TrafficCharts.tsx`, `VpnProtocolDesign.tsx`, `VpnTranslations.ts`, `VpnWorkspace.tsx`, `WireGuardClientPanel.tsx`, `XrayQrPreview.tsx`, `XraySettings.tsx`, `XraySubscriptionGesture.tsx`.

Added (`2` files): `tests/check-local-proxy-ui-stability.cjs`, `UI-AUDIT-REPORT-3.0.1.md`.

## 4. Verification Summary

(Re-run after all edits in this workspace; Node/TS tests executed with local `node_modules` absent in this isolated worktree, using external read-only `NODE_PATH` for the `typescript` compiler package.)

- `tests/check-ui-review.cjs`: passes (pure TS checks, 24-theme WCAG & Glass composited contrast, StyleSheet integrity, reduced-motion checks).
- `neonThemeRegression.test.mjs`: passes (`4/4` tests).
- `tests/check-local-proxy-ui-stability.cjs` (added): passes (runtime verification of `LocalProxySettings`, `KillSwitchSettings`, `AvaTrafficHistoryPanel` polling/flicker fixes, `SharedSettings` tab notifications, plus static wiring/translation checks).
- Remaining `tests/*.cjs` (`33/34` total `.cjs` files pass); pre-existing failure in `tests/check-full-json-editor.cjs` at baseline line 29 asserting `/full\?\.runtime\(device\.fd\)/` on untouched native `XrayVpnService.kt`.
- `tests/check-local-proxy.sh` and `tests/check-xray-local-proxy.sh`: pass.
- Unverified / not runnable in this isolated environment: `tests/check-app-updates.sh` (`JSON_JAR` not set), `tsc --noEmit` full app bundle resolution (`node_modules` / React Native type packages not installed in worktree; custom AST/compiler pass filtering missing `@types/*` reported 0 semantic prop/property errors), ESLint, and live Android device/emulator visual rendering.

## 5. Integration and physical device verification

- Full TypeScript check passed after correcting the React Native `fontVariant` type in `AvaServiceSettings.tsx`.
- UI and polling regression checks, Neon theme tests (4/4), and exit GPS regression checks passed.
- ARM64 Lab installed on Android 16 with existing app data preserved. Verified long-press AnyTLS and Shadowsocks editors, full Xray JSON editor (Save/Cancel below the text field; keyboard opens), English/Persian layout, App traffic settings and active local proxy disclosure.
- Two UI hierarchy snapshots after multiple polling intervals were identical, both with VPN disconnected and connected; no idle-state failure or visible layout shift in the tested view.
- AnyTLS connected, VPN was validated by Android, local HTTP proxy returned HTTP 204 in 0.42 s, then disconnected cleanly. No matching fatal JS/Android errors in the checked log window.
- Other engines, second-device hotspot traffic, and all remaining visual screen/theme combinations have not been independently re-tested on-device in this UI pass.
