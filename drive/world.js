/* The world: loads the map data and builds terrain, roads, houses, and trees around the car.
   Units are metres. x = east, z = south, y = up. Data files hold decimetres; polylines are delta coded. */
const D = {}, V3 = THREE.Vector3, DM = 0.1;
const CELL = 320, CLS = { LAWN:0, BUSH:1, PARK:2, SCRUB:3, PITCH:4, SCHOOL:5, PAVED:6, WATER:7, SAND:8, GREEN:9, BALLAST:10, COURT:11, ROAD:12, BUILDING:13, DIRT:14 };
const hash = (a, b = 0) => { let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const unflat = a => { const p = []; let x = 0, z = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; z += a[i + 1]; p.push([x * DM, z * DM]); } return p; };

async function loadWorld(progress) {
  const total = 5.4e6; let got = 0;
  const bytes = async u => {
    const r = await fetch(u); if (!r.ok) throw Error(u);
    const rd = r.body.getReader(), parts = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; progress(Math.min(.98, got / total)); }
    return new Blob(parts);
  };
  const json = async n => JSON.parse(await (await bytes(`data/${n}.json`)).text());
  const pixels = async n => {
    const url = URL.createObjectURL(await bytes(`data/${n}.png`)), im = new Image();
    im.src = url; await im.decode();
    const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); URL.revokeObjectURL(url);
    return g.getImageData(0, 0, c.width, c.height);
  };
  const names = ['meta', 'names', 'roads', 'paths', 'houses', 'blocks', 'pools', 'points', 'signals', 'suburbs', 'places', 'addresses'];
  const [ter, gnd, ...js] = await Promise.all([pixels('terrain'), pixels('ground'), ...names.map(json)]);
  names.forEach((n, i) => D[n] = js[i]);
  const m = D.meta; D.H = new Float32Array(m.w * m.h);
  for (let i = 0; i < D.H.length; i++) D.H[i] = (ter.data[i * 4] * 256 + ter.data[i * 4 + 1]) / 50;
  D.gw = gnd.width; D.gh = gnd.height; D.G = new Uint8Array(D.gw * D.gh);
  for (let i = 0; i < D.G.length; i++) D.G[i] = gnd.data[i * 4];
  prepRoads(); prepBuildings();
}

/* ---------- lookups ---------- */
const inside = (x, z, by) => x > D.meta.x0 + by && x < D.meta.x1 - by && z > D.meta.z0 + by && z < D.meta.z1 - by;
function groundH(x, z) {
  const m = D.meta, H = D.H, u0 = clamp((x - m.x0) / m.g, 0, m.w - 1.001), v0 = clamp((z - m.z0) / m.g, 0, m.h - 1.001);
  const i = u0 | 0, j = v0 | 0, u = u0 - i, v = v0 - j, k = j * m.w + i;
  const a = H[k], b = H[k + 1], c = H[k + m.w], d = H[k + m.w + 1];
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}
function classAt(x, z) {
  const i = ((x - D.meta.x0) / 2.5) | 0, j = ((z - D.meta.z0) / 2.5) | 0;
  return i < 0 || j < 0 || i >= D.gw || j >= D.gh ? CLS.BUSH : D.G[j * D.gw + i];
}
class Grid { // spatial hash
  constructor(s) { this.s = s; this.m = new Map(); }
  add(x0, z0, x1, z1, o) { const s = this.s; for (let i = Math.floor(x0 / s); i <= Math.floor(x1 / s); i++) for (let j = Math.floor(z0 / s); j <= Math.floor(z1 / s); j++) { const k = i * 4096 + j; const l = this.m.get(k); l ? l.push(o) : this.m.set(k, [o]); } }
  at(x, z) { return this.m.get(Math.floor(x / this.s) * 4096 + Math.floor(z / this.s)) || []; }
}
const segGrid = new Grid(50), deckGrid = new Grid(25), boxGrid = new Grid(30), polyGrid = new Grid(40), postGrid = new Grid(20);
const edges = [], adj = [], nodePos = [], pieces = new Map(), junctions = new Map(), chunkOf = (x, z) => Math.floor((x - D.meta.x0) / CELL) + 100 * Math.floor((z - D.meta.z0) / CELL);
const push = (m, k, v) => { const l = m.get(k); l ? l.push(v) : m.set(k, [v]); };

