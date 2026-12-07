#!/bin/sh
# Make media/demo.gif: a short recording of one exam.
# Each frame is a headless Chrome screenshot of dist/index.html with a
# fixed random seed and a simulated user, so all frames show the same
# exam. Needs Google Chrome and ffmpeg. Run python3 build.py first.
set -eu
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
SEED="${SEED:-7}"
W=1280 H=800
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# frame NAME "JS to run after the app loads"
frame() {
  python3 - "$TMP/$1.html" "$SEED" "$2" <<'PY'
import sys
out, seed, js = sys.argv[1], int(sys.argv[2]), sys.argv[3]
html = open("dist/index.html").read()
# A seeded PRNG (mulberry32), installed before the app script runs.
prng = """<script>(() => { let a = %d >>> 0; Math.random = () => {
  a = (a + 0x6D2B79F5) >>> 0; let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();</script>""" % seed
helper = """<script>
// The simulated user: likes dark, slightly cool, softly tinted themes.
const IDEAL_ = { dark: 0.7, warm: -0.3, tint: 0.4, vivid: -0.2 };
const tu_ = (i) => -THEMES[i].x.reduce((s, v, k) => s + (v - (IDEAL_[KEYS[k]] || 0)) ** 2, 0);
function pickN_(n) {
  for (let r = 0; r < n && S.pair; r++) {
    const [a, b] = S.pair;
    S.history.push(snapshot()); S.pairs.add(pairKey(a, b)); S.seen[a]++; S.seen[b]++;
    tu_(a) > tu_(b) ? learn(a, b) : learn(b, a);
    advance();
  }
}
function mark_() { const [a, b] = S.pair; $(tu_(a) > tu_(b) ? "left" : "right").classList.add("picked"); }
function scroll_(px) { document.body.style.transform = `translateY(-${px}px)`; }
setMode("dark");
document.querySelectorAll("*").forEach((e) => (e.style.transition = "none"));
%s
</script>""" % js
html = html.replace("<head>", "<head>" + prng, 1).replace("</body>", helper + "</body>", 1)
open(out, "w").write(html)
PY
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --user-data-dir="$TMP/profile" \
    --window-size=$W,$H --screenshot="$TMP/$1.png" "file://$TMP/$1.html" 2>/dev/null
}

# name, JS, seconds to show
LIST="$TMP/list.txt"; : > "$LIST"
add() { frame "$1" "$2"; printf "file '%s'\nduration %s\n" "$TMP/$1.png" "$3" >> "$LIST"; }

add f00 "" 2.2
i=0
for r in 0 1 2 3 4; do
  add "r${r}a" "start(); pickN_($r);" 0.9
  add "r${r}b" "start(); pickN_($r); mark_();" 0.35
done
for r in 17 18 19; do
  add "r${r}a" "start(); pickN_($r);" 0.6
  add "r${r}b" "start(); pickN_($r); mark_();" 0.3
done
add res1 "start(); pickN_(20);" 2.8
add res2 "start(); pickN_(20); scroll_(380);" 3.2
add res3 "start(); pickN_(20); document.querySelector('#pair details').open = true;" 3.5
# The concat demuxer ignores the last duration unless the file repeats.
printf "file '%s'\n" "$TMP/res3.png" >> "$LIST"

ffmpeg -loglevel error -y -f concat -safe 0 -i "$LIST" \
  -vf "fps=10,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff:max_colors=256[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" \
  -loop 0 media/demo.gif
ls -lh media/demo.gif
