// Draws the original home page backdrop (dusk, ridges, pines, a base) into public/brand/hero.jpg.
// Run: node scripts/generate-hero.mjs   (needs Playwright's Chromium)
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
await page.setContent('<style>body{margin:0}</style><canvas width="1920" height="1000"></canvas>');
await page.evaluate(() => {
  const c = document.querySelector("canvas").getContext("2d");
  const W = 1920, H = 1000;
  let seed = 3750;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rect = (x, y, w, h, color) => { c.fillStyle = color; c.fillRect(x, y, w, h); };
  const glow = (x, y, r, color) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, color); g.addColorStop(1, "rgba(0,0,0,0)");
    rect(x - r, y - r, r * 2, r * 2, g);
  };
  const sky = c.createLinearGradient(0, 0, 0, H);
  [[0, "#07080b"], [.35, "#1a1214"], [.56, "#57201a"], [.68, "#a5482a"], [1, "#2a100c"]].forEach(([o, v]) => sky.addColorStop(o, v));
  rect(0, 0, W, H, sky);
  for (let i = 0; i < 260; i++) rect(rnd() * W, rnd() * H * .35, 1.6, 1.6, "rgba(230,225,215," + rnd() * .5 + ")");
  glow(1380, 640, 520, "rgba(255,150,70,.55)");
  c.fillStyle = "#ffb36b"; c.beginPath(); c.arc(1380, 640, 62, 0, 7); c.fill();
  for (let i = 0; i < 26; i++) {
    c.fillStyle = "rgba(20,10,12," + (.08 + rnd() * .14) + ")";
    c.beginPath(); c.ellipse(rnd() * W, 300 + rnd() * 280, 140 + rnd() * 300, 5 + rnd() * 14, 0, 0, 7); c.fill();
  }
  // Ridges from far to near; returns the height of each so trees can stand on it.
  const ridge = (base, rough, color) => {
    let pts = [base + rnd() * rough, base + rnd() * rough];
    for (let step = 0, amp = rough; step < 8; step++, amp *= .55) {
      const next = [];
      for (let i = 0; i < pts.length - 1; i++) next.push(pts[i], (pts[i] + pts[i + 1]) / 2 + (rnd() - .5) * amp);
      next.push(pts[pts.length - 1]); pts = next;
    }
    const at = (x) => pts[Math.max(0, Math.min(pts.length - 1, Math.round(x / W * (pts.length - 1))))];
    c.fillStyle = color; c.beginPath(); c.moveTo(0, H);
    pts.forEach((y, i) => c.lineTo(i / (pts.length - 1) * W, y));
    c.lineTo(W, H); c.fill();
    return at;
  };
  const pine = (x, y, h, color) => {
    c.fillStyle = color;
    for (let i = 0; i < 5; i++) {
      const top = y - h + i * h * .15, w = h * (.09 + i * .04);
      c.beginPath(); c.moveTo(x, top); c.lineTo(x + w, top + h * .32); c.lineTo(x - w, top + h * .32); c.fill();
    }
    rect(x - h * .02, y - h * .2, h * .04, h * .22, color);
  };
  ridge(600, 240, "#5a2620");
  const mid = ridge(690, 170, "#341713");
  // Radio tower on the middle ridge.
  c.strokeStyle = "#1c0c0b"; c.lineWidth = 4;
  const tx = 420, ty = mid(tx) + 8;
  c.beginPath(); c.moveTo(tx - 42, ty); c.lineTo(tx - 6, ty - 280); c.moveTo(tx + 42, ty); c.lineTo(tx + 6, ty - 280);
  for (let i = 0; i < 8; i++) {
    const a = i / 8, b = (i + 1) / 8, wa = 42 - 36 * a, wb = 42 - 36 * b;
    c.moveTo(tx - wa, ty - 280 * a); c.lineTo(tx + wb, ty - 280 * b); c.moveTo(tx + wa, ty - 280 * a); c.lineTo(tx - wb, ty - 280 * b);
  }
  c.moveTo(tx, ty - 280); c.lineTo(tx, ty - 330); c.stroke();
  glow(tx, ty - 332, 26, "rgba(255,60,40,.9)");
  for (let x = 0; x < W; x += 9 + rnd() * 26) pine(x, mid(x) + 14, 24 + rnd() * 46, "#2a120f");
  const near = ridge(810, 100, "#190b09");
  // A player base with lit windows and a campfire.
  const bx = 1500, by = near(bx + 90) + 18, wall = "#0e0706";
  rect(bx, by - 120, 210, 130, wall); rect(bx + 40, by - 200, 130, 85, wall); rect(bx + 80, by - 245, 56, 50, wall);
  rect(bx - 14, by - 126, 238, 10, wall); rect(bx + 30, by - 206, 150, 9, wall);
  [[bx + 34, by - 80], [bx + 160, by - 80], [bx + 92, by - 168]].forEach(([x, y]) => { glow(x + 9, y + 7, 38, "rgba(255,160,60,.45)"); rect(x, y, 18, 13, "#ffc06a"); });
  glow(bx - 90, by - 4, 110, "rgba(255,120,30,.65)"); rect(bx - 95, by - 12, 10, 12, "#ffd08a");
  for (let x = 0; x < W; x += 20 + rnd() * 60) if (x < 1350 || x > 1760) pine(x, near(x) + 26, 60 + rnd() * 110, "#120807");
  const front = ridge(930, 60, "#070403");
  for (let x = -20; x < W; x += 45 + rnd() * 110) if (x < 480 || x > 1780) pine(x, front(x) + 40, 130 + rnd() * 200, "#050303");
});
await page.screenshot({ path: new URL("../public/brand/hero.jpg", import.meta.url).pathname, type: "jpeg", quality: 82 });
await browser.close();
