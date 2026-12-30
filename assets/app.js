"use strict";
const base = new URL(".", document.currentScript.src);
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- Optimización topológica en vivo ---------- */
(() => {
  const demo = document.querySelector(".demo");
  if (!demo || !window.Worker) return;
  const NX = 120, NY = 48, S = 6, W = NX * S, H = NY * S;
  const stage = demo.querySelector(".stage"), canvas = demo.querySelector("canvas"), load = demo.querySelector(".load");
  const amount = demo.querySelector("input[type=range]"), amountOut = demo.querySelector("output"), status = demo.querySelector(".status");
  const ctx = canvas.getContext("2d");
  canvas.width = W; canvas.height = H;
  const image = ctx.createImageData(W, H);
  const pos = { cantilever: { x: 1, y: .5 }, bridge: { x: .5, y: 1 } };
  let mode = "cantilever";

  // Interpola la densidad y define el borde a medida que avanza el cálculo
  const soft = new Float32Array(NX * NY);
  function smooth(rho) {
    for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
      let s = 0, w = 0;
      for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) {
        if (i + a < 0 || i + a >= NX || j + b < 0 || j + b >= NY) continue;
        const k = (2 - Math.abs(a)) * (2 - Math.abs(b));
        w += k; s += k * rho[(i + a) * NY + j + b];
      }
      soft[i * NY + j] = s / w;
    }
    return soft;
  }
  function draw(raw, it) {
    const rho = smooth(raw);
    const sharp = clamp((it - 4) / 26, 0, 1), px = image.data;
    for (let py = 0; py < H; py++) {
      const v = clamp((py + .5) / S - .5, 0, NY - 1), j = Math.min(NY - 2, v | 0), fy = v - j;
      for (let qx = 0; qx < W; qx++) {
        const t = clamp((qx + .5) / S - .5, 0, NX - 1), i = Math.min(NX - 2, t | 0), fx = t - i, a = i * NY + j;
        const d = (rho[a] * (1 - fy) + rho[a + 1] * fy) * (1 - fx) + (rho[a + NY] * (1 - fy) + rho[a + NY + 1] * fy) * fx;
        const c = clamp((d - .36) / .16, 0, 1), k = 4 * (py * W + qx);
        px[k] = px[k + 1] = px[k + 2] = 255;
        px[k + 3] = 255 * (d * (1 - sharp) + c * c * (3 - 2 * c) * sharp);
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  const worker = new Worker(new URL("topopt.js", base));
  worker.onmessage = ({ data }) => {
    if (still && !data.done) return;
    draw(data.rho, data.it);
    stage.classList.add("live");
    status.textContent = data.done ? status.dataset.done : `${status.dataset.step} ${data.it}`;
  };
  function place() {
    load.style.left = pos[mode].x * 100 + "%";
    load.style.top = pos[mode].y * 100 + "%";
  }
  function run() {
    place();
    worker.postMessage({ mode, lx: pos[mode].x, ly: pos[mode].y, vf: amount.value / 100 });
  }
  function move(x, y) {
    const minX = mode === "bridge" ? .1 : .3, maxX = mode === "bridge" ? .9 : 1;
    pos[mode] = { x: clamp(x, minX, maxX), y: clamp(y, 0, 1) };
    run();
  }

  let grab = null;
  load.addEventListener("pointerdown", e => {
    const b = canvas.getBoundingClientRect();
    grab = { x: e.clientX - pos[mode].x * b.width, y: e.clientY - pos[mode].y * b.height };
    load.setPointerCapture(e.pointerId);
  });
  load.addEventListener("pointermove", e => {
    if (!grab) return;
    const b = canvas.getBoundingClientRect();
    move((e.clientX - grab.x) / b.width, (e.clientY - grab.y) / b.height);
  });
  for (const n of ["pointerup", "pointercancel"]) load.addEventListener(n, () => { grab = null; });
  load.addEventListener("keydown", e => {
    const d = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.125], ArrowDown: [0, .125] }[e.key];
    if (!d) return;
    e.preventDefault();
    move(pos[mode].x + d[0], pos[mode].y + d[1]);
  });
  demo.querySelectorAll("[name=mode]").forEach(r => r.addEventListener("change", () => {
    mode = r.value; stage.dataset.mode = mode; run();
  }));
  amount.addEventListener("input", () => { amountOut.textContent = amount.value + " %"; run(); });
  run();
})();

