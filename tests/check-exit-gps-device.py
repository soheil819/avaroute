"""Read-only ADB regression check. Connect AvaRoute with GPS sync, then foreground Maps.
Set CHECK_TASK_REMOVED=1 after swiping AvaRoute out of Recents to test task removal.
Select the phone with ANDROID_SERIAL when multiple devices are attached.
Never print coordinates or full location diagnostics.
"""
import os
import re
import subprocess
import time
from pathlib import Path

adb = str(Path(os.environ["ANDROID_HOME"]) / "platform-tools/adb") if "ANDROID_HOME" in os.environ else "adb"


def seconds(text):
    units = {"d": 86400, "h": 3600, "m": 60, "s": 1, "ms": .001}
    return sum(int(n) * units[u] for n, u in re.findall(r"(\d+)(ms|[dhms])", text))


def sample():
    cmd = ("cat /proc/uptime; dumpsys location | grep 'last location='; "
           "dumpsys activity services com.avatun.mobile | grep 'isForeground=true'; "
           "dumpsys window | grep mCurrentFocus || true")
    raw = subprocess.check_output([adb, "shell", cmd], text=True, timeout=10)
    now = float(raw.split()[0])
    fixes = {}
    for line in raw.splitlines():
        match = re.search(r"Location\[(gps|network|fused) ([^ ]+).*?et=\+([\dhms]+)", line)
        if match:
            provider, coords, elapsed = match.groups()
            fixes[provider] = (coords, now - seconds(elapsed), " mock" in line)
    if "foregroundId=28642 " not in raw:
        raise RuntimeError("GPS foreground service missing")
    if "com.google.android.apps.maps/" not in raw:
        raise RuntimeError("Maps does not have window focus")
    if len(fixes) != 3 or len({fix[0] for fix in fixes.values()}) != 1:
        raise RuntimeError("Missing or conflicting GPS, network and fused positions")
    if not all(-1 < age < 3 and mock for _, age, mock in fixes.values()):
        raise RuntimeError("Stale or non-mock location")
    return fixes["gps"][0]


if __name__ == "__main__":
    if os.getenv("CHECK_TASK_REMOVED") == "1":
        recents = subprocess.check_output([adb, "shell", "dumpsys activity recents"], text=True, timeout=10)
        if re.search(r"(?:realActivity|mActivityComponent)=com\.avatun\.mobile/", recents):
            raise RuntimeError("Swipe the AvaRoute task away before this check")
        events = subprocess.check_output([adb, "shell", "logcat -b events -d -s wm_destroy_activity:I"], text=True, timeout=10)
        if not any("com.avatun.mobile/" in line and "remove-task" in line for line in events.splitlines()):
            raise RuntimeError("No AvaRoute task removal observed")
    initial = sample()
    for _ in range(20):
        time.sleep(2)
        if sample() != initial:
            raise RuntimeError("Location changed during a stationary VPN session")
    print("All 21 samples stayed fresh, mocked and stationary with Maps open.")
