#!/usr/bin/env python3
"""Check all statically written EN/FA UI pairs have an additional-language row.

Runtime labels such as profile names, domain names, numeric values and OS-native
dialogs intentionally do not use this app-owned translation catalog.
"""
from pathlib import Path
import json
import re
import sys

sources = Path(__file__).resolve().parent.parent / "Sources"
quoted = r'"(?:\\.|[^"\\])*"'
dictionary_entry = re.compile(r'^\s*(' + quoted + r')\s*:\s*\[', re.M)
ui_pair = re.compile(r'\b(?:tr|translate)\(\s*(' + quoted + r')\s*,\s*(' + quoted + r')\s*\)')

def keys(text):
    return {json.loads(m[1]) for m in dictionary_entry.finditer(text)}

main = keys((sources / "AvaLanguage.swift").read_text().split("static let androidEntries")[0])
traffic_file = sources / "MacTrafficStrings.swift"
traffic = keys(traffic_file.read_text()) if traffic_file.is_file() else set()
missing = []
count = 0
for file in sorted(sources.glob("*.swift")):
    if file.name == "AvaRenewalView.swift":
        # Old renewal UI removed from the product.
        continue
    for match in ui_pair.finditer(file.read_text()):
        en, fa = map(json.loads, match.groups())
        if en == fa:
            continue  # Protocol labels are intentionally not translated.
        count += 1
        if en in main or en.replace("AvaRoute", "AvaClient") in main:
            continue
        if file.name == "MacTrafficHistoryView.swift" and en in traffic:
            continue
        missing.append((file.name, en))
if missing:
    for name, en in sorted(set(missing)):
        print(f"MISSING [{name}] {en}")
    sys.exit(1)
print(f"PASS: {count} static UI translation calls, {len(main)} central and {len(traffic)} traffic-specific exact catalog rows.")