function prepRoads() {
  D.roads.forEach((r, id) => {
    const p = unflat(r[8]), len = [0];
    for (let i = 1; i < p.length; i++) len.push(len[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]));
    const e = { id, name: D.names[r[0]], c: r[1], one: r[2], lim: r[3], hw: r[4] * DM, drv: r[5], a: r[6], b: r[7], p, len, L: len[len.length - 1], sig: [] };
    if (r.length > 9) { e.d0 = r[9]; e.dh = r[10].map(v => v * DM); }
    edges.push(e);
    if (e.c < 9) {
      nodePos[e.a] = p[0]; nodePos[e.b] = p[p.length - 1];
      (adj[e.a] ||= []).push({ e, dir: 1, to: e.b }); (adj[e.b] ||= []).push({ e, dir: -1, to: e.a });
      for (let i = 1; i < p.length; i++) { const [ax, az] = p[i - 1], [bx, bz] = p[i]; segGrid.add(Math.min(ax, bx) - 12, Math.min(az, bz) - 12, Math.max(ax, bx) + 12, Math.max(az, bz) + 12, { e, i }); }
    }
    if (e.dh) for (let i = 1; i < e.dh.length; i++) {
      const a = p[e.d0 + i - 1], b = p[e.d0 + i], w = e.hw + 2;
      deckGrid.add(Math.min(a[0], b[0]) - w, Math.min(a[1], b[1]) - w, Math.max(a[0], b[0]) + w, Math.max(a[1], b[1]) + w, { e, a, b, h0: e.dh[i - 1], h1: e.dh[i] });
    }
    // draw list: short runs with a point about every 6 m
    const q = []; for (let i = 0; i < p.length; i++) {
      if (i) { const n = Math.ceil((len[i] - len[i - 1]) / 6); for (let k = 1; k < n; k++) q.push([p[i - 1][0] + (p[i][0] - p[i - 1][0]) * k / n, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * k / n, len[i - 1] + (len[i] - len[i - 1]) * k / n, i - 1]); }
      q.push([p[i][0], p[i][1], len[i], i]);
    }
    const nr = q.map((_, i) => { const a = q[Math.max(0, i - 1)], b = q[Math.min(q.length - 1, i + 1)]; let x = b[0] - a[0], z = b[1] - a[1], l = Math.hypot(x, z) || 1; return [z / l, -x / l]; }); // left of travel
    for (let i = 0; i < q.length - 1; i += 24) {
      const j = Math.min(q.length - 1, i + 24), mid = q[(i + j) >> 1];
      push(pieces, chunkOf(mid[0], mid[1]), { e, q: q.slice(i, j + 1), n: nr.slice(i, j + 1) });
    }
  });
  adj.forEach((l, n) => { if (l.some(o => o.e.c < 8)) push(junctions, chunkOf(...nodePos[n]), n); });
  for (const [ei, s, dir, g, ph] of D.signals) edges[ei].sig.push({ s: s * DM, dir, g, ph });
  D.pathPieces = new Map();
  for (const [k, a] of D.paths) { const p = unflat(a); for (let i = 0; i < p.length - 1; i += 12) { const s = p.slice(i, i + 13); push(D.pathPieces, chunkOf(...s[s.length >> 1]), [k, s]); } }
  D.poolsBy = new Map(); for (const a of D.pools) { const p = unflat(a); push(D.poolsBy, chunkOf(...p[0]), p); }
  D.pointsBy = new Map(); for (const [k, x, z] of D.points) push(D.pointsBy, chunkOf(x * DM, z * DM), [k, x * DM, z * DM]);
  D.suburbs = D.suburbs.map(([n, a]) => ({ n, p: unflat(a) }));
  D.places = D.places.map(([n, x, z, k]) => ({ n, x: x * DM, z: z * DM, station: k }));
}
function prepBuildings() {
  D.houseBy = new Map(); D.blockBy = new Map();
  for (const r of D.houses) {
    const x = r[1] * DM, z = r[2] * DM, a = r[3] / 1000, c = Math.cos(a), s = Math.sin(a), o = { t: r[0], x, z, c, s, h: r[4] * DM, R: [] };
    for (let i = 5; i < r.length; i += 4) {
      const [x0, z0, x1, z1] = [r[i] * DM, r[i + 1] * DM, r[i + 2] * DM, r[i + 3] * DM], mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, b = { x: x + mx * c - mz * s, z: z + mx * s + mz * c, c, s, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2 };
      o.R.push(b); const R = Math.hypot(b.hx, b.hz) + 1; boxGrid.add(b.x - R, b.z - R, b.x + R, b.z + R, b);
    }
    push(D.houseBy, chunkOf(x, z), o);
  }
  for (const [t, h, a, n] of D.blocks) {
    let p = unflat(a), ar = 0; p.forEach((q, i) => { const w = p[(i + 1) % p.length]; ar += q[0] * w[1] - w[0] * q[1]; }); if (ar < 0) p.reverse();
    const xs = p.map(q => q[0]), zs = p.map(q => q[1]), o = { t, h: h * DM, p, n };
    polyGrid.add(Math.min(...xs) - 2, Math.min(...zs) - 2, Math.max(...xs) + 2, Math.max(...zs) + 2, o); push(D.blockBy, chunkOf(...p[0]), o);
  }
}
const deckHit = {};
function surfaceH(x, z, y) { // highest drivable surface at or just above height y
  let h = groundH(x, z); deckHit.on = null;
  for (const d of deckGrid.at(x, z)) {
    const dx = d.b[0] - d.a[0], dz = d.b[1] - d.a[1], l2 = dx * dx + dz * dz || 1, t = ((x - d.a[0]) * dx + (z - d.a[1]) * dz) / l2;
    if (t < -.02 || t > 1.02) continue;
    const l = Math.sqrt(l2), lat = ((x - d.a[0]) * dz - (z - d.a[1]) * dx) / l; // + = left
    if (Math.abs(lat) > d.e.hw + 1.1) continue;
    const q = d.h0 + (d.h1 - d.h0) * t; if (q > h && q <= y + 1.7) { h = q; deckHit.on = d; deckHit.lat = lat; deckHit.nx = dz / l; deckHit.nz = -dx / l; }
  }
  return h;
}
function nearestRoad(x, z, ok = e => e.c < 8, reach = 1e9) {
  let best = null, bd = reach;
  const test = o => { const { e, i } = o; if (!ok(e)) return; const a = e.p[i - 1], b = e.p[i], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z); if (d < bd) { bd = d; best = { e, d, s: e.len[i - 1] + t * (e.len[i] - e.len[i - 1]), x: a[0] + dx * t, z: a[1] + dz * t, dx, dz }; } };
  segGrid.at(x, z).forEach(test); if (best || reach < 60) return best;
  for (let r = 1; r < 40 && !best; r++) for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r) segGrid.at(x + i * 50, z + j * 50).forEach(test);
  return best;
}
function edgeAt(e, s) { let i = 1; while (i < e.p.length - 1 && e.len[i] < s) i++; const a = e.p[i - 1], b = e.p[i], l = e.len[i] - e.len[i - 1] || 1, t = clamp((s - e.len[i - 1]) / l, 0, 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (b[0] - a[0]) / l, (b[1] - a[1]) / l]; }
function inPoly(p, x, z) { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
const suburbAt = (x, z) => D.suburbs.find(s => inPoly(s.p, x, z))?.n || '';

/* ---------- materials ---------- */
const PAL = [[122,146,82],[74,92,58],[112,150,72],[118,126,78],[104,156,70],[118,148,78],[158,156,150],[62,104,122],[214,196,150],[96,164,82],[112,104,96],[72,122,140],[84,86,90],[124,134,84],[156,134,100]];
let M = {};
function makeMaterials(maxAniso) {
  const c = document.createElement('canvas'); c.width = D.gw; c.height = D.gh; const g = c.getContext('2d'), im = g.createImageData(D.gw, D.gh);
  for (let i = 0; i < D.G.length; i++) { const p = PAL[D.G[i]], n = .93 + hash(i) * .14; im.data[i * 4] = p[0] * n; im.data[i * 4 + 1] = p[1] * n; im.data[i * 4 + 2] = p[2] * n; im.data[i * 4 + 3] = 255; }
  g.putImageData(im, 0, 0);
  const gt = new THREE.CanvasTexture(c); gt.colorSpace = THREE.SRGBColorSpace; gt.flipY = false; gt.anisotropy = maxAniso; gt.onUpdate = () => { c.width = c.height = 1; };
  const nd = new Uint8Array(128 * 128 * 4); for (let i = 0; i < 128 * 128; i++) { const v = 90 + hash(i, 7) * 165; nd.set([v, v, v, 255], i * 4); }
  const nt = new THREE.DataTexture(nd, 128, 128); nt.wrapS = nt.wrapT = THREE.RepeatWrapping; nt.magFilter = THREE.LinearFilter; nt.minFilter = THREE.LinearMipmapLinearFilter; nt.generateMipmaps = true; nt.needsUpdate = true;
  const world = (mat, ground, bias) => { mat.onBeforeCompile = s => {
    s.uniforms.nt = { value: nt }; s.uniforms.gt = { value: gt }; s.uniforms.ext = { value: new THREE.Vector4(D.meta.x0, D.meta.z0, D.gw * 2.5, D.gh * 2.5) };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position.xz;');
    // Road paint is pulled towards the eye in depth only, so the terrain under it never pokes through.
    if (bias) s.vertexShader = s.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n{float d=length(mvPosition.xyz);vec4 q=mvPosition;q.xyz*=max(.2,1.-.06-.25/max(d,1.));gl_Position=projectionMatrix*q;}');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vW;uniform sampler2D nt,gt;uniform vec4 ext;').replace('#include <map_fragment>', (ground ? 'diffuseColor.rgb*=texture2D(gt,(vW-ext.xy)/ext.zw).rgb;' : '') + `float nn=texture2D(nt,vW/${ground ? '19.' : '11.'}).r*.5+texture2D(nt,vW/${ground ? '173.' : '97.'}).r*.5;diffuseColor.rgb*=mix(1.,.${ground ? '35' : '7'}+nn*${ground ? '.95' : '.44'},.9);`);
  }; mat.customProgramCacheKey = () => ground + '|' + bias; return mat; };
  const wallMat = brick => { // one tile is a 4.2 m by 3 m bay with a window in the middle
    const wc = document.createElement('canvas'); wc.width = wc.height = 512; const w = wc.getContext('2d'); w.fillStyle = '#fff'; w.fillRect(0, 0, 512, 512);
    if (brick) { const n = 34, h = 512 / n, bw = 512 / 18; for (let j = 0; j < n; j++) for (let i = -1; i < 18; i++) { const v = 205 + hash(i + 40 * j, 3) * 50 | 0; w.fillStyle = `rgb(${v},${v},${v})`; w.fillRect((i + (j % 2) / 2) * bw + 1, j * h + 1, bw - 2, h - 2); } w.globalAlpha = .25; w.globalCompositeOperation = 'destination-over'; w.fillStyle = '#fff'; w.fillRect(0, 0, 512, 512); w.globalAlpha = 1; w.globalCompositeOperation = 'source-over'; }
    else for (let y = 0; y < 512; y += 32) { w.fillStyle = 'rgba(0,0,0,.13)'; w.fillRect(0, y, 512, 3); w.fillStyle = 'rgba(0,0,0,.04)'; w.fillRect(0, y + 3, 512, 5); }
    w.fillStyle = '#efeee8'; w.fillRect(128, 136, 256, 208); for (const x of [142, 263]) { const g = w.createLinearGradient(0, 150, 0, 330); g.addColorStop(0, '#7d95a3'); g.addColorStop(.45, '#3d4f5b'); g.addColorStop(1, '#26323a'); w.fillStyle = g; w.fillRect(x, 150, 107, 180); w.fillStyle = 'rgba(235,230,215,.5)'; w.fillRect(x === 142 ? x : x + 79, 150, 28, 180); }
    w.fillStyle = 'rgba(0,0,0,.28)'; w.fillRect(128, 136, 256, 5); w.fillStyle = '#b8b3aa'; w.fillRect(120, 344, 272, 14);
    const wt = new THREE.CanvasTexture(wc); wt.wrapS = wt.wrapT = THREE.RepeatWrapping; wt.colorSpace = THREE.SRGBColorSpace; wt.anisotropy = Math.min(8, maxAniso); const m = new THREE.MeshLambertMaterial({ map: wt, vertexColors: true });
    m.onBeforeCompile = s => { s.uniforms.night = M.night;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;uniform float night;').replace('#include <emissivemap_fragment>', 'vec2 f=fract(vMapUv);float on=step(.55,fract(sin(dot(floor(vMapUv)+floor(vP.xz/14.),vec2(12.99,78.23)))*43758.5));totalEmissiveRadiance+=night*on*vec3(1.,.72,.38)*step(.28,f.x)*step(f.x,.72)*step(.36,f.y)*step(f.y,.7);'); };
    return m; };
  const roof = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }); // courses of tiles, faded out with distance
  roof.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;varying float vS;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position;vS=step(normal.y,.985)*step(.3,normal.y);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;varying float vS;').replace('#include <map_fragment>', 'float ty=vP.y/.135,fw=fwidth(ty),tf=vS*clamp(1.-fw*1.6,0.,1.);float row=floor(ty),tx=(vP.x+vP.z)*2.4+mod(row,2.)*.5;diffuseColor.rgb*=1.-tf*(.34*smoothstep(.72,1.,1.-fract(ty))+.1*fract(sin(dot(vec2(floor(tx),row),vec2(12.9,78.2)))*43758.5));'); };
  M = { night: { value: 0 },
    ground: world(new THREE.MeshLambertMaterial(), true, false),
    paint: world(new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: false }), false, true),
    line: world(new THREE.MeshLambertMaterial({ vertexColors: true, depthWrite: false }), false, true),
    solid: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), brick: wallMat(true), wall: wallMat(false),
    roof,
    leaf: new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
    car: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 70, specular: 0x555555, shadowSide: THREE.DoubleSide }),
    wire: new THREE.LineBasicMaterial({ color: 0x2a2a2a, transparent: true, opacity: .55 }),
    lamp: new THREE.MeshBasicMaterial({ color: 0xd8d8d0 }) };
}

