// Theme Eye Exam
//
// Each theme has a feature vector x: squashed z-scores of darkness,
// contrast, vividness, warmth, background tint and accent pop (see
// build.py). The model section below explains how the exam learns.

"use strict";

const KEYS = DATA.keys;
const THEMES = DATA.themes;
const D = KEYS.length;
const N = THEMES.length;
const START_ROUNDS = 20;

const LABELS = {
  dark: ["Light", "Dark"],
  contrast: ["Soft contrast", "High contrast"],
  vivid: ["Muted colors", "Vivid colors"],
  warm: ["Cool", "Warm"],
  tint: ["Neutral background", "Tinted background"],
  pop: ["Subtle accents", "Bright accents"],
};

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const sig = (z) => 1 / (1 + Math.exp(-z));
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pairKey = (a, b) => (a < b ? a + ":" + b : b + ":" + a);

function hexRgb(h) {
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
}

// Visual distance of two themes (background, foreground, accents).
// Used to skip near-duplicates such as "Foo" and "Foo (Patched)".
const RGB = THEMES.map((t) => [t.bg, t.fg, ...t.p.slice(1, 7)].flatMap(hexRgb));
// a, b: theme indexes.
function looksSame(a, b) {
  const ra = RGB[a], rb = RGB[b];
  let s = 0;
  for (let j = 0; j < ra.length; j++) s += Math.abs(ra[j] - rb[j]);
  return s / 8 < 18;
}

// ---------- model ----------
// Bayesian ideal-point model with a particle filter.
//
// A "taste" is an ideal point: for each axis k, a preferred value μ_k
// and a strength a_k > 0. The utility of theme t is
//   u(t) = −Σ_k a_k (x_k(t) − μ_k)²
// We do not keep one guess. We keep M possible tastes (particles) with
// weights. A pick of A over B multiplies each particle's weight by
//   P(A over B) = ε/2 + (1 − ε) σ(u(A) − u(B))
// ε is a lapse rate: some clicks are mistakes, so one click can never
// rule out a taste. "No preference" multiplies by a factor that is high
// when u(A) ≈ u(B). Nothing is filtered: a light theme stays in the exam
// while some likely taste still prefers light.
//
// Next pair: candidates are the current leaders plus Thompson samples
// (the best theme under randomly drawn particles). From those, we show
// the pair with the highest BALD score: the pair that the likely tastes
// disagree about most, so the answer teaches us the most.

// Tuned with test/simulate.js. The test can override them.
const TUNE = Object.assign({
  M: 2000,          // number of particles
  SUB: 200,         // particles used to score pairs
  LAPSE: 0.06,      // chance that a click is a mistake
  MU_SD: 0.8,       // prior spread of the preferred values
  A_LOG: Math.log(0.35), A_SD: 0.7, // prior of the strengths (log-normal)
  JITTER: 0.08,     // noise after resampling
  LEADERS: 20,      // candidates from the top of the ranking
  THOMPSON: 20,     // candidates from random particles
  MAX_SEEN: 5,      // show one theme at most this many times
}, globalThis.PARAMS || {});
const M = TUNE.M;

// Theme features as one flat array, for speed.
const X = new Float32Array(N * D);
THEMES.forEach((t, i) => t.x.forEach((v, k) => (X[i * D + k] = v)));

function gauss() {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}

// Utility of theme i under particle p.
function uPI(p, i, mu = S.mu, a = S.a) {
  let s = 0;
  for (let k = 0; k < D; k++) {
    const d = X[i * D + k] - mu[p * D + k];
    s -= a[p * D + k] * d * d;
  }
  return s;
}

// ---------- state ----------
let S;

function freshState() {
  const mu = new Float32Array(M * D), a = new Float32Array(M * D);
  for (let j = 0; j < M * D; j++) {
    mu[j] = TUNE.MU_SD * gauss();
    a[j] = Math.exp(TUNE.A_LOG + TUNE.A_SD * gauss());
  }
  const st = {
    mu, a,
    logw: new Float64Array(M),
    mean: new Float32Array(N), // posterior mean utility of each theme
    seen: new Uint8Array(N),
    pairs: new Set(),
    round: 0,
    target: START_ROUNDS,
    pair: null,
    history: [],
  };
  return st;
}

