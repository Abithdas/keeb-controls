#!/usr/bin/env python3
"""Print the end of a log as GitHub annotations, which can be read without signing in."""
import sys

title, path, limit = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 12000
text = open(path, encoding="utf-8", errors="replace").read()[-limit:]
parts = [text[i:i + 3500] for i in range(0, len(text), 3500)][:9]
for number, part in enumerate(parts, 1):
    body = part.replace("%", "%25").replace("\r", "").replace("\n", "%0A")
    print(f"::notice title={title} {number}/{len(parts)}::{body}")