/* ---------- mesh building ---------- */
const lin = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
class Geo {
  constructor(uv) { this.p = []; this.n = []; this.c = []; this.u = uv ? [] : null; this.i = []; }
  v(x, y, z, n, c, u, w) { this.p.push(x, y, z); this.n.push(n[0], n[1], n[2]); this.c.push(c[0], c[1], c[2]); if (this.u) this.u.push(u || 0, w || 0); return this.p.length / 3 - 1; }
  quad(a, b, c, d, col, uv) { // corners counter-clockwise seen from outside; d may be null
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], q = d || c, vx = q[0] - a[0], vy = q[1] - a[1], vz = q[2] - a[2]; let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; const l = Math.hypot(...n) || 1; n = n.map(k => k / l);
    const s = [a, b, c, d].map((k, i) => k && this.v(k[0], k[1], k[2], n, col, uv && uv[i][0], uv && uv[i][1]));
    this.i.push(s[0], s[1], s[2]); if (d) this.i.push(s[0], s[2], s[3]);
  }
  box(x, y, z, sx, sy, sz, col, ry = 0) { const c = Math.cos(ry), s = Math.sin(ry), P = (a, b, d) => [x + (a * sx * c - d * sz * s) / 2, y + b * sy, z + (a * sx * s + d * sz * c) / 2];
    const f = (a, b, d, e) => this.quad(P(...a), P(...b), P(...d), P(...e), col);
    f([1,0,-1],[-1,0,-1],[-1,1,-1],[1,1,-1]); f([-1,0,1],[1,0,1],[1,1,1],[-1,1,1]); f([1,0,1],[1,0,-1],[1,1,-1],[1,1,1]); f([-1,0,-1],[-1,0,1],[-1,1,1],[-1,1,-1]); f([-1,1,1],[1,1,1],[1,1,-1],[-1,1,-1]); }
  done() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); if (this.u) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2)); g.setIndex(this.i); return g; }
}
const nrm = (x, z) => { const a = groundH(x + 4, z) - groundH(x - 4, z), b = groundH(x, z + 4) - groundH(x, z - 4), l = Math.hypot(a, 8, b); return [-a / l, 8 / l, -b / l]; };
function ribbon(g, q, n, o0, o1, col, lift = .03) { // strip between lateral offsets o0 (left, +) and o1
  let pl, pr; q.forEach((p, i) => { const N = nrm(p[0], p[1]), lx = p[0] + n[i][0] * o0, lz = p[1] + n[i][1] * o0, rx = p[0] + n[i][0] * o1, rz = p[1] + n[i][1] * o1;
    const l = g.v(lx, groundH(lx, lz) + lift, lz, N, col), r = g.v(rx, groundH(rx, rz) + lift, rz, N, col); if (i) g.i.push(pl, pr, l, l, pr, r); pl = l; pr = r; });
}
function disc(g, x, z, r, col, k = 14) { const N = nrm(x, z), c = g.v(x, groundH(x, z) + .03, z, N, col); for (let i = 0; i <= k; i++) { const a = i / k * Math.PI * 2, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, v = g.v(px, groundH(px, pz) + .03, pz, N, col); if (i) g.i.push(c, v, v - 1); } }
const C = { verge: lin('#7f9452'), kerb: lin('#b9b6ad'), path: lin('#bdb9ae'), dirt: lin('#a88c66'), road: lin('#4d4f53'), main: lin('#43454a'), svc: lin('#66676a'), drive: lin('#aaa69c'), line: lin('#e9e9e2'), pool: lin('#3fb4d6'), ballast: lin('#7d746b'), sleeper: lin('#5b5249'), rail: lin('#a9abad'), conc: lin('#a5a39c') };
const deg = n => adj[n].reduce((k, o) => k + (o.e.c < 8 ? 1 : 0), 0);
function cutDeck(pc) { // sub-runs of a piece that are not on a bridge deck
  const { e, q, n } = pc; if (!e.dh) return [pc]; const out = []; let a = null; const s0 = e.len[e.d0] + .1, s1 = e.len[e.d0 + e.dh.length - 1] - .1;
  q.forEach((p, i) => { const on = p[2] >= s0 && p[2] <= s1; if (!on) { if (a === null) a = i; } if (on || i === q.length - 1) { const end = on ? i : i + 1; if (a !== null && end - a > 1) out.push({ e, q: q.slice(a, end), n: n.slice(a, end) }); a = null; } }); return out;
}
function dashes(g, e, q, n, off, on, gap, w, from, to) {
  for (let i = 0; i < q.length - 1; i++) { const a = q[i], b = q[i + 1], L = b[2] - a[2]; if (L <= 0) continue; const per = on + gap;
    for (let s = Math.floor(a[2] / per) * per; s < b[2]; s += per) { const u = Math.max(s, a[2], from), v = Math.min(s + on, b[2], to); if (v - u < .15) continue;
      const P = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; ribbon(g, [P((u - a[2]) / L), P((v - a[2]) / L)], [n[i], n[i + 1]], off + w, off - w, C.line, .04); } }
}
function buildRoads(id, grp) {
  const L = [new Geo(), new Geo(), new Geo(), new Geo()], S = new Geo();
  for (const p of D.poolsBy.get(id) || []) { const t = THREE.ShapeUtils.triangulateShape(p.map(q => new THREE.Vector2(...q)), []), y = Math.max(...p.map(q => groundH(...q))) + .05, b = p.map(q => L[1].v(q[0], y, q[1], [0, 1, 0], C.pool)); for (const f of t) { const [i, j, k] = f, cr = (p[j][0] - p[i][0]) * (p[k][1] - p[i][1]) - (p[j][1] - p[i][1]) * (p[k][0] - p[i][0]); cr > 0 ? L[1].i.push(b[i], b[k], b[j]) : L[1].i.push(b[i], b[j], b[k]); } }
  for (const [k, p] of D.pathPieces.get(id) || []) { const n = p.map((_, i) => { const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; }); ribbon(L[1], p, n, k ? 1.1 : .75, k ? -1.1 : -.75, k ? C.dirt : C.path); }
  for (const pc0 of pieces.get(id) || []) {
    const e = pc0.e, w = e.hw;
    for (const { q, n } of cutDeck(pc0)) {
      if (e.c === 10) { ribbon(L[1], q, n, 2.3, -2.3, C.ballast); dashes(L[2], e, q, n, 0, .3, 1.1, 1.25, 0, 1e9); for (const o of [.74, -.74]) ribbon(L[3], q, n, o + .05, o - .05, C.rail, .16); continue; }
      if (e.c === 8) { ribbon(L[e.drv ? 1 : 2], q, n, w, -w, e.drv ? C.drive : C.svc); continue; }
      ribbon(L[0], q, n, w + 2.6, -w - 2.6, C.verge); ribbon(L[1], q, n, w + .25, -w - .25, C.kerb); ribbon(L[2], q, n, w, -w, e.c < 5 ? C.main : C.road);
    }
    if (e.c < 5) for (const { q, n } of [pc0].flatMap(cutDeck)) marks(L[3], e, q, n);
    if (e.dh) deckPiece(S, pc0);
  }
  for (const nd of junctions.get(id) || []) {
    const es = adj[nd].filter(o => o.e.c < 8); if (es.some(o => o.e.dh && (o.dir > 0 ? o.e.d0 === 0 : o.e.d0 + o.e.dh.length === o.e.p.length))) continue;
    let r = Math.max(...es.map(o => o.e.hw)); const [x, z] = nodePos[nd]; if (!inside(x, z, 20)) continue;
    const top = Math.min(...es.map(o => o.e.c)); if (es.length === 1 && adj[nd].length === 1 && top === 6) r = 7.5;
    disc(L[0], x, z, r + 2.6, C.verge); disc(L[1], x, z, r + .25, C.kerb); disc(L[2], x, z, r, top < 5 ? C.main : C.road);
    if (es.length > 2) for (const o of es) if (o.e.c > top && o.e.c !== 0 && o.e.L > 24) { // give-way line on the left half
      const s = r + 1.6, [px, pz, dx, dz] = edgeAt(o.e, o.dir > 0 ? s : o.e.L - s), k = -o.dir, hx = dx * k, hz = dz * k; // towards the junction
      if (o.e.one && k < 0) continue; const w = o.e.hw - .3; for (let t = .3; t < w; t += 1.2) { const c = [px + hz * t, pz - hx * t]; ribbon(L[3], [[c[0], c[1]], [c[0] + hz * .6, c[1] - hx * .6]], [[hx, hz], [hx, hz]], .15, -.15, C.line, .04); } }
  }
  L.forEach((g, i) => { if (!g.i.length) return; const m = new THREE.Mesh(g.done(), M.paint); m.renderOrder = -9 + i; m.receiveShadow = true; grp.add(m); });
  if (S.i.length) { const m = new THREE.Mesh(S.done(), M.solid); m.castShadow = m.receiveShadow = true; grp.add(m); }
}
function marks(g, e, q, n) {
  const a = deg(e.a) > 2 ? e.hw + 6 : 0, b = e.L - (deg(e.b) > 2 ? e.hw + 6 : 0), w = e.hw;
  if (e.one) { const k = Math.round(2 * w / 3.4); for (let i = 1; i < k; i++) dashes(g, e, q, n, -w + 2 * w * i / k, 3, 6, .07, a, b); }
  else if (e.c < 4) { for (const o of [.13, -.13]) dashes(g, e, q, n, o, 6, 0, .055, a, b); if (w > 6.5) for (const o of [w / 2, -w / 2]) dashes(g, e, q, n, o, 3, 6, .07, a, b); }
  else dashes(g, e, q, n, 0, 3, 5, .06, a, b);
}
function deckPiece(g, { e, q, n }) {
  const s0 = e.len[e.d0], s1 = e.len[e.d0 + e.dh.length - 1], hAt = s => { let i = 1; while (i < e.dh.length - 1 && e.len[e.d0 + i] < s) i++; const a = e.len[e.d0 + i - 1], b = e.len[e.d0 + i]; return e.dh[i - 1] + (e.dh[i] - e.dh[i - 1]) * clamp((s - a) / (b - a || 1), 0, 1); };
  const w = e.hw + (e.c === 10 ? 1.4 : 1.1), top = e.c === 10 ? C.ballast : C.main;
  for (let i = 0; i < q.length - 1; i++) { const a = q[i], b = q[i + 1]; if (a[2] < s0 - .1 || b[2] > s1 + .1) continue; const A = hAt(a[2]) + .02, B = hAt(b[2]) + .02, P = (p, m, o, y) => [p[0] + m[0] * o, y, p[1] + m[1] * o];
    const S = (o0, o1, y, c) => g.quad(P(a, n[i], o0, A + y), P(a, n[i], o1, A + y), P(b, n[i + 1], o1, B + y), P(b, n[i + 1], o0, B + y), c);
    S(e.hw, -e.hw, 0, top); const raised = A - groundH(a[0], a[1]) > .8 || B - groundH(b[0], b[1]) > .8;
    if (e.c === 10) for (const o of [.74, -.74]) S(o + .05, o - .05, .14, C.rail); else if (e.c < 5 && !e.one && i % 2) S(.08, -.08, .03, C.line);
    else if (e.one && i % 2) { const k = Math.round(2 * e.hw / 3.4); for (let j = 1; j < k; j++) S(-e.hw + 2 * e.hw * j / k + .07, -e.hw + 2 * e.hw * j / k - .07, .03, C.line); }
    for (const sd of [1, -1]) { S(sd > 0 ? w : -e.hw, sd > 0 ? e.hw : -w, .12, C.kerb);
      const W = (y0, y1, o) => g.quad(P(a, n[i], o, A + y0), P(b, n[i + 1], o, B + y0), P(b, n[i + 1], o, B + y1), P(a, n[i], o, A + y1), C.conc);
      if (raised) { W(-1.1, 1, sd * w); W(0, 1, sd * (w - .25)); S(sd > 0 ? w : -w + .25, sd > 0 ? w - .25 : -w, 1, C.conc); } }
    if (raised) S(w, -w, -1.1, C.conc); }
}