function snapshot() {
  return {
    mu: S.mu.slice(), a: S.a.slice(), logw: S.logw.slice(), mean: S.mean.slice(),
    seen: S.seen.slice(), pairs: new Set(S.pairs), round: S.round, pair: S.pair,
  };
}

function weights() {
  let mx = -Infinity;
  for (let p = 0; p < M; p++) mx = Math.max(mx, S.logw[p]);
  const w = new Float64Array(M);
  let sum = 0;
  for (let p = 0; p < M; p++) sum += w[p] = Math.exp(S.logw[p] - mx);
  for (let p = 0; p < M; p++) w[p] /= sum;
  return w;
}

// Mean utility over all particles. u is quadratic in x, so the mean is
//   Σ_k (−ā_k) x_k² + (2·mean(a_k μ_k)) x_k + const
// which needs only 2·D numbers, not M × N utilities.
function updateMean() {
  const w = weights();
  const A = new Float64Array(D), B = new Float64Array(D);
  for (let p = 0; p < M; p++) {
    for (let k = 0; k < D; k++) {
      const a = S.a[p * D + k];
      A[k] -= w[p] * a;
      B[k] += w[p] * 2 * a * S.mu[p * D + k];
    }
  }
  for (let i = 0; i < N; i++) {
    let u = 0;
    for (let k = 0; k < D; k++) { const x = X[i * D + k]; u += A[k] * x * x + B[k] * x; }
    S.mean[i] = u;
  }
}

function utility(i) {
  return S.mean[i];
}

// Posterior mean and spread of the preferred value on axis k.
function ideal(k) {
  const w = weights();
  let m = 0, m2 = 0;
  for (let p = 0; p < M; p++) { const v = S.mu[p * D + k]; m += w[p] * v; m2 += w[p] * v * v; }
  return { mean: m, sd: Math.sqrt(Math.max(0, m2 - m * m)) };
}

// Systematic resampling with a little jitter, when too few particles
// carry the weight.
function maybeResample() {
  const w = weights();
  let ess = 0;
  for (let p = 0; p < M; p++) ess += w[p] * w[p];
  ess = 1 / ess;
  if (ess > M / 3) return;
  const mu = new Float32Array(M * D), a = new Float32Array(M * D);
  let c = w[0], j = 0;
  const step = 1 / M, start = Math.random() * step;
  for (let p = 0; p < M; p++) {
    const target = start + p * step;
    while (target > c && j < M - 1) c += w[++j];
    for (let k = 0; k < D; k++) {
      mu[p * D + k] = S.mu[j * D + k] + TUNE.JITTER * gauss();
      a[p * D + k] = S.a[j * D + k] * Math.exp(TUNE.JITTER * gauss());
    }
  }
  S.mu = mu; S.a = a; S.logw = new Float64Array(M);
}

// ---------- learning ----------
const pPick = (du) => TUNE.LAPSE / 2 + (1 - TUNE.LAPSE) * sig(du);

function learn(win, lose) {
  for (let p = 0; p < M; p++) S.logw[p] += Math.log(pPick(uPI(p, win) - uPI(p, lose)));
  maybeResample();
  updateMean();
}

function tie(a, b) {
  for (let p = 0; p < M; p++) {
    const du = uPI(p, a) - uPI(p, b);
    S.logw[p] += Math.log(0.3 + 0.7 * Math.exp(-du * du / 2));
  }
  maybeResample();
  updateMean();
}

// ---------- pair selection ----------
function okPair(a, b) {
  return a !== b && !S.pairs.has(pairKey(a, b)) && !looksSame(a, b);
}

// Draw particle indices in proportion to their weights.
function drawParticles(n) {
  const w = weights(), cum = new Float64Array(M), out = new Int32Array(n);
  let c = 0;
  for (let p = 0; p < M; p++) cum[p] = c += w[p];
  for (let s = 0; s < n; s++) {
    const r = Math.random() * c;
    let lo = 0, hi = M - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < r) lo = mid + 1; else hi = mid; }
    out[s] = lo;
  }
  return out;
}

