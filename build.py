#!/usr/bin/env python3
"""Build dist/index.html: read the Ghostty theme files, compute color
features for each theme, and put the data, CSS, and JS into one page.

Usage: python3 build.py [--themes DIR]
"""

import argparse
import colorsys
import json
import math
import os
import statistics
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEFAULT_DIRS = [
    "/Applications/Ghostty.app/Contents/Resources/ghostty/themes",
    os.environ.get("GHOSTTY_RESOURCES_DIR", "") + "/themes",
    "/usr/share/ghostty/themes",
    "/usr/local/share/ghostty/themes",
]
ACCENTS = [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14]


def norm_hex(value):
    v = value.strip().lstrip("#").lower()
    if len(v) == 3:
        v = "".join(c * 2 for c in v)
    if len(v) != 6 or any(c not in "0123456789abcdef" for c in v):
        return None
    return "#" + v


def parse_theme(path):
    t = {"palette": [None] * 16}
    for raw in path.read_text(errors="replace").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = (s.strip() for s in line.split("=", 1))
        if key == "palette":
            if "=" not in val:
                continue
            idx, col = val.split("=", 1)
            try:
                i = int(idx)
            except ValueError:
                continue
            if 0 <= i < 16:
                t["palette"][i] = norm_hex(col)
        elif key in ("background", "foreground", "cursor-color", "cursor-text",
                     "selection-background", "selection-foreground"):
            t[key] = norm_hex(val)
    if not t.get("background") or not t.get("foreground"):
        return None
    if any(c is None for c in t["palette"]):
        return None
    return t


def rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))


def lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rel_lum(h):
    r, g, b = (lin(c) for c in rgb(h))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(a, b):
    la, lb = rel_lum(a), rel_lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def oklab(h):
    r, g, b = (lin(c) for c in rgb(h))
    l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
    m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
    s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b
    l, m, s = (math.copysign(abs(x) ** (1 / 3), x) for x in (l, m, s))
    return (
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    )


def features(t):
    bg, fg = t["background"], t["foreground"]
    accents = [t["palette"][i] for i in ACCENTS]
    L_bg, a_bg, b_bg = oklab(bg)
    acc_lab = [oklab(c) for c in accents]
    # Saturation: mean OKLab chroma of the accent colors.
    chroma = statistics.mean(math.hypot(a, b) for _, a, b in acc_lab)
    # Warmth: tint of background and foreground, plus accent bias.
    # +b is yellow, +a is red, so 0.5a + b points to "warm".
    def warm(lab):
        return 0.5 * lab[1] + lab[2]
    warmth = (2 * warm(oklab(bg)) + warm(oklab(fg))
              + statistics.mean(warm(x) for x in acc_lab))
    # Accent "pop": mean lightness distance from background to accents.
    pop = statistics.mean(abs(L - L_bg) for L, _, _ in acc_lab)
    return {
        "dark": 1 - L_bg,
        "contrast": math.log(contrast(bg, fg)),
        "vivid": chroma,
        "warm": warmth,
        "tint": math.hypot(a_bg, b_bg),
        "pop": pop,
    }


def ghostty_version():
    """Return for example "Ghostty 1.4.0", or "Ghostty" if unknown."""
    for exe in ("ghostty", "/Applications/Ghostty.app/Contents/MacOS/ghostty"):
        try:
            out = subprocess.run([exe, "--version"], capture_output=True,
                                 text=True, timeout=10).stdout
        except (OSError, subprocess.TimeoutExpired):
            continue
        for line in out.splitlines():
            if line.startswith("Ghostty "):
                return line.strip()
    return "Ghostty"


def find_dir(cli):
    for d in [cli] + DEFAULT_DIRS if cli else DEFAULT_DIRS:
        if d and Path(d).is_dir():
            return Path(d)
    sys.exit("Ghostty themes folder not found. Use --themes DIR.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--themes", help="folder with Ghostty theme files")
    ap.add_argument("--out", default="dist",
                    help="output folder (use docs for GitHub Pages)")
    args = ap.parse_args()
    tdir = find_dir(args.themes)

    themes, skipped = [], 0
    for p in sorted(tdir.iterdir(), key=lambda p: p.name.lower()):
        if not p.is_file():
            continue
        t = parse_theme(p)
        if not t:
            skipped += 1
            continue
        t["name"] = p.name
        t["f"] = features(t)
        themes.append(t)

    keys = list(themes[0]["f"].keys())
    stats = {}
    for k in keys:
        vals = [t["f"][k] for t in themes]
        stats[k] = (statistics.mean(vals), statistics.pstdev(vals) or 1)

    out = []
    for t in themes:
        # z-score, then squash with tanh: a theme at 3 sigma is not
        # "three times as warm" to a person, so extremes must not win.
        z = [round(1.5 * math.tanh((t["f"][k] - stats[k][0]) / stats[k][1] / 1.5), 3)
             for k in keys]
        out.append({
            "n": t["name"],
            "bg": t["background"],
            "fg": t["foreground"],
            "cur": t.get("cursor-color") or t["foreground"],
            "curt": t.get("cursor-text") or t["background"],
            "selb": t.get("selection-background") or t["palette"][8],
            "self": t.get("selection-foreground") or t["foreground"],
            "p": t["palette"],
            "x": z,
            "isDark": oklab(t["background"])[0] < 0.6,
        })

    data = {"keys": keys, "themes": out, "source": ghostty_version()}
    src = ROOT / "src"
    html = (src / "index.html").read_text()
    html = html.replace("/*__STYLE__*/", (src / "style.css").read_text())
    script = (src / "command.js").read_text() + "\n" + (src / "app.js").read_text()
    html = html.replace("/*__SCRIPT__*/", script)
    html = html.replace("/*__DATA__*/null",
                        json.dumps(data, separators=(",", ":")))
    dist = ROOT / args.out
    dist.mkdir(exist_ok=True)
    (dist / "index.html").write_text(html)
    print(f"{len(out)} themes from {tdir} ({skipped} skipped)")
    print(f"wrote {dist / 'index.html'}")


if __name__ == "__main__":
    main()
