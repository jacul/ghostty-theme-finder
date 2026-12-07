# Theme Eye Exam

Find your Ghostty theme the way an eye doctor finds your glasses:
"Which one looks better, this one or this one?"

Ghostty ships more than 800 themes. Theme Eye Exam shows two terminal
previews side by side. You pick the one you like, about 20 times. The
exam learns your taste and shows the themes that fit it best. It also
gives the config line to copy, which can include a light and dark pair.

Theme names stay hidden during the exam, so they cannot change your choice.

**Try it:** https://jacul.github.io/ghostty-theme-finder/

![Theme Eye Exam: pick between two terminal previews, then get your themes](media/demo.gif)

A fun side project. Not affiliated with Ghostty.

## Usage

```sh
python3 build.py          # reads the themes from your Ghostty install
open dist/index.html
```

If the build cannot find your themes, give the folder:

```sh
python3 build.py --themes /path/to/ghostty/themes
```

Keys: `←` / `→` pick, `Space` no preference, `Z` undo.

To update the hosted page (GitHub Pages serves `docs/`):

```sh
python3 build.py --out docs && cp THEMES-LICENSE docs/
```

## How it works

1. `build.py` reads each theme file. For each theme it calculates six
   color features: darkness, contrast, vividness, warmth, background
   tint, and accent pop. Most of them use the OKLab color space.
2. The features become z-scores. A `tanh` squashes them, so extreme
   novelty themes do not win too easily.
3. The page models your taste as an **ideal point**: a preferred value
   and a strength on each axis, so `u(t) = −Σ a_k (x_k − μ_k)²`.
4. It does not keep one guess. It keeps 2,000 possible tastes
   (particles) with weights, as a Bayesian particle filter:
   - A pick of A over B multiplies each weight by
     `P(A over B) = ε/2 + (1 − ε)·σ(u(A) − u(B))`. The lapse rate `ε` is 6%,
     so one mistaken click can never rule out a taste.
   - "No preference" is evidence that `u(A) ≈ u(B)`.
   - Resampling with a little jitter keeps the particles useful.
   - Nothing is filtered. A light theme stays in the exam while some
     likely taste still prefers light.
5. Next pair: the candidates are the 10 best dark and the 10 best light
   themes by posterior mean, plus Thompson samples (the best theme for a
   randomly drawn likely taste). From these, the exam shows the pair with
   the highest BALD score: the pair the likely tastes disagree about
   most. The first two rounds use only typical themes from both sides.
6. The results rank themes by posterior mean utility.
7. The results skip near-duplicate themes, such as "Foo" and
   "Foo (Patched)".

## Apply command

Each result has a folded "apply with a terminal command" panel. The
command does these steps:

1. It runs in a `( subshell )`, so it cannot close your terminal.
2. It checks that each theme exists. Ghostty itself does not report a
   missing theme, and `+validate-config` does not either.
3. It finds your config: `config.ghostty` or `config`, in
   `$XDG_CONFIG_HOME/ghostty` or in `~/Library/Application Support/com.mitchellh.ghostty`.
4. It writes the theme to `auto/theme.ghostty` next to the config.
5. It adds `config-file = ?auto/theme.ghostty` only if no such line exists.

Ghostty loads included files after the main file, so this theme
replaces any `theme =` line in the main config. Theme names go in
single quotes, and each `'` is escaped. The Copy button copies
exactly the text on screen.

## Testing

`test/simulate.js` runs simulated users with a known ideal point and
noisy answers. It reports the true rank of the top 5 results:

```sh
python3 build.py && node test/simulate.js
```

Current result: the median true rank is about 8 of 819 (top 1%).

`test/diagnose.js` checks stability: whether light themes still appear
for a user who likes dark, how often the result is on the wrong side
(light or dark), and how close the #1 results of separate runs are.

`test/command-test.sh` runs the apply command in a temporary HOME, with
zsh, bash and sh, and with different config layouts. It never touches
your real config:

```sh
sh test/command-test.sh                      # default test themes
sh test/command-test.sh "light:Nord Light,dark:Nord"
```
To try other parameters, use `PARAMS='{"LR":0.3}' node test/simulate.js`.

## Demo GIF

`tools/make-demo.sh` makes `media/demo.gif` again. It takes headless Chrome
screenshots of one exam, with a fixed random seed and a simulated user,
and joins them with ffmpeg:

```sh
python3 build.py && sh tools/make-demo.sh
```

## Credits and license

The code is under the MIT license (see `LICENSE`).

The themes come from a Ghostty install. Most of them come from
[iTerm2-Color-Schemes](https://github.com/mbadolato/iTerm2-Color-Schemes),
under the MIT license (see `THEMES-LICENSE`). The built page in `docs/`
contains this theme data. This project is not affiliated with Ghostty.