const H = (p) => (p <= 0 || p >= 1 ? 0 : -p * Math.log(p) - (1 - p) * Math.log(1 - p));

function nextPair() {
  const avail = (i) => S.seen[i] < TUNE.MAX_SEEN;
  const cand = new Set();
  // Leaders by posterior mean.
  const byMean = THEMES.map((t, i) => i).filter(avail).sort((i, j) => S.mean[j] - S.mean[i]);
  // Take them from both sides, so the best light themes stay candidates
  // even when most of the leaders are dark (and the other way round).
  // In the first rounds, sample from a wider top, so each exam starts
  // with different themes.
  const half = TUNE.LEADERS >> 1, wide = S.round < 2 ? 3 : 1;
  for (const dark of [true, false]) {
    const side = byMean.filter((i) => THEMES[i].isDark === dark).slice(0, half * wide);
    while (side.length > half) side.splice(Math.floor(Math.random() * side.length), 1);
    side.forEach((i) => cand.add(i));
  }
  // Thompson samples: the best theme for a random likely taste. Not in
  // the first rounds: random tastes from the prior pick odd edge themes,
  // and the leaders (the most typical themes) make a better first look.
  for (const p of drawParticles(S.round < 2 ? 0 : TUNE.THOMPSON)) {
    let best = -1, bu = -Infinity;
    for (let i = 0; i < N; i++) {
      if (!avail(i)) continue;
      const u = uPI(p, i);
      if (u > bu) { bu = u; best = i; }
    }
    if (best >= 0) cand.add(best);
  }
  const C = [...cand];
  // Utilities of the candidates under a weighted sample of particles.
  const sub = drawParticles(TUNE.SUB);
  const U = C.map((i) => Float32Array.from(sub, (p) => uPI(p, i)));
  let best = null, bestScore = -Infinity;
  for (let x = 0; x < C.length; x++) {
    for (let y = x + 1; y < C.length; y++) {
      if (!okPair(C[x], C[y])) continue;
      let pm = 0, hm = 0;
      for (let s = 0; s < sub.length; s++) {
        const p = pPick(U[x][s] - U[y][s]);
        pm += p; hm += H(p);
      }
      pm /= sub.length; hm /= sub.length;
      const score = H(pm) - hm + 1e-6 * Math.random();
      if (score > bestScore) { bestScore = score; best = [C[x], C[y]]; }
    }
  }
  if (!best) {
    // Fallback: two themes that were not compared yet.
    for (const a of byMean) for (const b of byMean) if (!best && okPair(a, b)) best = [a, b];
  }
  return Math.random() < 0.5 ? best : [best[1], best[0]];
}

// ---------- terminal preview ----------
function termHTML(t) {
  const P = t.p;
  const c = (i, s, cls = "") => `<span class="${cls}" style="color:${P[i]}">${s}</span>`;
  const fg = (s, cls = "") => `<span class="${cls}">${s}</span>`;
  const badge = (i, s) => `<span class="b" style="background:${P[i]};color:${t.bg}"> ${s} </span>`;
  const prompt = (cmd) => `${c(4, "~/code/aurora", "b")} ${c(5, "main")} ${c(2, "✓")}\n${c(2, "❯", "b")} ${cmd}\n`;
  const sel = `<span style="background:${t.selb};color:${t.self}">notes.txt</span>`;
  const cursor = `<span style="background:${t.cur};color:${t.curt}"> </span>`;

  const body =
    prompt("ls -F") +
    `${fg("README.md")}  ${c(2, "build.sh*", "b")}  ${c(4, "dist/", "b")}  ${c(4, "src/", "b")}  ${sel}\n\n` +
    prompt("git diff --stat") +
    ` src/app.ts   | 12 ${c(2, "++++++")}${c(1, "------")}\n` +
    ` src/theme.ts |  4 ${c(2, "++++")}\n\n` +
    prompt("cat greet.ts") +
    `${c(8, "// Say hello to someone", "it")}\n` +
    `${c(5, "export function")} ${c(4, "greet")}(name: ${c(3, "string")}) {\n` +
    `  ${c(5, "const")} msg = ${c(2, "`Hello, ")}${c(6, "${name}")}${c(2, "!`")};\n` +
    `  ${c(5, "return")} msg.length &gt; ${c(1, "42")} ? msg : ${c(1, "null")};\n` +
    `}\n\n` +
    prompt("npm test") +
    `${badge(2, "PASS")} greet.test.ts ${c(8, "(12 ms)")}\n` +
    `${badge(3, "WARN")} ${c(3, "2 packages are deprecated")}\n` +
    `${badge(1, "FAIL")} ${c(1, "theme.test.ts", "b")} ${c(9, "expected #fff")}\n\n` +
    `${c(2, "❯", "b")} ${cursor}`;

  const swatches = P.map((h) => `<span style="background:${h}"></span>`).join("");
  return (
    `<div class="chrome"><i style="background:${P[1]}"></i><i style="background:${P[3]}"></i><i style="background:${P[2]}"></i></div>` +
    `<pre>${body}</pre>` +
    `<div class="swatches" style="grid-template-columns:repeat(16,1fr)">${swatches}</div>`
  );
}