const WALLS = ['#8d5a45', '#9c6b52', '#a87d62', '#7c4b3b', '#cdb99a', '#d9d2c3', '#e4e0d6', '#c3c1ba', '#b39a7f', '#8e8f8d'].map(lin), ROOFS = ['#a4553a', '#8f4a35', '#b5654a', '#5c4a42', '#474a4e', '#5f6468', '#3a3c40', '#7a3f31', '#6d6a63'].map(lin), SHOP = ['#c9c6bf', '#b8b2a6', '#d8d5cd', '#a7a9aa'].map(lin), FLATS = ['#b98f74', '#d6d1c7', '#a86f55', '#c7c4be', '#8f918f'].map(lin), SCHOOL = ['#a5694f', '#b98668', '#c9b79c'].map(lin), FROOF = ['#9b9a96', '#b9b8b3', '#83857f', '#a8adb0'].map(lin);
const pick = (a, r) => a[Math.min(a.length - 1, r * a.length | 0)];
const DOORS = ['#7a2f26', '#2f4a3d', '#26364f', '#4b3426', '#d9d6cc', '#303236'].map(lin), TRIM = ['#f0eee6', '#e6dfcd', '#3b3d40', '#cfc7b4'].map(lin), HEDGE = ['#4f7038', '#5d7d3f', '#42602f'].map(lin), AWN = ['#b3262d', '#1f5f8b', '#2d6a43', '#3a3c40', '#d08a1d', '#6a3d6f'].map(lin);
const SHADE = lin('#33363a'), PANEL = lin('#16233f'), GLASS = [.05, .075, .095], CONC = lin('#b5b1a7'), UVW = [[.25, .33], [.75, .33], [.75, .735], [.25, .735]], FLAT0 = [[0, .1], [0, .1], [0, .1], [0, .1]];
const faceOf = (b, dx, dz) => { // the wall of box b that looks along local direction (dx, dz)
  const nx = dx * b.c - dz * b.s, nz = dx * b.s + dz * b.c, e = dx ? b.hx : b.hz, w = dx ? b.hz : b.hx, fx = b.x + nx * e, fz = b.z + nz * e, tx = nz, tz = -nx;
  return { nx, nz, tx, tz, w, ry: Math.atan2(tz, tx), at: (t, o) => [fx + tx * t + nx * o, fz + tz * t + nz * o], p: (t, y, o) => [fx + tx * t + nx * o, y, fz + tz * t + nz * o] };
};
const inBox = (b, x, z, m = 0) => { const dx = x - b.x, dz = z - b.z; return Math.abs(dx * b.c + dz * b.s) < b.hx + m && Math.abs(-dx * b.s + dz * b.c) < b.hz + m; };
function shrub(g, x, z, r, col, seed) { blob(g, x, groundH(x, z) + r * .45, z, r, .85, col, seed); }
function buildHouses(id, grp) {
  const W = [new Geo(true), new Geo(true)], R = new Geo(), S = new Geo(), PV = new Geo(); // walls (brick, boards), roofs, details, driveways
  const wall = (G, ax, az, bx, bz, y0, yf, y1, col, plain) => {
    const L = Math.hypot(bx - ax, bz - az), k = plain || L < 2.6 ? 0 : Math.max(1, Math.round(L / 4.2)), v = Math.max(1, Math.round((y1 - yf) / 3)), u = L / 4.2;
    if (k || L < .5) G.quad([bx, yf, bz], [ax, yf, az], [ax, y1, az], [bx, y1, bz], col, [[0, 0], [k, 0], [k, v], [0, v]]);
    else blank(G, [bx, bz], [ax, az], yf, y1, yf, col);
    if (yf - y0 > .05) blank(G, [bx, bz], [ax, az], y0, yf, yf, col.map(c => c * .82)); };
  // blank wall: tile only the strip of the texture beside the window, so the brickwork still shows
  const blank = (G, a, b, y0, y1, base, col) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 1.02)), P = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], v0 = (y0 - base) / 3, v1 = (y1 - base) / 3; for (let i = 0; i < n; i++) { const p = P(i / n), q = P((i + 1) / n), u = L / n / 4.2; G.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], col, [[0, v0], [u, v0], [u, v1], [0, v1]]); } };
  for (const o of D.houseBy.get(id) || []) {
    const h1 = hash(o.x * 10, o.z * 10), h2 = hash(o.z * 10, o.x * 10), rnd = k => hash(o.x * 10 + k * 31, o.z * 10 - k * 17), wi = Math.min(WALLS.length - 1, h1 * WALLS.length | 0), wc = WALLS[wi], rc = o.rc || pick(ROOFS, h2), trim = pick(TRIM, rnd(1)), shed = o.t === 3, G = W[wi < 4 || wi === 8 ? 0 : 1];
    let lo = 1e9, hi = -1e9; for (const b of o.R) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const h = groundH(b.x + i * b.hx * b.c - j * b.hz * b.s, b.z + i * b.hx * b.s + j * b.hz * b.c); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    const fl = Math.min(hi, lo + 2.2) + .15, two = !shed && o.h > 6, ev = fl + (shed ? 2.4 : two ? 5.6 : 2.9), gable = h2 * 7 % 1 > .68;
    // which way is the street?
    let dir = null, rd = null; if (!shed) { rd = nearestRoad(o.x, o.z); if (rd && rd.d < 70) { let best = -9; for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const v = (d[0] * o.c - d[1] * o.s) * (rd.x - o.x) + (d[0] * o.s + d[1] * o.c) * (rd.z - o.z); if (v > best) { best = v; dir = d; } } } }
    const fi = dir ? (dir[1] === -1 ? 0 : dir[0] === 1 ? 1 : dir[1] === 1 ? 2 : 3) : -1;
    o.R.forEach((b, bi) => {
      const P = (x, z) => [b.x + x * b.c - z * b.s, b.z + x * b.s + z * b.c], k = [P(-b.hx, -b.hz), P(b.hx, -b.hz), P(b.hx, b.hz), P(-b.hx, b.hz)];
      for (let i = 0; i < 4; i++) wall(G, ...k[i], ...k[(i + 1) % 4], lo - .6, fl, ev, wc, i === fi || shed);
      const sw = b.hz > b.hx, ov = shed ? .15 : .55, a = (sw ? b.hz : b.hx) + ov, c = (sw ? b.hx : b.hz) + ov, Q = (x, y, z) => { const p = sw ? P(-z, x) : P(x, z); return [p[0], y, p[1]]; };
      const y = ev - .08, ry = y + c * (shed ? .14 : .44), rx = gable || shed ? a : a - c, e0 = Q(-a, y, -c), e1 = Q(a, y, -c), e2 = Q(a, y, c), e3 = Q(-a, y, c), r0 = Q(-rx, ry, 0), r1 = Q(rx, ry, 0), ec = gable || shed ? wc : rc;
      R.quad(e1, e0, r0, r1, rc); R.quad(e3, e2, r1, r0, rc); R.quad(e2, e1, r1, null, ec); R.quad(e0, e3, r0, null, ec); if (shed) return;
      const dn = (p, d) => [p[0], p[1] - d, p[2]], E = [e0, e1, e2, e3]; for (let i = 0; i < 4; i++) { const p = E[i], q = E[(i + 1) % 4]; S.quad(dn(q, .2), dn(p, .2), p, q, trim); } S.quad(dn(e0, .02), dn(e1, .02), dn(e2, .02), dn(e3, .02), trim);
      if (rx > .8) S.box((r0[0] + r1[0]) / 2, ry - .06, (r0[2] + r1[2]) / 2, rx * 2, .14, .26, rc.map(v => v * .8), sw ? Math.atan2(b.c, -b.s) : Math.atan2(b.s, b.c));
      // solar panels on whichever long slope faces north
      if (bi === 0 && rnd(2) < .36 && c > 3 && rx > 1.6) { const A = [e0, e1, r1, r0], B = [e2, e3, r0, r1], mid = p => (p[0][2] + p[1][2]) / 2 - (p[2][2] + p[3][2]) / 2, F = mid(A) < mid(B) ? A : B, L = (p, q, t) => p.map((v, i) => v + (q[i] - v) * t), rows = 2, n = Math.min(6, Math.floor(rx * 2 / 1.15));
        for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) { const pt = (u, v) => { const ridge = L(F[3], F[2], u), foot = [ridge[0] + (F[0][0] + F[1][0] - F[2][0] - F[3][0]) / 2, F[0][1], ridge[2] + (F[0][2] + F[1][2] - F[2][2] - F[3][2]) / 2], q = L(ridge, foot, v); q[1] += .09; return q; }, u0 = (i + .04) / n, u1 = (i + .96) / n, v0 = .16 + j * .34, v1 = v0 + .32; S.quad(pt(u1, v1), pt(u0, v1), pt(u0, v0), pt(u1, v0), PANEL); } }
      if (bi === 0 && wi < 5 && rnd(3) < .4) { const q = Q(a * .45, 0, c * .4); S.box(q[0], ev, q[2], .75, ry - ev + .75, .6, wc.map(v => v * .9), Math.atan2(b.s, b.c)); S.box(q[0], ry + .75, q[2], .9, .12, .75, CONC, Math.atan2(b.s, b.c)); }
    });
    if (!dir) continue;
    // the street front: split every visible stretch of wall into bays
    const bays = []; o.R.forEach(b => { const f = faceOf(b, ...dir), n = Math.max(1, Math.round(f.w * 2 / 3.3)); for (let i = 0; i < n; i++) { const t = -f.w + f.w * 2 * (i + .5) / n, q = f.at(t, .5); if (!o.R.some(r => r !== b && inBox(r, ...q, .3))) bays.push({ f, t, w: f.w * 2 / n, i, n }); } });
    if (!bays.length) continue; const f0 = bays[0].f; bays.forEach(b => { const q = b.f.at(b.t, 0); b.g = q[0] * f0.tx + q[1] * f0.tz; }); bays.sort((a, b) => a.g - b.g); if (rnd(4) < .5) bays.reverse();
    const dbl = bays.length > 3 && bays[0].f === bays[1].f, gar = bays.length > 2 && rnd(5) < .85, gb = gar ? (dbl ? 2 : 1) : 0, door = Math.min(bays.length - 1, gb + (rnd(6) < .5 || bays.length < gb + 3 ? 0 : 1)), gc = pick(TRIM, rnd(7)), sg = Math.sign(bays[bays.length - 1].g - bays[0].g) || 1;
    if (gar) { const b = bays[0], f = b.f, t = dbl ? (b.t + bays[1].t) / 2 : b.t, w = Math.min(dbl ? 2.5 : 1.35, (dbl ? b.w * 2 : b.w) / 2 - .12), y = Math.max(fl - .5, Math.min(fl, groundH(...f.at(t, 1)) + .05));
      for (let i = 0; i < 4; i++) S.quad(f.p(t - w, y + i * .56, .05), f.p(t + w, y + i * .56, .05), f.p(t + w, y + i * .56 + .52, .05), f.p(t - w, y + i * .56 + .52, .05), gc.map(v => v * (.9 + i * .03))); S.quad(f.p(t - w - .1, y, .03), f.p(t + w + .1, y, .03), f.p(t + w + .1, y + 2.34, .03), f.p(t - w - .1, y + 2.34, .03), SHADE);
      // driveway down to the kerb
      const q = f.at(t, 0), r = nearestRoad(...q), L = r && r.d - r.e.hw; if (r && L > 2 && L < 45) { const ux = (r.x - q[0]) / r.d, uz = (r.z - q[1]) / r.d, n = Math.ceil(L / 3), pts = []; let ok = ux * f.nx + uz * f.nz > .55; for (let i = 0; i <= n; i++) { const s = L * i / n, x = q[0] + ux * s, z = q[1] + uz * s; pts.push([x, z]); if (i && boxGrid.at(x, z).some(k => !o.R.includes(k) && inBox(k, x, z, .8))) ok = false; } if (ok) { ribbon(PV, pts, pts.map(() => [uz, -ux]), w, -w, rnd(8) < .7 ? C.drive : C.kerb); o.drive = [q[0] + ux * L, q[1] + uz * L, ux, uz, w];
          const lx = q[0] + ux * (L - 2.8) - uz * (w + .6), lz = q[1] + uz * (L - 2.8) + ux * (w + .6), ly = groundH(lx, lz); S.box(lx, ly, lz, .34, 1.05, .34, wc, Math.atan2(uz, ux)); S.box(lx, ly + .72, lz, .4, .1, .22, SHADE, Math.atan2(uz, ux)); } } }
    bays.forEach((b, i) => { const f = b.f, front = rnd(20 + i);
      if (two || i >= gb) { const lev = []; if (i >= gb && i !== door) lev.push(fl); if (two) lev.push(fl + 2.75); for (const y of lev) { const w = Math.min(b.w / 2 - .25, front < .6 ? 1.25 : .85); if (w > .4) G.quad(f.p(b.t - w, y + .85, .06), f.p(b.t + w, y + .85, .06), f.p(b.t + w, y + 2.3, .06), f.p(b.t - w, y + 2.3, .06), [1, 1, 1], UVW); } }
      if (i > gb && i !== door && rnd(40 + i) < .75) { const q = f.at(b.t + (rnd(50 + i) - .5) * 1.2, 1); shrub(S, q[0], q[1], .55 + rnd(60 + i) * .5, pick(HEDGE, rnd(70 + i)), i + 3); } });
    { const b = bays[door], f = b.f, t = b.t, g = groundH(...f.at(t, 1.4)), dc = pick(DOORS, rnd(9)); S.quad(f.p(t - .56, fl, .04), f.p(t + .56, fl, .04), f.p(t + .56, fl + 2.2, .04), f.p(t - .56, fl + 2.2, .04), trim); S.quad(f.p(t - .46, fl, .07), f.p(t + .46, fl, .07), f.p(t + .46, fl + 2.1, .07), f.p(t - .46, fl + 2.1, .07), dc); S.quad(f.p(t + .1, fl + 1.2, .09), f.p(t + .3, fl + 1.2, .09), f.p(t + .3, fl + 1.95, .09), f.p(t + .1, fl + 1.95, .09), GLASS);
      const same = bays.filter((k, i) => k.f === f && i >= gb), ver = rnd(10) < .4 && same.length > 1, t0 = ver ? Math.min(...same.map(k => k.t - k.w / 2)) + .1 : t - 1.15, t1 = ver ? Math.max(...same.map(k => k.t + k.w / 2)) - .1 : t + 1.15, D1 = ver ? 2 : 1.4, mid = (t0 + t1) / 2, m = f.at(mid, D1 / 2), w = t1 - t0, py = fl + 2.5;
      S.box(m[0], Math.min(g, fl) - .5, m[1], w, fl - Math.min(g, fl) + .48, D1, CONC, f.ry); const lift = .5; R.quad(f.p(t0 - .2, py, D1 + .2), f.p(t1 + .2, py, D1 + .2), f.p(t1 + .2, py + lift, 0), f.p(t0 - .2, py + lift, 0), rc); S.quad(f.p(t0 - .2, py - .16, D1 + .2), f.p(t1 + .2, py - .16, D1 + .2), f.p(t1 + .2, py, D1 + .2), f.p(t0 - .2, py, D1 + .2), trim);
      const n = ver ? Math.max(2, Math.round(w / 2.8)) : 2; for (let i = 0; i < n; i++) { const q = f.at(t0 + .1 + (w - .2) * i / (n - 1), D1 - .05); S.box(q[0], fl - .05, q[1], .13, 2.5, .13, trim, f.ry); if (ver && i && rnd(11) < .5) { const u = t0 + .1 + (w - .2) * (i - .5) / (n - 1); if (Math.abs(u - t) > .9) { const v = f.at(u, D1 - .05); S.box(v[0], fl + .75, v[1], (w - .2) / (n - 1), .08, .07, trim, f.ry); S.box(v[0], fl + .1, v[1], (w - .2) / (n - 1), .06, .05, trim, f.ry); } } }
      for (let k = 1, hgt = fl - g; hgt > .2 && k < 6; k++, hgt -= .19) { const q = f.at(t, D1 + k * .3 - .15); S.box(q[0], g - .3, q[1], 1.5, hgt - .19 + .3, .3, CONC, f.ry); } }
    // hedge, low wall, or picket fence along the front
    const style = rnd(12); if (style < .58 && rd.d - rd.e.hw > 8) { const f = f0, off = rd.d - rd.e.hw - 3.4, gs = bays.map(b => b.g), span = Math.max(...gs) - Math.min(...gs) + bays[0].w + 1.5, n = Math.round(span / 1.5), t00 = bays[0].t - bays[0].g, mc = (Math.max(...gs) + Math.min(...gs)) / 2, hc = pick(HEDGE, rnd(13)), dirx = rd.dx, dirz = rd.dz, dl = Math.hypot(dirx, dirz) || 1, ux = dirx / dl, uz = dirz / dl, nx = (o.x - rd.x) / (rd.d || 1), nz = (o.z - rd.z) / (rd.d || 1), bx = rd.x + nx * (rd.e.hw + 3.6), bz = rd.z + nz * (rd.e.hw + 3.6);
      for (let i = 0; i < n; i++) { const t = (i + .5) / n * span - span / 2, x = bx + ux * t, z = bz + uz * t; const dv = o.drive; if (dv && Math.abs((x - dv[0]) * dv[3] - (z - dv[1]) * dv[2]) < dv[4] + 1.1) continue; const cl = classAt(x, z); if (cl === 12 || cl === 6 || boxGrid.at(x, z).some(k => inBox(k, x, z, .5))) continue; const y = groundH(x, z), ry = Math.atan2(uz, ux), L = span / n;
        if (style < .28) S.box(x, y - .3, z, L + .02, 1.2 + hash(i, o.x) * .12, .75, hc.map(v => v * (.9 + hash(i, o.z) * .2)), ry); else if (style < .43) { S.box(x, y - .4, z, L + .02, 1.05, .22, wc, ry); S.box(x, y + .65, z, L + .02, .08, .3, CONC, ry); } else { for (let k = 0; k < 5; k++) { const u = (k + .5) / 5 * L - L / 2; S.box(x + ux * u, y, z + uz * u, .1, .95, .04, trim, ry); } S.box(x, y + .3, z, L, .07, .05, trim, ry); S.box(x, y + .7, z, L, .07, .05, trim, ry); } } }
  }
  for (const o of D.blockBy.get(id) || []) {
    const r = hash(o.p[0][0] * 10, o.p[0][1] * 10), wc = pick([SHOP, FLATS, SCHOOL][o.t], r), hs = o.p.map(q => groundH(...q)), lo = Math.min(...hs), hi = Math.max(...hs), fl = Math.min(hi, lo + 3) + .1, y1 = fl + Math.max(3.4, o.h), n = o.p.length, big = o.t === 0 && o.p.reduce((s, q, i) => s + Math.hypot(q[0] - o.p[(i + 1) % n][0], q[1] - o.p[(i + 1) % n][1]), 0) > 170, rf = o.rc || pick(FROOF, r * 5 % 1), G = W[o.t === 0 || (o.t === 1 && r > .6) ? 1 : 0];
    const road = nearestRoad(...o.p[0]);
    o.p.forEach((q, i) => { const e = o.p[(i + 1) % n], L = Math.hypot(e[0] - q[0], e[1] - q[1]); wall(G, ...q, ...e, lo - .6, fl, y1, wc, big); if (L < 1) return;
      const tx = (q[0] - e[0]) / L, tz = (q[1] - e[1]) / L, nx = -tz, nz = tx, ry = Math.atan2(tz, tx), P = (t, y, k) => [e[0] + tx * t + nx * k, y, e[1] + tz * t + nz * k], m = P(L / 2, 0, 0); S.box(m[0], y1 - .32, m[2], L + .16, .42, .3, wc.map(v => v * .72), ry); // parapet
      if (L < 5) return; const rr = nearestRoad(m[0], m[2], e => e.c < 9 && !e.drv, 58), faces = rr && ((rr.x - m[0]) * nx + (rr.z - m[2]) * nz) / (rr.d || 1) > .5;
      if (o.t === 0 && faces) { const gy = Math.max(lo, Math.min(groundH(m[0] + nx, m[2] + nz) + .1, y1 - 3.4)), k = Math.max(1, Math.round(L / 5.5)), w = L / k; for (let j = 0; j < k; j++) { const c = pick(AWN, hash(o.p[0][0] * 10 + j * 13, i)), a = j * w + .2, b = (j + 1) * w - .2; S.quad(P(a, gy + .35, .05), P(b, gy + .35, .05), P(b, gy + 2.5, .05), P(a, gy + 2.5, .05), GLASS); const mu = P((a + b) / 2, 0, .08); S.box(mu[0], gy + .35, mu[2], .07, 2.15, .08, SHADE, ry); const d = P(b - .7, 0, .08); S.box(d[0], gy, d[2], 1, 2.3, .06, [.12, .15, .17], ry); S.quad(P(a, gy + 2.75, .08), P(b, gy + 2.75, .08), P(b, gy + 3.35, .08), P(a, gy + 3.35, .08), c); } if (w * k > 5) { const q = P(L / 2, 0, .95); S.box(q[0], gy + 2.55, q[2], L - .3, .14, 1.8, SHADE, ry); } }
      if (o.t === 1) { const v = Math.max(1, Math.round((y1 - fl) / 3)), sh = (y1 - fl) / v, k = Math.max(1, Math.round(L / 4.2)), w = L / k; for (let j = 0; j < k; j += 2) for (let s = 1; s < v; s++) { const q = P((j + .5) * w, 0, .65), y = fl + s * sh, bw = Math.min(3.2, w - .4); S.box(q[0], y - .05, q[2], bw, .14, 1.3, CONC, ry); const u = P((j + .5) * w, 0, 1.26); S.box(u[0], y + .09, u[2], bw, .95, .05, r > .5 ? [.32, .37, .4] : wc, ry); } } });
    const b = o.p.map(q => R.v(q[0], y1 - .3, q[1], [0, 1, 0], rf));
    for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(o.p.map(q => new THREE.Vector2(...q)), [])) { const p = o.p, cr = (p[j][0] - p[i][0]) * (p[k][1] - p[i][1]) - (p[j][1] - p[i][1]) * (p[k][0] - p[i][0]); cr > 0 ? R.i.push(b[i], b[k], b[j]) : R.i.push(b[i], b[j], b[k]); }
  }
  for (const [g, m] of [[W[0], M.brick], [W[1], M.wall], [R, M.roof], [S, M.solid]]) if (g.i.length) { const o = new THREE.Mesh(g.done(), m); o.castShadow = o.receiveShadow = true; grp.add(o); }
  if (PV.i.length) { const m = new THREE.Mesh(PV.done(), M.paint); m.renderOrder = -7.5; m.receiveShadow = true; grp.add(m); }
}

