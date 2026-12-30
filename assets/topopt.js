// Optimización topológica 2D en un Web Worker.
// SIMP + criterio de optimalidad, filtro de sensibilidades y gradiente conjugado sin ensamblar la matriz.
"use strict";
const NX = 120, NY = 48, ROW = NY + 1, NDOF = 2 * (NX + 1) * ROW, NE = NX * NY;
const RMIN = 2.4, EMIN = 1e-4, NU = 0.3, STEPS = 60;

const KE = (() => {
  const k = [.5 - NU / 6, .125 + NU / 8, -.25 - NU / 12, -.125 + 3 * NU / 8, -.25 + NU / 12, -.125 - NU / 8, NU / 6, .125 - 3 * NU / 8];
  const m = [0,1,2,3,4,5,6,7, 1,0,7,6,5,4,3,2, 2,7,0,5,6,3,4,1, 3,6,5,0,7,2,1,4, 4,5,6,7,0,1,2,3, 5,4,3,2,1,0,7,6, 6,3,4,1,2,7,0,5, 7,2,1,4,3,6,5,0];
  return Float64Array.from(m, i => k[i] / (1 - NU * NU));
})();

const node = (i, j) => i * ROW + j;
const EDOF = new Int32Array(8 * NE);
for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
  [node(i, j + 1), node(i + 1, j + 1), node(i + 1, j), node(i, j)].forEach((n, a) => {
    EDOF[8 * (i * NY + j) + 2 * a] = 2 * n;
    EDOF[8 * (i * NY + j) + 2 * a + 1] = 2 * n + 1;
  });
}

const vec = n => new Float64Array(n);
const x = vec(NE), xn = vec(NE), E = vec(NE), dc = vec(NE), dcf = vec(NE);
const u = vec(NDOF), r = vec(NDOF), p = vec(NDOF), q = vec(NDOF), z = vec(NDOF), D = vec(NDOF), F = vec(NDOF);
const fixed = new Uint8Array(NDOF);

function mul(v, w) {
  w.fill(0);
  const l = vec(8);
  for (let e = 0; e < NE; e++) {
    const o = 8 * e;
    for (let a = 0; a < 8; a++) l[a] = v[EDOF[o + a]];
    for (let a = 0; a < 8; a++) {
      let s = 0;
      for (let b = 0; b < 8; b++) s += KE[8 * a + b] * l[b];
      w[EDOF[o + a]] += E[e] * s;
    }
  }
  for (let i = 0; i < NDOF; i++) if (fixed[i]) w[i] = 0;
}
const dot = (a, b) => { let s = 0; for (let i = 0; i < NDOF; i++) s += a[i] * b[i]; return s; };

function solve() {
  D.fill(0);
  for (let e = 0; e < NE; e++) for (let a = 0; a < 8; a++) D[EDOF[8 * e + a]] += E[e] * KE[9 * a];
  mul(u, q);
  for (let i = 0; i < NDOF; i++) { r[i] = fixed[i] ? 0 : F[i] - q[i]; p[i] = z[i] = r[i] / D[i]; }
  let rz = dot(r, z);
  for (let it = 0; it < 900 && dot(r, r) > 1e-5; it++) {
    mul(p, q);
    const al = rz / dot(p, q);
    for (let i = 0; i < NDOF; i++) { u[i] += al * p[i]; r[i] -= al * q[i]; z[i] = r[i] / D[i]; }
    const n = dot(r, z), be = n / rz;
    rz = n;
    for (let i = 0; i < NDOF; i++) p[i] = z[i] + be * p[i];
  }
}

function step(vf, pen) {
  for (let e = 0; e < NE; e++) E[e] = EMIN + Math.pow(x[e], pen);
  solve();
  for (let e = 0; e < NE; e++) {
    let s = 0;
    for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) s += u[EDOF[8 * e + a]] * KE[8 * a + b] * u[EDOF[8 * e + b]];
    dc[e] = pen * Math.pow(x[e], pen - 1) * s;
  }
  for (let i = 0; i < NX; i++) for (let j = 0; j < NY; j++) {
    let s = 0, t = 0;
    for (let a = Math.max(0, i - 2); a <= Math.min(NX - 1, i + 2); a++) for (let b = Math.max(0, j - 2); b <= Math.min(NY - 1, j + 2); b++) {
      const w = RMIN - Math.hypot(a - i, b - j);
      if (w > 0) { s += w; t += w * x[a * NY + b] * dc[a * NY + b]; }
    }
    dcf[i * NY + j] = t / (s * Math.max(1e-3, x[i * NY + j]));
  }
  let lo = 0, hi = 1e9;
  while ((hi - lo) / (hi + lo) > 1e-4) {
    const mid = (lo + hi) / 2;
    let s = 0;
    for (let e = 0; e < NE; e++) {
      const y = x[e] * Math.sqrt(dcf[e] / mid);
      s += xn[e] = Math.max(1e-3, x[e] - .2, Math.min(1, x[e] + .2, y));
    }
    if (s > vf * NE) lo = mid; else hi = mid;
  }
  let ch = 0;
  for (let e = 0; e < NE; e++) { ch = Math.max(ch, Math.abs(xn[e] - x[e])); x[e] = xn[e]; }
  return ch;
}

let job = null, timer = 0, last = null;
function tick() {
  timer = 0;
  if (!job) return;
  const pen = Math.min(3, job.pen + job.it * .06);
  const change = step(job.vf, pen);
  job.it++;
  const done = job.it >= STEPS || (job.it > 35 && change < .015);
  postMessage({ rho: Float32Array.from(x), it: job.it, done });
  if (done) job = null; else timer = setTimeout(tick, 0);
}

onmessage = ({ data }) => {
  const { mode, lx, ly, vf } = data;
  const warm = mode === last;
  last = mode;
  if (!warm) u.fill(0);
  fixed.fill(0);
  if (mode === "bridge") {
    for (const i of [0, 1, 2, NX - 2, NX - 1, NX]) { fixed[2 * node(i, NY)] = 1; fixed[2 * node(i, NY) + 1] = 1; }
  } else {
    for (let j = 0; j <= NY; j++) fixed[2 * node(0, j)] = fixed[2 * node(0, j) + 1] = 1;
  }
  F.fill(0);
  F[2 * node(Math.round(lx * NX), Math.round(ly * NY)) + 1] = 1;
  for (let i = 0; i < NDOF; i++) if (fixed[i]) u[i] = 0;
  // Al mover la carga se parte del diseño anterior, suavizado, para que la forma se transforme
  for (let e = 0; e < NE; e++) x[e] = warm ? .75 * vf + .25 * x[e] : vf;
  job = { vf, it: 0, pen: warm ? 1.9 : 1.4 };
  if (!timer) timer = setTimeout(tick, 0);
};