function paint(el, t) {
  el.style.background = t.bg;
  el.style.color = t.fg;
  el.innerHTML = termHTML(t);
}

// ---------- screens ----------
function show(id) {
  for (const s of document.querySelectorAll(".screen")) s.classList.toggle("hidden", s.id !== id);
}

function renderExam() {
  const [a, b] = S.pair;
  paint($("termL"), THEMES[a]);
  paint($("termR"), THEMES[b]);
  $("status").textContent = `Round ${S.round + 1} / ${S.target}`;
  $("progbar").style.width = `${(100 * S.round) / S.target}%`;
  $("undo").disabled = S.history.length === 0;
  $("finish").disabled = S.round < 6;
}

function advance() {
  S.round++;
  if (S.round >= S.target) return showResults();
  S.pair = nextPair();
  renderExam();
}

let busy = false;
function choose(side) {
  if (busy || !S.pair) return;
  const [a, b] = S.pair;
  S.history.push(snapshot());
  S.pairs.add(pairKey(a, b));
  S.seen[a]++;
  S.seen[b]++;
  if (side === "left") learn(a, b);
  else if (side === "right") learn(b, a);
  else tie(a, b);
  // A short flash on the picked card.
  if (side !== "skip") {
    const el = $(side);
    el.classList.add("picked");
    busy = true;
    setTimeout(() => { el.classList.remove("picked"); busy = false; advance(); }, 160);
  } else {
    advance();
  }
}

function undo() {
  const prev = S.history.pop();
  if (!prev) return;
  Object.assign(S, prev);
  show("exam");
  renderExam();
}

function topThemes(filter, count) {
  const idx = THEMES.map((t, i) => i).filter((i) => filter(THEMES[i]));
  idx.sort((i, j) => utility(j) - utility(i));
  const out = [];
  for (const i of idx) {
    if (out.some((j) => looksSame(i, j))) continue;
    out.push(i);
    if (out.length === count) break;
  }
  return out;
}

// value: the value for "theme =". Shows the config line, plus a folded
// terminal command that applies it. The Copy button copies exactly the
// text on screen, so the user can read what they paste.
function codeLine(value) {
  const line = `theme = ${value}`;
  const cmd = applyCommand(value);
  return `<div class="code"><code>${esc(line)}</code><button class="copy" data-copy="${esc(line)}">Copy</button></div>
    <details class="cmd">
      <summary>Or apply it with a terminal command</summary>
      <p>Paste into a terminal. It checks the theme, writes it to
        <code>auto/theme.ghostty</code> next to your config, and adds an include line
        only if your config has none. Nothing else in your config changes.</p>
      <div class="code"><pre>${esc(cmd)}</pre><button class="copy" data-copy="${esc(cmd)}">Copy</button></div>
    </details>`;
}