/* ---------- repeated things ---------- */
let T = {};
function blob(g, x, y, z, r, sy, col, seed) { const b = new THREE.IcosahedronGeometry(1, 0), p = b.attributes.position, k = g.p.length / 3; for (let i = 0; i < p.count; i++) { const X = p.getX(i), Y = p.getY(i), Z = p.getZ(i), j = .82 + hash(Math.round(X * 50) + seed * 99, Math.round(Y * 50) * 77 + Math.round(Z * 50)) * .36, sh = .72 + .28 * (Y * .5 + .5); g.v(x + X * r * j, y + Y * r * sy * j, z + Z * r * j, [X, Y, Z], col.map(c => c * sh)); g.i.push(k + i); } }
function trunk(g, h, r, col, lean = 0) { const k = 5; for (let i = 0; i < k; i++) { const a = i / k * 6.283, b = (i + 1) / k * 6.283; g.quad([Math.cos(b) * r, -1, Math.sin(b) * r], [Math.cos(a) * r, -1, Math.sin(a) * r], [lean + Math.cos(a) * r * .5, h, Math.sin(a) * r * .5], [lean + Math.cos(b) * r * .5, h, Math.sin(b) * r * .5], col); } }
function makeThings() {
  const gumL = lin('#6d8054'), gumT = lin('#cfc4b2'), lf = lin('#5d8444'), bark = lin('#6b5847'), jac = lin('#8f7bc4'), G = f => { const g = new Geo(); f(g); return g.done(); };
  T.tree = [ // near, far
    [G(g => { trunk(g, 9, .32, gumT, .6); blob(g, .8, 11, .3, 2.7, .72, gumL, 1); blob(g, -1.6, 9.3, -.9, 2.1, .66, gumL, 2); blob(g, 2.2, 8.7, -1.1, 1.8, .66, gumL, 3); blob(g, -.4, 9.4, 1.9, 1.9, .66, gumL, 4); }), G(g => { trunk(g, 8, .3, gumT); blob(g, .2, 9.8, 0, 3.2, .8, gumL, 1); })],
    [G(g => { trunk(g, 3.4, .22, bark); blob(g, 0, 4.9, 0, 2.5, .85, lf, 5); blob(g, 1.4, 4, .7, 1.7, .8, lf, 6); blob(g, -1.3, 4.2, -.6, 1.7, .8, lf, 7); }), G(g => { trunk(g, 3, .22, bark); blob(g, 0, 4.7, 0, 2.7, .85, lf, 5); })],
    [G(g => { trunk(g, 3.6, .22, bark); blob(g, 0, 5, 0, 2.6, .7, jac, 8); blob(g, 1.7, 4.4, .3, 1.8, .7, jac, 9); blob(g, -1.5, 4.5, -.7, 1.8, .7, jac, 10); }), G(g => { trunk(g, 3, .22, bark); blob(g, 0, 4.8, 0, 2.9, .7, jac, 8); })]];
  const wood = lin('#7b6650'), dk = lin('#3b3d40');
  T.pole = G(g => { trunk(g, 9.4, .17, wood); g.box(0, 8.6, 0, .12, .14, 2.3, wood); g.box(1.1, 7.35, 0, 2, .08, .08, dk); }); T.head = new THREE.BoxGeometry(.75, .12, .28).translate(2.1, 7.32, 0);
  T.bus = G(g => { g.box(0, 0, 0, .08, 2.7, .08, dk); g.box(0, 2, 0, .06, .7, .5, lin('#f2b705')); g.box(0, 2.15, 0, .08, .25, .36, dk); }); T.post = G(g => { g.box(0, 0, 0, .5, 1.15, .5, lin('#c4161c')); });
  T.sig = G(g => { g.box(0, 0, 0, .13, 3.1, .13, lin('#d9d9d4')); g.box(-.02, 2.9, 0, .22, 1.15, .42, lin('#191a1c')); });
  T.cars = [carGeo(0), carGeo(1), carGeo(2)];
}
// Car, pointing along +x. kind 0 hatch, 1 SUV, 2 ute.
const CARS = [{ n: 'Hatch', l: 4.1, w: 1.76, top: 78, acc: 12, grip: 11 }, { n: 'SUV', l: 4.6, w: 1.88, top: 70, acc: 10.5, grip: 9.6 }, { n: 'Ute', l: 5.2, w: 1.9, top: 73, acc: 11.2, grip: 8.6 }];
function carGeo(kind, wheels = true) {
  const { l, w } = CARS[kind], g = new Geo(), a = l / 2, b = w / 2, lift = kind ? .36 : .26, belt = kind ? 1.06 : .9, roof = kind ? 1.74 : 1.45, W = [1, 1, 1], glass = [.035, .05, .065], blk = [.03, .03, .035];
  const loft = (S, col, cap = true) => { for (let i = 0; i < S.length - 1; i++) { const [x0, y0, z0, Y0, Z0] = S[i], [x1, y1, z1, Y1, Z1] = S[i + 1]; // x, bottom y, bottom half width, top y, top half width
      g.quad([x0, y0, z0], [x1, y1, z1], [x1, Y1, Z1], [x0, Y0, Z0], col); g.quad([x1, y1, -z1], [x0, y0, -z0], [x0, Y0, -Z0], [x1, Y1, -Z1], col); g.quad([x0, Y0, Z0], [x1, Y1, Z1], [x1, Y1, -Z1], [x0, Y0, -Z0], cap); }
    const [x0, y0, z0, Y0, Z0] = S[0], [x1, y1, z1, Y1, Z1] = S[S.length - 1]; g.quad([x0, y0, -z0], [x0, y0, z0], [x0, Y0, Z0], [x0, Y0, -Z0], col); g.quad([x1, y1, z1], [x1, y1, -z1], [x1, Y1, -Z1], [x1, Y1, Z1], col); };
  const body = (S, c) => loft(S, c, c);
  body([[-a, lift + .12, b - .12, belt - .08, b - .16], [-a + .18, lift, b - .02, belt, b - .06], [a - 1.15, lift, b, belt - .02, b - .08], [a - .3, lift, b - .04, belt - .16, b - .14], [a, lift + .1, b - .2, belt - .34, b - .28]], W);
  const back = kind === 2 ? -.35 : -a + (kind ? .16 : .28), bt = back + (kind === 2 ? .12 : kind ? .28 : .55), fr = a - (kind ? 1.25 : 1.1), ft = fr - .82, z = b - .12, zt = b - .3;
  // glasshouse then a body-colour roof skin
  g.quad([back, belt - .03, z], [fr, belt - .03, z], [ft, roof - .05, zt], [bt, roof - .05, zt], glass); g.quad([fr, belt - .03, -z], [back, belt - .03, -z], [bt, roof - .05, -zt], [ft, roof - .05, -zt], glass);
  g.quad([fr, belt - .03, z], [fr, belt - .03, -z], [ft, roof - .05, -zt], [ft, roof - .05, zt], glass); g.quad([back, belt - .03, -z], [back, belt - .03, z], [bt, roof - .05, zt], [bt, roof - .05, -zt], glass);
  body([[bt - .04, roof - .07, zt + .02, roof - .02, zt - .04], [ft + .04, roof - .07, zt + .02, roof - .02, zt - .04]], W);
  for (const s of [1, -1]) { const m = (bt + ft) / 2; g.quad(...(s > 0 ? [[m - .07, belt - .02, z + .012], [m + .07, belt - .02, z + .012], [m + .05, roof - .05, zt + .012], [m - .05, roof - .05, zt + .012]] : [[m + .07, belt - .02, -z - .012], [m - .07, belt - .02, -z - .012], [m - .05, roof - .05, -zt - .012], [m + .05, roof - .05, -zt - .012]]), W); g.box(fr - .25, belt, s * (b + .04), .14, .16, .2, W); }
  if (kind === 2) { g.quad([-a + .15, belt + .012, b - .22], [back - .05, belt + .012, b - .22], [back - .05, belt + .012, -b + .22], [-a + .15, belt + .012, -b + .22], blk); }
  g.box(a - .1, lift + .1, 0, .22, .2, w - .5, blk); for (const s of [1, -1]) { g.box(a - .2, belt - .42, s * (b - .36), .3, .15, .34, [1.6, 1.6, 1.45]); g.box(-a + .07, belt - .3, s * (b - .3), .2, .2, .3, [.75, .03, .03]); }
  g.box(-a + .02, lift + .2, 0, .12, .12, .5, [.95, .85, .25]);
  if (wheels) for (const x of [a - .82, -a + .78]) for (const s of [1, -1]) wheel(g, x, s * (b - .1), kind ? .38 : .32);
  return g.done();
}
function wheel(g, x, z, r) { const k = 10, bk = [.025, .025, .028], hub = [.42, .43, .45]; for (let i = 0; i < k; i++) { const a = i / k * 6.2832, b = (i + 1) / k * 6.2832, P = (t, q, R) => [x + Math.cos(t) * R, r + Math.sin(t) * R, z + q]; g.quad(P(a, .12, r), P(a, -.12, r), P(b, -.12, r), P(b, .12, r), bk); for (const s of [1, -1]) { const A = [P(a, .12 * s, r), P(b, .12 * s, r), [x, r, z + .12 * s]], B = [P(a, .13 * s, r * .62), P(b, .13 * s, r * .62), [x, r, z + .13 * s]]; g.quad(...(s > 0 ? A : [A[1], A[0], A[2]]), null, bk); g.quad(...(s > 0 ? B : [B[1], B[0], B[2]]), null, hub); } } }