/* ---------- Ajuste LOVO frente a mínimos cuadrados ---------- */
(() => {
  const fig = document.querySelector(".fit");
  if (!fig) return;
  const svg = fig.querySelector("svg"), range = fig.querySelector("input"), out = fig.querySelector("output");
  const dots = [...svg.querySelectorAll("circle")], n = dots.length;
  const pts = dots.map(c => ({ x: +c.getAttribute("cx"), y: +c.getAttribute("cy") }));
  const X = pts.map(p => p.x / 240 - 1);

  // Parábola de mínimos cuadrados sobre los índices dados (ecuaciones normales 3×3)
  function fit(ix) {
    const s = [0, 0, 0, 0, 0], b = [0, 0, 0];
    for (const i of ix) { let t = 1; for (let k = 0; k < 5; k++) { s[k] += t; if (k < 3) b[k] += t * pts[i].y; t *= X[i]; } }
    const M = [0, 1, 2].map(i => [s[i], s[i + 1], s[i + 2], b[i]]);
    for (let c = 0; c < 3; c++) {
      let m = c;
      for (let i = c + 1; i < 3; i++) if (Math.abs(M[i][c]) > Math.abs(M[m][c])) m = i;
      [M[c], M[m]] = [M[m], M[c]];
      if (Math.abs(M[c][c]) < 1e-12) return null;
      for (let i = 0; i < 3; i++) if (i !== c) { const f = M[i][c] / M[c][c]; for (let k = c; k < 4; k++) M[i][k] -= f * M[c][k]; }
    }
    return [0, 1, 2].map(i => M[i][3] / M[i][i]);
  }
  const val = (c, t) => c[0] + c[1] * t + c[2] * t * t;
  const all = pts.map((_, i) => i);

  // Minimiza la suma de los p errores más pequeños desde varios puntos iniciales
  function lovo(p) {
    let best = null, seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let s = 0; s < 80; s++) {
      let c = fit(s ? [0, 1, 2, 3].map(() => rnd() * n | 0) : all), keep, f = Infinity;
      for (let k = 0; c && k < 30; k++) {
        const e = X.map((t, i) => (val(c, t) - pts[i].y) ** 2);
        const order = [...all].sort((a, b) => e[a] - e[b]).slice(0, p);
        const g = order.reduce((a, i) => a + e[i], 0);
        if (g > f - 1e-9) break;
        f = g; keep = order; c = fit(keep);
      }
      if (keep && c && (!best || f < best.f - 1e-9)) best = { f, c: fit(keep), keep: new Set(keep) };
    }
    return best;
  }
  const path = c => "M" + Array.from({ length: 61 }, (_, i) => 20 + i * 7.3).map(x => `${x.toFixed(1)} ${val(c, x / 240 - 1).toFixed(1)}`).join("L");

  function update() {
    const drop = +range.value, L = lovo(n - drop);
    out.textContent = drop;
    svg.querySelector(".ols").setAttribute("d", path(fit(all)));
    svg.querySelector(".lovo").setAttribute("d", path(L.c));
    dots.forEach((d, i) => d.setAttribute("class", L.keep.has(i) ? "in" : "out"));
  }

  dots.forEach((d, i) => {
    const hit = d.cloneNode();
    hit.setAttribute("class", "hit"); hit.setAttribute("r", 14);
    svg.append(hit);
    let on = false;
    hit.addEventListener("pointerdown", e => { on = true; hit.setPointerCapture(e.pointerId); });
    hit.addEventListener("pointermove", e => {
      if (!on) return;
      const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      pts[i].x = clamp(q.x, 22, 458); pts[i].y = clamp(q.y, 8, 244); X[i] = pts[i].x / 240 - 1;
      for (const c of [d, hit]) { c.setAttribute("cx", pts[i].x); c.setAttribute("cy", pts[i].y); }
      update();
    });
    for (const ev of ["pointerup", "pointercancel"]) hit.addEventListener(ev, () => { on = false; });
  });
  range.addEventListener("input", update);
  fig.classList.add("ready");
  update();
})();

/* ---------- Sección actual en el menú ---------- */
(() => {
  const links = new Map([...document.querySelectorAll(".bar nav a")].map(a => [a.hash.slice(1), a]));
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    links.forEach(a => a.removeAttribute("aria-current"));
    links.get(e.target.id)?.setAttribute("aria-current", "true");
  }), { rootMargin: "-25% 0px -70% 0px" });
  document.querySelectorAll("main section").forEach(s => io.observe(s));
})();