function showResults() {
  S.pair = null;
  $("status").textContent = `${S.round} rounds`;
  const top = topThemes(() => true, 6);

  // Taste profile chips.
  // A chip for each axis where the preferred value is clear: far from
  // average, and far compared to how unsure we still are.
  const mu = KEYS.map((k, i) => ideal(i));
  const order = KEYS.map((k, i) => i).sort((i, j) => Math.abs(mu[j].mean) - Math.abs(mu[i].mean));
  const chips = order
    .filter((i) => Math.abs(mu[i].mean) > 0.3 && Math.abs(mu[i].mean) > 0.8 * mu[i].sd)
    .map((i) => {
      const m = Math.abs(mu[i].mean);
      const lab = LABELS[KEYS[i]][mu[i].mean > 0 ? 1 : 0];
      const strength = m > 1 ? 3 : m > 0.6 ? 2 : 1;
      return `<span class="chip"><b>${lab}</b> ${"●".repeat(strength)}${"○".repeat(3 - strength)}</span>`;
    });
  $("profile").innerHTML = chips.length
    ? `<span class="chip">You like:</span>${chips.join("")}`
    : `<span class="chip">No strong pattern yet. Refine for a better match.</span>`;

  // Best dark and best light theme, for automatic switching.
  const dk = topThemes((t) => t.isDark, 1)[0];
  const lt = topThemes((t) => !t.isDark, 1)[0];
  $("pair").innerHTML =
    `<p>Use your top theme:</p>` +
    codeLine(THEMES[top[0]].n) +
    `<p style="margin-top:12px">Or follow the macOS light and dark mode, with the best match on each side:</p>` +
    codeLine(`light:${THEMES[lt].n},dark:${THEMES[dk].n}`);

  $("top").innerHTML = top
    .map((i, r) => {
      const t = THEMES[i];
      return `<li>
        <div class="rank"><strong>${r + 1}. ${esc(t.n)}</strong><span>${t.isDark ? "dark" : "light"}</span></div>
        <div class="term" style="background:${t.bg};color:${t.fg}">${termHTML(t)}</div>
        ${codeLine(t.n)}
      </li>`;
    })
    .join("");

  show("results");
  window.scrollTo({ top: 0 });
}

async function copy(btn) {
  const text = btn.dataset.copy;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  btn.textContent = "Copied";
  setTimeout(() => (btn.textContent = "Copy"), 1200);
}

function start() {
  S = freshState();
  updateMean();
  S.pair = nextPair();
  show("exam");
  renderExam();
}

// ---------- wiring ----------
$("count").textContent = N;
$("source").textContent = `${N} themes from ${DATA.source || "Ghostty"}.`;
$("start").onclick = start;
$("left").onclick = () => choose("left");
$("right").onclick = () => choose("right");
$("skip").onclick = () => choose("skip");
$("undo").onclick = undo;
$("finish").onclick = showResults;
$("restart").onclick = start;
$("more").onclick = () => {
  S.target = S.round + 10;
  S.pair = nextPair();
  show("exam");
  renderExam();
};
// Page appearance. "auto" follows the system. The choice stays in
// localStorage; a script in <head> applies it before the first paint.
function setMode(mode) {
  const root = document.documentElement;
  if (mode === "auto") delete root.dataset.mode;
  else root.dataset.mode = mode;
  for (const b of document.querySelectorAll(".mode button")) {
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
  }
  try { localStorage.setItem("tee-mode", mode); } catch {}
}
for (const b of document.querySelectorAll(".mode button")) {
  b.onclick = () => { setMode(b.dataset.mode); b.blur(); };
}
setMode(document.documentElement.dataset.mode || "auto");

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".copy");
  if (btn) copy(btn);
});
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const inExam = !$("exam").classList.contains("hidden");
  if (!$("intro").classList.contains("hidden") && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    return start();
  }
  if (!inExam) {
    if (e.key === "z" || e.key === "Z") undo();
    return;
  }
  if (e.key === "ArrowLeft") choose("left");
  else if (e.key === "ArrowRight") choose("right");
  else if (e.key === " ") { e.preventDefault(); choose("skip"); }
  else if (e.key === "z" || e.key === "Z") undo();
});
