// Simulate users with a known taste and check that the exam finds it.
// Usage: node test/simulate.js   (run python3 build.py first)
const fs = require("fs"), vm = require("vm"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "../dist/index.html"), "utf8");
const data = html.match(/const DATA = (.*?);<\/script>/)[1];
const app = ["command.js", "app.js"].map((f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8")).join("\n");

function el() {
  return { style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
           set innerHTML(v) {}, set textContent(v) {}, set onclick(f) {} };
}
const els = {};
const ctx = { document: { documentElement: { dataset: {} }, getElementById: (id) => (els[id] ||= el()), querySelectorAll: () => [], addEventListener() {} },
              window: { scrollTo() {} }, setTimeout, console, Math };
ctx.PARAMS = process.env.PARAMS ? JSON.parse(process.env.PARAMS) : {};
const TRIALS = +(process.env.TRIALS || 30);
vm.createContext(ctx);
vm.runInContext(`const DATA = ${data};\n${app}\nthis.api = { start, learn, advance, snapshot, pairKey, utility, topThemes, get S() { return S; }, THEMES, KEYS };`, ctx);
const { api } = ctx;

// Each user has an ideal point in feature space (unset axes: 0, the
// average). True utility falls off with distance from the ideal point.
const users = {
  "dark+warm+muted": { dark: 1, warm: 1, vivid: -0.7 },
  "light+high contrast": { dark: -1.2, contrast: 0.8 },
  "dark+cool+vivid": { dark: 0.8, warm: -0.8, vivid: 0.8 },
  "dark+soft contrast+tinted": { dark: 0.8, contrast: -0.8, tint: 0.7 },
  "average (Catppuccin-ish)": { dark: 0.4 },
};
for (const [name, taste] of Object.entries(users)) {
  const ideal = api.KEYS.map((k) => taste[k] || 0);
  const trueU = (i) => -api.THEMES[i].x.reduce((s, v, k) => s + (v - ideal[k]) ** 2, 0);
  const order = api.THEMES.map((_, i) => i).sort((a, b) => trueU(b) - trueU(a));
  const rankOf = new Map(order.map((i, r) => [i, r]));
  let ranks = []; globalThis.ALL ||= [];
  const naive = order.slice(0, 5).map((i) => api.THEMES[i].n).join(", ");
  for (let trial = 0; trial < TRIALS; trial++) {
    api.start();
    const S = api.S;
    while (S.pair) {
      const [a, b] = S.pair;
      S.pairs.add(api.pairKey(a, b)); S.seen[a]++; S.seen[b]++;
      const pa = 1 / (1 + Math.exp(-(trueU(a) - trueU(b)) * 1.5)); // noisy human
      Math.random() < pa ? api.learn(a, b) : api.learn(b, a);
      api.advance();
    }
    const top = api.topThemes(() => true, 5);
    ranks.push(...top.map((i) => rankOf.get(i)));
  }
  ranks.sort((a, b) => a - b); ALL.push(...ranks);
  const med = ranks[ranks.length >> 1], p90 = ranks[Math.floor(ranks.length * 0.9)];
  console.log(`${name.padEnd(28)} top-5 true rank: median ${med}, p90 ${p90} (of ${api.THEMES.length})`);
  console.log(`  e.g. last run: ${api.topThemes(() => true, 5).map((i) => api.THEMES[i].n).join(", ")}`);
}
ALL.sort((a, b) => a - b);
console.log(`ALL: median ${ALL[ALL.length >> 1]}, mean ${Math.round(ALL.reduce((s, v) => s + v, 0) / ALL.length)}`);
