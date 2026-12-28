"""Read-only ADB assertions. Run with the exit zone ID before activating sync.
Enable sync on the paired phone, then disable it or disconnect after the prompt.
"""
from pathlib import Path
import os
import subprocess
import sys
import time

adb = str(Path(os.environ["ANDROID_HOME"]) / "platform-tools/adb") if "ANDROID_HOME" in os.environ else "adb"


def read():
    command = ("getprop persist.sys.timezone; settings get global auto_time_zone; "
               "settings get global auto_time")
    result = subprocess.check_output([adb, "shell", command], text=True, timeout=6)
    zone, automatic_zone, automatic_clock = result.strip().splitlines()
    return zone, automatic_zone, automatic_clock


def wait_for(expected):
    end = time.monotonic() + 120
    while time.monotonic() < end:
        actual = read()
        if actual[2] != expected[2]:
            raise RuntimeError("Device clock preference changed")
        if actual == expected:
            return
        time.sleep(1)
    raise RuntimeError(f"Expected {expected}, observed {actual}")


if __name__ == "__main__":
    original = read()
    target = sys.argv[1]
    if target == original[0]:
        raise ValueError("Select an exit with a different time zone")
    print("Initial state", original, "Enable sync now.", flush=True)
    wait_for((target, "0", original[2]))
    print("Target confirmed. Disable sync or disconnect now.", flush=True)
    wait_for(original)
    print("Original time zone and both automatic preferences restored.")
