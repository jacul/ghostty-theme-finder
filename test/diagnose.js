// Diagnose: when does the dark/light filter lock in, and how stable are results?
const fs = require("fs"), vm = require("vm"), path = require("path");
const html = fs.readFileSync(path.join(__dirname, "../dist/index.html"), "utf8");
const data = html.match(/const DATA = (.*?);<\/script>/)[1];
const app = ["command.js", "app.js"].map((f) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8")).join("\n");
const el = () => ({ style: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false }, set innerHTML(v) {}, set textContent(v) {}, set onclick(f) {}, setAttribute() {} });
const els = {};
const ctx = { document: { documentElement: { dataset: {} }, getElementById: (id) => (els[id] ||= el()), querySelectorAll: () => [], addEventListener() {} }, window: { scrollTo() {} }, setTimeout, console, Math, PARAMS: process.env.PARAMS ? JSON.parse(process.env.PARAMS) : {} };
vm.createContext(ctx);
vm.runInContext(`const DATA = ${data};\n${app}\nthis.api = { start, learn, advance, pairKey, topThemes, get S() { return S; }, THEMES, KEYS };`, ctx);
const { api } = ctx;
// Light themes sit near x_dark = -1.3 and dark themes near +0.5, so a
// "likes light" user needs an ideal well below 0 to prefer light.
const users = {
  "likes dark, warm": { dark: 0.8, warm: 0.6 },
  "likes light": { dark: -1.2 },
  "likes light, cool, vivid": { dark: -1.2, warm: -0.6, vivid: 0.6 },
  "no light/dark preference": { dark: -0.4, vivid: 0.6 },
};
for (const [name, taste] of Object.entries(users)) {
  const ideal = api.KEYS.map((k) => taste[k] || 0);
  const trueU = (i) => -api.THEMES[i].x.reduce((s, v, k) => s + (v - ideal[k]) ** 2, 0);
  let both = 0, lightShown = 0, wrongSide = 0, tops = [], top1 = [], rank1 = [];
  const order = api.THEMES.map((_, i) => i).sort((a, b) => trueU(b) - trueU(a));
  const rankOf = new Map(order.map((i, r) => [i, r]));
  const R = +(process.env.RUNS || 40);
  for (let r = 0; r < R; r++) {
    api.start(); const S = api.S;
    while (S.pair) {
      const [a, b] = S.pair; S.pairs.add(api.pairKey(a, b)); S.seen[a]++; S.seen[b]++;
      const pa = 1 / (1 + Math.exp(-(trueU(a) - trueU(b)) * 1.5));
      Math.random() < pa ? api.learn(a, b) : api.learn(b, a);
      if (S.round >= 5) { both += 1; if (api.THEMES[a].isDark !== api.THEMES[b].isDark || !api.THEMES[a].isDark) lightShown += 1; }
      api.advance();
    }
    const top = api.topThemes(() => true, 5); tops.push(new Set(top)); top1.push(top[0]); rank1.push(rankOf.get(top[0]));
    const bestTrue = api.THEMES.map((_, i) => i).sort((a, b) => trueU(b) - trueU(a))[0];
    if (api.THEMES[top[0]].isDark !== api.THEMES[bestTrue].isDark) wrongSide++;
  }
  let ov = 0, n = 0, fd = 0;
  const fdist = (a, b) => Math.sqrt(api.THEMES[a].x.reduce((s, v, k) => s + (v - api.THEMES[b].x[k]) ** 2, 0));
  for (let i = 0; i < R; i++) for (let j = i + 1; j < R; j++) { ov += [...tops[i]].filter((x) => tops[j].has(x)).length; fd += fdist(top1[i], top1[j]); n++; }
  rank1.sort((a, b) => a - b);
  console.log(`${name.padEnd(26)} rounds 6+ with a light theme: ${Math.round(100 * lightShown / both)}% | wrong side ${wrongSide}/${R} | #1 true rank median ${rank1[R >> 1]} | #1 distance between runs ${(fd / n).toFixed(2)} | same top-5 ${(ov / n).toFixed(2)}`);
}
// For scale: the mean feature distance between two random themes.
let rd = 0; for (let n = 0; n < 2000; n++) { const a = Math.floor(Math.random() * api.THEMES.length), b = Math.floor(Math.random() * api.THEMES.length); rd += Math.sqrt(api.THEMES[a].x.reduce((s, v, k) => s + (v - api.THEMES[b].x[k]) ** 2, 0)); }
console.log(`(two random themes are ${(rd / 2000).toFixed(2)} apart)`);
