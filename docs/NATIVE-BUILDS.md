# Native binaries

This repository tracks source, patches, data attribution, dependency locks and
the Gradle launcher. Build outputs, keystores, native binaries and downloaded
Maven artifacts are not tracked. All paths below are local.

- Materialize the checksum-pinned Maven artifacts with
  `python3 scripts/fetch-android-dependencies.py`.
- Install the Android toolchain specified in the README and Go 1.27.4. Export
  `JAVA_HOME`, `ANDROID_HOME` and `ANDROID_NDK_HOME`. On macOS or Linux with
  Git, curl, a shell, tar, make, Perl, patch and shasum, run
  `bash scripts/build-android-engines.sh`. This compiles libXray (with the
  checked-in patches), OpenConnect, OpenVPN Core/JNI, MMD SSH, AvaSing (sing-box v1.14.11), official Hysteria 2.14.1, and AmneziaWG for the
  four Android ABIs. The NDK uses its platform-specific host binary subdirectory.
- Use the exact source pins described in the notices. The optional local review
  dependencies are only for verifying the candidate; do not copy opaque build
  outputs into the initial public commit.
- To modify/replace OpenConnect, change the corresponding source in the native
  work folder, rebuild its ABI-specific JNI library, replace the matching
  library in `android/app/src/main/jniLibs/`, and rebuild and sign with your
  own test or release key. Inspect the license and full source/relink
  obligations before distributing the resulting APK.
- The build scripts pin sources and integrity checks; byte-for-byte
  reproducibility across environments has not yet been established.
