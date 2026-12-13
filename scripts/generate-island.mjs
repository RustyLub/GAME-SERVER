// Draws the decorative island map (public/island.svg). It is an illustration, not the server's real map.
import fs from "node:fs";

const W = 800, H = 800, STEP = 8, SEED = 26227;
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7 + SEED) * 43758.5453; return s - Math.floor(s); };
const smooth = (t) => t * t * (3 - 2 * t);
const noise = (x, y) => {
  const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
};
const fbm = (x, y) => [1, 2, 4, 8].reduce((sum, f, i) => sum + noise(x * f, y * f) / 2 ** (i + 1), 0) / 0.9375;
const height = (x, y) => {
  if (x <= 0 || y <= 0 || x >= W || y >= H) return 0;
  const d = Math.hypot(x / W - 0.5, y / H - 0.5) * 2;
  return fbm(x / 120, y / 120) * 1.05 + 0.45 - d * d * 0.95 - d * 0.2;
};

// Marching squares: collect edge-to-edge segments for one level and chain them into closed rings.
function contour(level) {
  const points = new Map(), links = new Map();
  const edge = (ax, ay, bx, by) => {
    const key = ax + "," + ay + "," + bx + "," + by;
    if (!points.has(key)) {
      const a = height(ax, ay), b = height(bx, by), t = (level - a) / (b - a);
      points.set(key, [ax + (bx - ax) * t, ay + (by - ay) * t]);
    }
    return key;
  };
  const link = (a, b) => { for (const [p, q] of [[a, b], [b, a]]) links.set(p, [...(links.get(p) || []), q]); };
  for (let y = 0; y < H; y += STEP) for (let x = 0; x < W; x += STEP) {
    const x2 = x + STEP, y2 = y + STEP;
    const inside = [height(x, y), height(x2, y), height(x2, y2), height(x, y2)].map((v) => v > level);
    const edges = [[x, y, x2, y], [x2, y, x2, y2], [x, y2, x2, y2], [x, y, x, y2]];
    const hit = [0, 1, 2, 3].filter((i) => inside[i] !== inside[(i + 1) % 4]).map((i) => edge(...edges[i]));
    for (let i = 0; i + 1 < hit.length; i += 2) link(hit[i], hit[i + 1]);
  }
  const seen = new Set();
  let d = "";
  for (const start of links.keys()) {
    if (seen.has(start)) continue;
    const ring = [];
    for (let key = start; key; key = links.get(key).find((next) => !seen.has(next))) { seen.add(key); ring.push(points.get(key)); }
    if (ring.length > 3) d += "M" + ring.map((p) => p.map((v) => v.toFixed(1)).join(" ")).join("L") + "Z";
  }
  return d;
}

const layers = [[0.16, "#14252a"], [0.27, "#1d3338"], [0.34, "#8d8266"], [0.39, "#4d5638"], [0.53, "#3c472e"], [0.72, "#59564c"], [0.84, "#8f8c84"], [0.93, "#c4c1ba"]];
let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#0f1b1f"/>`;
for (const [level, fill] of layers) svg += `<path fill="${fill}" fill-rule="evenodd" d="${contour(level)}"/>`;
let trees = "";
for (let y = 8; y < H; y += 17) for (let x = 8; x < W; x += 17) {
  const px = x + (hash(x, y) - 0.5) * 12, py = y + (hash(y, x) - 0.5) * 12, h = height(px, py);
  if (h > 0.42 && h < 0.7 && fbm(px / 60 + 9, py / 60) > 0.52) trees += `M${px.toFixed(1)} ${(py - 5).toFixed(1)}l4 9h-8z`;
}
svg += `<path fill="#242d1d" d="${trees}"/>`;
let grid = "";
for (let i = 1; i < 8; i++) grid += `M${i * 100} 0V${H}M0 ${i * 100}H${W}`;
svg += `<path stroke="#e6e3dd" stroke-opacity=".1" fill="none" d="${grid}"/><g fill="#e6e3dd" fill-opacity=".45" font-family="sans-serif" font-size="13">`;
for (let i = 0; i < 8; i++) svg += `<text x="${i * 100 + 6}" y="17">${"ABCDEFGH"[i]}</text>` + (i ? `<text x="6" y="${i * 100 + 17}">${i}</text>` : "");
svg += "</g></svg>\n";
fs.writeFileSync("public/island.svg", svg);
console.log("public/island.svg", (svg.length / 1024).toFixed(0) + " KB");