const PAINT = ['#f1f1ee', '#e8e8e6', '#b9bcc0', '#8b8f94', '#2b2d31', '#1d3557', '#8e1c22', '#3d5a73', '#5d6b52', '#c9c0ae'].map(h => new THREE.Color(h));
const mat4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), scl = new V3(), pos = new V3(), UP = new V3(0, 1, 0);
function instanced(grp, geo, mat, list, shadow, tint) { // list of [x, y, z, yaw, scale, colour?]
  if (!list.length) return; const m = new THREE.InstancedMesh(geo, mat, list.length);
  list.forEach((o, i) => { mat4.compose(pos.set(o[0], o[1], o[2]), quat.setFromAxisAngle(UP, o[3]), scl.setScalar(o[4])); m.setMatrixAt(i, mat4); if (tint) m.setColorAt(i, o[5]); });
  m.castShadow = shadow; m.computeBoundingSphere(); grp.add(m); return m;
}
function treeSpots(cx, cz) {
  const out = [[], [], []], x0 = D.meta.x0 + cx * CELL, z0 = D.meta.z0 + cz * CELL, clear = (x, z, r) => { for (const [i, j] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) { const c = classAt(x + i, z + j); if (c === 12 || c === 13 || c === 10 || c === 6) return false; } return true; };
  const add = (x, z, r, bush) => { const k = bush ? (r < .82 ? 0 : 1) : r < .34 ? 0 : r < .95 ? 1 : 2, s = (bush ? .85 : .7) + hash(x * 10, z * 10) * .75, t = .82 + hash(z * 9, x * 9) * .34; out[k].push([x, groundH(x, z), z, r * 44, s, new THREE.Color(t, t * (.96 + r * .06), t * .95)]); };
  const st = 10.6, n = Math.floor(CELL / st);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const gx = cx * 1000 + i, gz = cz * 1000 + j, x = x0 + (i + .1 + hash(gx, gz) * .8) * st, z = z0 + (j + .1 + hash(gz, gx) * .8) * st, c = classAt(x, z), r = hash(gx + 5, gz + 9), p = [.27, .9, .1, .42, 0, .12][c] || 0;
    if (r < p && clear(x, z, c === 1 ? 2.6 : 3.4)) add(x, z, r / p, c === 1 || c === 3); }
  for (const [k, x, z] of D.pointsBy.get(cx + 100 * cz) || []) if (!k && clear(x, z, 1)) add(x, z, hash(x * 10, z * 10), false);
  return out;
}
function buildThings(id, cx, cz, grp, far) {
  const c = chunks.get(id), t = c.trees ||= treeSpots(cx, cz);
  t.forEach((l, k) => instanced(grp, T.tree[k][far ? 1 : 0], M.leaf, l, !far, true)); if (far) return;
  const poles = [], wires = [], parked = [[], [], []], posts = [], ps = D.pointsBy.get(id) || [], bus = [], mail = [];
  for (const e of new Set((pieces.get(id) || []).map(p => p.e))) {
    if (e.c < 3 || e.c > 6 || e.one || chunkOf(...edgeAt(e, e.L / 2)) !== id) continue; let last = null;
    for (let s = 14; s < e.L - 8; s += 38) { const [x, z, dx, dz] = edgeAt(e, s), o = e.hw + 1.7, px = x + dz * o, pz = z - dx * o, k = classAt(px, pz); if (k === 13 || k === 10 || surfaceH(x, z, 1e9) > groundH(x, z) + .5) { last = null; continue; }
      const y = groundH(px, pz), yaw = Math.atan2(-dx, -dz); poles.push([px, y, pz, yaw, 1]); posts.push([px, pz, .25]); // arm points over the road
      if (last) for (const q of [-1, 0, 1]) { const A = [last[0] + last[3] * q, last[1] + 8.8, last[2] - last[4] * q], B = [px + dz * q, y + 8.8, pz - dx * q], m = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - .7, (A[2] + B[2]) / 2]; wires.push(...A, ...m, ...m, ...B); }
      last = [px, y, pz, dz, dx]; }
    if (e.c === 6) for (let s = 20; s < e.L - 18; s += 8) for (const sd of [1, -1]) { const r = hash(e.id * 7 + sd, s); if (r > .14) continue; const [x, z, dx, dz] = edgeAt(e, s), o = (e.hw - .25) * sd, px = x + dz * o, pz = z - dx * o; if (e.sig.length) continue; const K = r < .06 ? 0 : r < .11 ? 1 : 2; parked[K].push([px, groundH(px, pz) + .03, pz, Math.atan2(-dz * sd, dx * sd), 1, pick(PAINT, r * 71 % 1)]); posts.push([px + dx * 1.2, pz + dz * 1.2, .95], [px - dx * 1.2, pz - dz * 1.2, .95]); }
  }
  for (const [k, x, z] of ps) if (k) { const n = nearestRoad(x, z), yaw = n ? Math.atan2(-n.dx, -n.dz) : 0; let X = x, Z = z; if (n && n.d < n.e.hw + 1) { const l = Math.hypot(x - n.x, z - n.z) || 1, o = n.e.hw + 1.2; X = n.x + (x - n.x) / l * o; Z = n.z + (z - n.z) / l * o; } (k === 1 ? bus : mail).push([X, groundH(X, Z), Z, yaw + 1.57, 1]); posts.push([X, Z, .2]); }
  for (const k of [0, 1, 2]) for (const o of t[k]) posts.push([o[0], o[2], .35 * o[4]]);
  instanced(grp, T.pole, M.solid, poles, true); instanced(grp, T.head, M.lamp, poles, false); instanced(grp, T.bus, M.solid, bus, true); instanced(grp, T.post, M.solid, mail, true);
  parked.forEach((l, k) => instanced(grp, T.cars[k], M.car, l, true, true));
  if (wires.length) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3)); grp.add(new THREE.LineSegments(g, M.wire)); }
  c.posts = new Grid(20); for (const p of posts) c.posts.add(p[0] - 2, p[1] - 2, p[0] + 2, p[1] + 2, p);
}

