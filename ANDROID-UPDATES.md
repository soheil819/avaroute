# GitHub updates in AvaRoute for Android

This source supports a **direct-distribution release** installed from GitHub.
**Signing-key migration at v1.6.23:** save subscription links, profiles, credentials and settings before uninstalling any Android release up to v1.6.22. A direct update with a different signing identity is not possible. Uninstall the old app and install v1.6.23 manually from the official GitHub release. Keep the new key and Android package unchanged for subsequent releases. The macOS release is unaffected.
Opt in with `cd android && ./gradlew :app:assembleRelease -PavaDirectUpdates=true`
(add architecture, reproducible native build and protected signing options for the
release you are preparing). The default build has no GitHub updater or APK installer
permission. **Do not distribute self-updating builds through Google Play**; use the
Play update channel and keep `avaDirectUpdates` off for those builds.

## Publish a release that the direct build can use

1. Increase Android `versionCode` and set `versionName` to a higher `X.Y.Z`.
2. For releases after v1.6.23, build the APKs with the new authorized signing identity established by v1.6.23.
   An APK signed with the local test certificate cannot become an update for a public release
   signed with another key, or the reverse. Keep production credentials offline with independent encrypted recovery backups. Never commit signing keys or passwords.
3. Publish the release in [soheil819/avaroute](https://github.com/soheil819/avaroute)
   as stable (not draft or prerelease), with a tag exactly `vX.Y.Z`.
4. Attach standalone APK assets using the exact names `AvaRoute-ARM64.apk`,
   `AvaRoute-ARM.apk`, and `AvaRoute-Universal.apk`. The app also accepts matching
   `AvaRoute-X86.apk` or `AvaRoute-X86_64.apk` when you offer those splits.
   Confirm that the published assets report a SHA-256 `digest` in GitHub's release API.
   Do not replace assets of an already-published release; create a new tag and version instead.

The foreground client quietly requests only the public latest-release metadata from GitHub;
it sends no credentials, config, device identifier, or account details. GitHub or its CDN
can see network connection information normally exposed by HTTPS requests. Automatic retries
are cached per app process. The in-app banner can be dismissed for a given version, and
Settings → Connection → App updates always has access to a manual check and GitHub page.

Downloading is opt-in. The app allows only the configured repository and its fixed HTTPS
asset CDNs, streams into its private cache with capped time/size, verifies the GitHub asset
digest, requires the current package name, matching release name and strictly higher Android
version code, and checks that APK signers match the installed app's current signers. GitHub's
digest checks asset integrity but is not a second signing identity. Android still controls
whether installation from this source is permitted. Tap **Download & install** once to
download, verify and continue to the installer while AvaRoute remains foreground. On Android
8 and newer, AvaRoute opens its system per-app installation permission page if needed. Returning with permission
granted continues the same verified APK into the normal Android installer, including on
devices that resume AvaRoute without reporting a Settings activity result; returning without
permission leaves the download ready without repeatedly opening settings. If AvaRoute is sent
to the background before the download completes, it keeps the verified APK ready for the next tap. The Android installer
still verifies the APK and requires confirmation. An update can stop any active AvaRoute VPN connection. Missing or invalid digest
disables automatic download; the official release page remains available.

Test the release parser locally with `tests/check-app-updates.sh` (see that script for
the two JVM prerequisites). A real staged release on the public repo plus a device using
the same signing identity is required for a live update and installer test.

### Device smoke test for install permission

With a same-signer APK from a higher stable version available:

1. Tap **Download & install** with AvaRoute foreground; after verification the permission
   page or installer opens without a second app tap. If the permission is already granted,
   cancel the normal installer confirmation and return.
2. Turn off **Allow from this source** for AvaRoute. Tap **Install update** and confirm the
   Android settings page names AvaRoute. Go back without granting access; the APK stays ready
   and neither settings nor the installer opens again.
3. Tap **Install update** again, enable **Allow from this source**, and return. Confirm Android
   asks to install without downloading the APK again. Cancel this system confirmation and
   verify the installed version is unchanged.
4. With permission still enabled, tap **Install update** again. The system installer should
   open directly, without the settings page.
5. Force-stop AvaRoute while its settings page is open, then relaunch. No install prompt
   should open automatically because there is no longer an active install request.