/* ---------- chunks ---------- */
const chunks = new Map(), scene = new THREE.Scene();
function terrainMesh(cx, cz, step) {
  const m = D.meta, k = CELL / m.g / step, g = new THREE.BufferGeometry(), P = [], N = [], I = [], h = (i, j) => D.H[clamp(j, 0, m.h - 1) * m.w + clamp(i, 0, m.w - 1)];
  const put = (i, j, d) => { const a = Math.min(cx * 32 + i * step, m.w - 1), b = Math.min(cz * 32 + j * step, m.h - 1), n = [h(a - 1, b) - h(a + 1, b), 2 * m.g, h(a, b - 1) - h(a, b + 1)], l = Math.hypot(...n); P.push(m.x0 + a * m.g, h(a, b) - d, m.z0 + b * m.g); N.push(n[0] / l, n[1] / l, n[2] / l); };
  for (let j = 0; j <= k; j++) for (let i = 0; i <= k; i++) put(i, j, 0);
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const a = j * (k + 1) + i, b = a + k + 1; I.push(a, b, a + 1, a + 1, b, b + 1); }
  const skirt = (f, flip) => { const s = P.length / 3; for (let i = 0; i <= k; i++) { put(...f(i), 0); put(...f(i), 12); if (i) { const q = s + i * 2; flip ? I.push(q - 2, q, q - 1, q, q + 1, q - 1) : I.push(q - 2, q - 1, q, q, q - 1, q + 1); } } };
  skirt(i => [i, 0], true); skirt(i => [i, k], false); skirt(i => [0, i], false); skirt(i => [k, i], true);
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setIndex(I);
  const o = new THREE.Mesh(g, M.ground); o.renderOrder = -10; o.receiveShadow = step === 1; return o;
}
const drop = (g, keep) => { if (!g) return; scene.remove(g); g.traverse(o => { if (o.geometry && !o.isInstancedMesh) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }); };
const Q = { near: 1, mid: 3, far: 9 };
function wanted(x, z) {
  const m = D.meta, X = (x - m.x0) / CELL, Z = (z - m.z0) / CELL, nx = Math.ceil((m.w - 1) / 32), nz = Math.ceil((m.h - 1) / 32), jobs = [];
  for (let i = Math.max(0, Math.floor(X - Q.far)); i <= Math.min(nx - 1, X + Q.far); i++) for (let j = Math.max(0, Math.floor(Z - Q.far)); j <= Math.min(nz - 1, Z + Q.far); j++) {
    const d = Math.hypot(Math.max(Math.abs(i + .5 - X) - .5, 0), Math.max(Math.abs(j + .5 - Z) - .5, 0)), id = i + 100 * j; let c = chunks.get(id); if (!c) chunks.set(id, c = { i, j, id }); c.d = d;
    if (!c.low) jobs.push([d + 20, () => { scene.add(c.low = terrainMesh(i, j, 4)); c.low.visible = !c.hi; }]);
    if (d < Q.mid && !c.hi) jobs.push([d * 2, () => { const g = new THREE.Group(); g.add(terrainMesh(i, j, 1)); buildRoads(id, g); scene.add(c.hi = g); if (c.low) c.low.visible = false; }]);
    if (d < Q.mid && !c.hs) jobs.push([d * 2 + 1, () => { const g = new THREE.Group(); buildHouses(id, g); scene.add(c.hs = g); }]);
    const lod = d < Q.near ? 2 : d < Q.mid + 1 ? 1 : 0; if (lod && c.lod !== lod && !(c.lod === 2 && d < Q.near + .25)) jobs.push([d * 2 + (c.lod ? .5 : 1.5), () => { const g = new THREE.Group(), old = c.th; buildThings(id, i, j, g, lod === 1); c.lod = lod; scene.add(c.th = g); drop(old); }]);
  }
  return jobs.sort((a, b) => a[0] - b[0]);
}
function streamChunks(x, z, budget) {
  const t = performance.now(), jobs = wanted(x, z); let n = 0; for (const j of jobs) { j[1](); n++; if (performance.now() - t > budget) break; }
  for (const [id, c] of chunks) { const X = (x - D.meta.x0) / CELL, Z = (z - D.meta.z0) / CELL, d = Math.hypot(c.i + .5 - X, c.j + .5 - Z); if (d > Q.mid + 1.6 && c.hi) { drop(c.hi); drop(c.hs); c.hi = c.hs = null; if (c.low) c.low.visible = true; } if (d > Q.mid + 2.6 && c.th) { drop(c.th); c.th = c.trees = c.posts = null; c.lod = 0; } if (d > Q.far + 2) { drop(c.low); chunks.delete(id); } }
  return jobs.length - n;
}
