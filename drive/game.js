/* The game: car, camera, traffic, trains, lights, route finding, map, and controls. */
{
const $ = id => document.getElementById(id), store = { get(k) { try { return localStorage.getItem('drive-' + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem('drive-' + k, v); } catch {} } };
const coarse = matchMedia('(pointer:coarse)').matches; document.body.classList.toggle('touch', coarse);
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
let pr = Math.min(devicePixelRatio, coarse ? 1.5 : 2);
const cam = new THREE.PerspectiveCamera(62, 1, .3, 3400);
const size = () => { renderer.setPixelRatio(pr); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = cam.aspect < 1 ? 74 : 60; cam.updateProjectionMatrix(); if (mapOpen) drawMap(); };

/* ---------- sky and light ---------- */
const sun = new THREE.DirectionalLight(0xffffff, 3), hemi = new THREE.HemisphereLight(0xffffff, 0x667744, 1.8), head = new THREE.SpotLight(0xfff0d0, 0, 75, .5, .55, 1.1);
sun.castShadow = true; sun.shadow.mapSize.set(coarse ? 1024 : 2048, coarse ? 1024 : 2048); Object.assign(sun.shadow.camera, { left: -85, right: 85, top: 85, bottom: -85, near: 10, far: 420 }); sun.shadow.bias = -.0006; sun.shadow.normalBias = .05;
scene.add(sun, sun.target, hemi, head, head.target); scene.fog = new THREE.Fog(0xffffff, 500, 2900);
const sky = new THREE.Mesh(new THREE.SphereGeometry(3200, 24, 16), new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { a: { value: new THREE.Color() }, b: { value: new THREE.Color() }, s: { value: new V3() }, g: { value: new THREE.Color() } },
  vertexShader: 'varying vec3 v;void main(){v=normalize(position);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'varying vec3 v;uniform vec3 a,b,s,g;void main(){vec3 n=normalize(v);float d=max(dot(n,s),0.);vec3 c=mix(b,a,pow(clamp(n.y*1.5,0.,1.),.6));c+=g*(pow(d,8.)*.28+smoothstep(.9994,.9998,d)*2.);gl_FragColor=vec4(c,1.);\n#include <colorspace_fragment>\n}' }));
sky.renderOrder = -20; sky.frustumCulled = false; scene.add(sky);
const TIMES = [ // name, zenith, horizon, sun colour, sun power, sky power, direction, night
  ['Day', '#3f86cf', '#c4dcec', '#fff3dd', 3.4, 2, [.5, .78, .38], 0], ['Sunset', '#5a6fa8', '#f2b48a', '#ffb070', 2.7, 1.5, [-.86, .3, .28], .35], ['Night', '#070c1c', '#1c2740', '#8fa8e0', .5, .62, [.4, .7, -.5], 1]];
let time = 0;
function setTime(i) { time = i % 3; const [n, a, b, c, p, h, d, nt] = TIMES[time]; sky.material.uniforms.a.value.set(a); sky.material.uniforms.b.value.set(b); sky.material.uniforms.g.value.set(c); sky.material.uniforms.s.value.set(...d).normalize(); scene.fog.color.set(b); sun.color.set(c); sun.intensity = p; hemi.intensity = h; hemi.color.set(time === 2 ? '#8ea4d8' : b); hemi.groundColor.set(time === 2 ? '#1a2030' : '#77805c'); sun.userData.d = new V3(...d).normalize(); M.night.value = nt; M.lamp.color.set(nt ? '#ffd9a0' : '#d8d8d0'); head.intensity = nt === 1 ? 260 : nt ? 60 : 0; const tb = $('bTime'); tb.innerHTML = ['<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5V5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3 7 7M17 17l1.7 1.7M18.7 5.3 17 7M7 17l-1.7 1.7"/></svg>', '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18M7 18a5 5 0 0 1 10 0M12 6v3M5 10l2 2M19 10l-2 2"/></svg>', '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/></svg>'][time]; tb.title = n; tb.ariaLabel = `Time: ${n}`; }

/* ---------- the player's car ---------- */
const me = { x: 0, z: 0, y: 0, h: 0, vx: 0, vz: 0, vy: 0, steer: 0, pitch: 0, roll: 0, air: 0, spin: 0, yaw: 0, kind: +(store.get('kind') || 0), paint: +(store.get('paint') || 6), g: new THREE.Group() };
scene.add(me.g);
function buildCar() {
  me.g.clear(); const S = CARS[me.kind], mat = M.car.clone(); mat.color.copy(PAINT[me.paint]); const b = new THREE.Mesh(carGeo(me.kind, false), mat); b.castShadow = true; me.body = new THREE.Group(); me.body.add(b); me.g.add(me.body);
  const r = me.kind ? .38 : .32, wg = new Geo(); wheel(wg, 0, 0, r); const geo = wg.done(); geo.translate(0, -r, 0); me.wheels = [];
  for (const [x, f] of [[S.l / 2 - .82, 1], [-S.l / 2 + .78, 0]]) for (const s of [1, -1]) { const p = new THREE.Group(), w = new THREE.Mesh(geo, M.car); w.castShadow = true; p.position.set(x, r, s * (S.w / 2 - .1)); p.add(w); me.g.add(p); me.wheels.push({ p, w, f, r }); }
  me.brakes = new THREE.Group(); for (const z of [1, -1]) { const m = new THREE.Mesh(new THREE.BoxGeometry(.06, .2, .32), new THREE.MeshBasicMaterial({ color: 0xff2010 })); m.position.set(-S.l / 2 - .05, (me.kind ? 1.06 : .9) - .2, z * (S.w / 2 - .3)); me.brakes.add(m); }
  me.body.add(me.brakes);
}
const keys = {}, touch = { steer: 0, go: 0, stop: 0 };
const look = { yaw: 0, pitch: 0, zoom: 1, hold: 0, idle: 9 };
let state = 'menu', camMode = 1, camYaw = 0, paused = false, sound = store.get('sound') !== '0';
function placeAt(x, z, faceTo, ok = e => e.c > 0 && e.c < 8) {
  const n = nearestRoad(x, z, ok); let dx = n.dx, dz = n.dz; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
  if (!n.e.one && faceTo && (faceTo.x - n.x) * dx + (faceTo.z - n.z) * dz < 0) { dx = -dx; dz = -dz; }
  const o = n.e.one ? 0 : n.e.hw * .45; me.x = n.x + dz * o; me.z = n.z - dx * o; me.y = surfaceH(me.x, me.z, 1e9); me.h = Math.atan2(dz, dx); camYaw = me.h; me.vx = me.vz = me.vy = me.yaw = 0; cars.forEach(c => { if (Math.hypot(c.x - me.x, c.z - me.z) < 14) c.dead = true; }); cam.userData.snap = true;
}
const hitPoly = (p, x, z, r) => { // push a circle out of a polygon
  let bd = 1e9, bx = 0, bz = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dz = b[1] - a[1], t = clamp(((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1), qx = a[0] + dx * t, qz = a[1] + dz * t, d = Math.hypot(x - qx, z - qz); if (d < bd) { bd = d; bx = qx; bz = qz; } }
  const ins = inPoly(p, x, z); if (!ins && bd >= r) return null; let nx = x - bx, nz = z - bz; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l; return ins ? [-nx, -nz, bd + r] : [nx, nz, r - bd];
};
function solid(x, z, r) { // first thing a circle touches: [normal x, normal z, depth]
  for (const b of boxGrid.at(x, z)) { const dx = x - b.x, dz = z - b.z, lx = dx * b.c + dz * b.s, lz = -dx * b.s + dz * b.c, ox = Math.abs(lx) - b.hx, oz = Math.abs(lz) - b.hz; if (ox > r || oz > r) continue;
    let nx, nz, d; if (ox > 0 && oz > 0) { const l = Math.hypot(ox, oz); if (l > r) continue; nx = Math.sign(lx) * ox / l; nz = Math.sign(lz) * oz / l; d = r - l; } else if (ox > oz) { nx = Math.sign(lx); nz = 0; d = r - ox; } else { nx = 0; nz = Math.sign(lz); d = r - oz; }
    return [nx * b.c - nz * b.s, nx * b.s + nz * b.c, d]; }
  for (const o of polyGrid.at(x, z)) { const h = hitPoly(o.p, x, z, r); if (h) return h; }
  const c = chunks.get(chunkOf(x, z)); if (c && c.posts) for (const p of c.posts.at(x, z)) { const dx = x - p[0], dz = z - p[1], d = Math.hypot(dx, dz), R = r + p[2]; if (d < R) return [dx / (d || 1), dz / (d || 1), R - d]; }
  return null;
}
let bump = 0;
function knock(n, f = 1) { me.x += n[0] * n[2]; me.z += n[1] * n[2]; const v = me.vx * n[0] + me.vz * n[1]; if (v < 0) { me.vx -= n[0] * v * 1.3 * f; me.vz -= n[1] * v * 1.3 * f; const k = Math.min(1, -v / 12); me.vx *= 1 - k * .3; me.vz *= 1 - k * .3; if (-v > 1.5) { bump = Math.max(bump, Math.min(1, -v / 14)); thud(-v); } } }
function drive(dt) {
  const S = CARS[me.kind], pad = [...(navigator.getGamepads?.() || [])].find(Boolean), live = state !== 'menu' && !mapOpen && !(race.on && race.cd > 0);
  let go = 0, stop = 0, st = 0, hb = false;
  if (live) { go = keys.KeyW || keys.ArrowUp ? 1 : touch.go; stop = keys.KeyS || keys.ArrowDown ? 1 : touch.stop; st = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) || touch.steer; hb = !!keys.Space;
    if (pad) { go = Math.max(go, pad.buttons[7]?.value || 0); stop = Math.max(stop, pad.buttons[6]?.value || 0); if (Math.abs(pad.axes[0]) > .12) st = pad.axes[0]; hb ||= !!pad.buttons[0]?.pressed; } } else stop = 1;
  let c = Math.cos(me.h), s = Math.sin(me.h), f = me.vx * c + me.vz * s, lat = -me.vx * s + me.vz * c; const sp = Math.abs(f), k = classAt(me.x, me.z);
  const paved = me.deck || k === 12 || k === 6 || k === 10 || k === 11 || k === 13, soft = paved ? 0 : k === 1 || k === 7 ? 1 : .45; me.soft = soft;
  if (!me.air) {
    let a = 0; const top = S.top * (1 - soft * .55);
    if (go) a += f < -.5 ? 11 * go : S.acc * go * Math.max(0, 1 - (sp / top) ** 1.7);
    if (stop) { if (f > .4) a -= 17 * stop; else if (live) a -= 4 * stop * Math.max(0, 1 + f / 9); }
    a -= Math.sign(f) * Math.min(sp / dt, (.35 + sp * .012 + sp * sp * .0002 + soft * (1 + sp * .16) + (hb ? 7 : 0) + (go || stop ? 0 : .5)));
    const e = 1.6, hF = surfaceH(me.x + c * e, me.z + s * e, me.y + .6), hB = surfaceH(me.x - c * e, me.z - s * e, me.y + .6); if (sp > .4 || go || (live && stop && f < .4)) a -= 9.8 * .55 * clamp((hF - hB) / (2 * e), -.35, .35);
    f += a * dt; if (!live && sp < .5) f = 0; if (stop && !go && !live) f *= Math.exp(-3 * dt);
    lat *= Math.exp(-(hb ? 1.5 : S.grip * (1 - soft * .5)) * dt);
  }
  const lim = .66 / (1 + (sp / 15) ** 1.3); me.steer += (st * lim - me.steer) * Math.min(1, dt * (st ? 9 : 13));
  const yr = clamp(f * Math.tan(me.steer) / 2.65, -1.75, 1.75) * (sp > 1 ? Math.min(1, (hb ? 30 : 23) / (sp * Math.abs(f * Math.tan(me.steer) / 2.65) + .001)) : 1); me.yaw += (yr - me.yaw) * Math.min(1, dt * 12); if (!me.air) me.h += me.yaw * dt;
  c = Math.cos(me.h); s = Math.sin(me.h); me.vx = f * c - lat * s; me.vz = f * s + lat * c; me.f = f; me.lat = lat; me.go = go; me.stop = stop && f > .3; me.x += me.vx * dt; me.z += me.vz * dt;
  // things in the way
  for (const o of [S.l / 2 - .85, 0, -S.l / 2 + .85]) { const n = solid(me.x + c * o, me.z + s * o, .92); if (n && !me.deck) knock(n); }
  const m = D.meta, E = 30, ox = me.x < m.x0 + E ? m.x0 + E - me.x : me.x > m.x1 - E ? m.x1 - E - me.x : 0, oz = me.z < m.z0 + E ? m.z0 + E - me.z : me.z > m.z1 - E ? m.z1 - E - me.z : 0; if (ox) knock([Math.sign(ox), 0, Math.abs(ox)]), toast('Edge of the map'); if (oz) knock([0, Math.sign(oz), Math.abs(oz)]), toast('Edge of the map');
  let h = surfaceH(me.x, me.z, me.y + .3); const d = deckHit.on; me.deck = d;
  if (d && h - groundH(me.x, me.z) > 1.1 && Math.abs(deckHit.lat) > d.e.hw - .75) { const sg = Math.sign(deckHit.lat); knock([-deckHit.nx * sg, -deckHit.nz * sg, Math.abs(deckHit.lat) - d.e.hw + .75]); }
  me.vy -= 13 * dt; const ny = me.y + me.vy * dt; if (ny <= h + .14) { if (me.air && me.vy < -4) thud(-me.vy * .7); me.vy = clamp((h - me.y) / dt, -8, 7); me.y = h; me.air = 0; } else { me.y = ny; me.air += dt; }
  const w = S.l / 2 - .8, b = S.w / 2, H = (a, q) => surfaceH(me.x + c * a - s * q, me.z + s * a + c * q, me.y + .6);
  if (!me.air) { const p = Math.atan2(H(w, 0) - H(-w, 0), 2 * w), r = Math.atan2(H(0, b) - H(0, -b), 2 * b), t = Math.min(1, dt * 14); me.pitch += (clamp(p, -.6, .6) - me.pitch) * t; me.roll += (clamp(r, -.5, .5) - me.roll) * t; }
  me.g.position.set(me.x, me.y + .03, me.z); me.g.rotation.set(0, 0, 0); me.g.rotateY(-me.h); me.g.rotateZ(me.pitch); me.g.rotateX(-me.roll);
  me.body.rotation.x += (clamp(me.yaw * f * .008, -.07, .07) - me.body.rotation.x) * Math.min(1, dt * 6); me.body.rotation.z += (clamp((go - (me.stop ? 1.6 : 0)) * .012, -.03, .02) - me.body.rotation.z) * Math.min(1, dt * 6);
  me.spin -= f * dt / me.wheels[0].r; for (const q of me.wheels) { q.p.rotation.y = q.f ? -me.steer : 0; q.w.rotation.z = me.spin; } me.brakes.visible = !!me.stop || time === 2;
  head.position.set(me.x + c * 1.8, me.y + 1.1, me.z + s * 1.8); head.target.position.set(me.x + c * 22, me.y + 22 * Math.sin(me.pitch) - .4, me.z + s * 22);
}

/* ---------- traffic lights ---------- */
let sigPole, sigLamp, clock = 0; const sigs = [], lampC = [['#ff2a1a', '#ffae1a', '#25e07a'], ['#2a0a08', '#2a1c06', '#06240f']].map(a => a.map(c => new THREE.Color(c)));
const light = (g, ph) => { const t = (clock + g * 7.3) % 26, u = ph ? t - 13 : t; return u >= 0 && u < 10 ? 2 : u >= 10 && u < 12 ? 1 : 0; }; // 0 red, 1 amber, 2 green
function makeSignals() {
  const seen = new Set(); for (const e of edges) for (const q of e.sig) { const [x, z, ax, az] = edgeAt(e, q.s), dx = ax * q.dir, dz = az * q.dir, o = e.hw + .9, px = x + dz * o, pz = z - dx * o, key = Math.round(px / 4) + '|' + Math.round(pz / 4); if (seen.has(key)) continue; seen.add(key); sigs.push({ x: px, z: pz, yaw: Math.atan2(dz, -dx), g: q.g, ph: q.ph }); }
  sigPole = new THREE.InstancedMesh(T.sig, M.solid, sigs.length); sigLamp = new THREE.InstancedMesh(new THREE.CircleGeometry(.13, 10).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial(), sigs.length * 3); sigPole.castShadow = true;
  sigs.forEach((s, i) => { const y = Math.max(groundH(s.x, s.z), surfaceH(s.x, s.z, 1e9)); quat.setFromAxisAngle(UP, s.yaw); scl.setScalar(1); mat4.compose(pos.set(s.x, y, s.z), quat, scl); sigPole.setMatrixAt(i, mat4); const c = Math.cos(s.yaw) * .11, d = -Math.sin(s.yaw) * .11; for (let k = 0; k < 3; k++) { mat4.compose(pos.set(s.x + c, y + 3.82 - k * .34, s.z + d), quat, scl); sigLamp.setMatrixAt(i * 3 + k, mat4); sigLamp.setColorAt(i * 3 + k, lampC[1][k]); } });
  sigPole.frustumCulled = sigLamp.frustumCulled = false; scene.add(sigPole, sigLamp);
}
function stepSignals() { let ch = false; sigs.forEach((s, i) => { const l = light(s.g, s.ph); if (l === s.l) return; s.l = l; ch = true; for (let k = 0; k < 3; k++) sigLamp.setColorAt(i * 3 + k, lampC[k === l ? 0 : 1][k]); }); if (ch) sigLamp.instanceColor.needsUpdate = true; }

/* ---------- traffic ---------- */
const NC = coarse ? 22 : 36, cars = []; let carMesh = [];
function makeTraffic() { carMesh = T.cars.map(g => { const m = new THREE.InstancedMesh(g, M.car, NC); m.castShadow = true; m.frustumCulled = false; m.count = 0; m.setColorAt(0, PAINT[0]); scene.add(m); return m; }); for (let i = 0; i < NC; i++) cars.push({ dead: true }); }
const lanePt = (e, dir, s, off) => { const [x, z, dx, dz] = edgeAt(e, dir > 0 ? s : e.L - s), a = dx * dir, b = dz * dir; return [x + b * off, z - a * off, a, b]; };
const laneOff = (e, r) => { if (e.one) { const n = Math.max(1, Math.round(2 * e.hw / 3.4)), w = 2 * e.hw / n; return -e.hw + w * (Math.min(n - 1, r * n | 0) + .5); } return e.hw > 6.5 ? e.hw * (r < .5 ? .25 : .75) : e.hw * .44; };
const candidates = [];
function spawn(c, any) {
  for (let t = 0; t < 12; t++) { const a = Math.random() * 6.283, d = (any ? 45 : 190) + Math.random() * 260, n = nearestRoad(me.x + Math.cos(a) * d, me.z + Math.sin(a) * d, e => e.c < 7 && e.L > 25, 45); if (!n || (n.e.c === 6 && Math.random() < .6)) continue; const D0 = Math.hypot(n.x - me.x, n.z - me.z); if (D0 < (any ? 35 : 150)) continue;
    const dir = n.e.one || Math.random() < .5 ? 1 : -1, r = Math.random(), s = dir > 0 ? n.s : n.e.L - n.s, off = laneOff(n.e, r), p = lanePt(n.e, dir, s, off); if (cars.some(o => !o.dead && Math.hypot(o.x - p[0], o.z - p[1]) < 14)) continue;
    Object.assign(c, { dead: false, e: n.e, dir, s, r, off, x: p[0], z: p[1], y: surfaceH(p[0], p[1], 1e9), h: Math.atan2(p[3], p[2]), v: 8, stuck: 0, hit: 0, kx: 0, kz: 0, kind: Math.random() < .45 ? 0 : Math.random() < .75 ? 1 : 2, col: pick(PAINT, Math.random()), next: null }); return; }
}
function chooseNext(c) { const nd = c.dir > 0 ? c.e.b : c.e.a, opts = adj[nd].filter(o => o.e !== c.e && o.e.c < 7 && !(o.e.one && o.dir < 0) && o.e.L > 3); if (!opts.length) return null; const p = lanePt(c.e, c.dir, c.e.L, 0); let best = null, bw = -1; for (const o of opts) { const q = lanePt(o.e, o.dir, 0, 0), dot = q[2] * p[2] + q[3] * p[3]; if (dot < -.75) continue; const w = Math.random() * (dot > .8 ? 3 : 1) * (o.e.c < 6 ? 2 : 1); if (w > bw) { bw = w; best = o; } } return best; }
function stepTraffic(dt) {
  if (!traffic) { for (const c of cars) c.dead = true; for (const m of carMesh) m.count = 0; return; }
  for (const c of cars) {
    if (c.dead) { if (Math.random() < .2) spawn(c); continue; }
    const dm = Math.hypot(c.x - me.x, c.z - me.z); if (dm > 520 || (c.stuck > 14 && dm > 70) || c.stuck > 40) { c.dead = true; continue; }
    let v = c.e.lim / 3.6 * (.85 + c.r * .2); const left = c.e.L - c.s; if (!c.next && left < 45) { c.next = chooseNext(c) || { none: true }; }
    if (c.next) { let turn = 1; if (c.next.none) turn = -1; else { const q = lanePt(c.next.e, c.next.dir, 0, 0), p = lanePt(c.e, c.dir, c.e.L, 0); turn = q[2] * p[2] + q[3] * p[3]; } const vm = turn < .3 ? 4.5 : turn < .85 ? 7.5 : c.next.e && c.next.e.c < c.e.c && c.e.c > 4 ? 5 : 40; v = Math.min(v, Math.sqrt(vm * vm + 2 * 3 * Math.max(0, left - 4))); }
    for (const q of c.e.sig) if (q.dir === c.dir) { const d = (c.dir > 0 ? q.s : c.e.L - q.s) - c.s; if (d > 0 && d < 70) { const l = light(q.g, q.ph); if (l === 0 || (l === 1 && d > c.v * 1.2)) v = Math.min(v, Math.sqrt(Math.max(0, 2 * 3.2 * (d - 3)))); } }
    const ch = Math.cos(c.h), sh = Math.sin(c.h), see = (x, z, ov) => { const dx = x - c.x, dz = z - c.z, a = dx * ch + dz * sh, b = Math.abs(-dx * sh + dz * ch); if (a > 0 && a < 30 && b < 1.9) { const gap = a - 6.5; v = Math.min(v, gap <= 0 ? 0 : Math.sqrt(ov * ov + 2 * 3.5 * gap)); } };
    for (const o of cars) if (o !== c && !o.dead && Math.abs(o.x - c.x) < 32 && Math.abs(o.z - c.z) < 32) { const al = Math.cos(o.h - c.h); if (al > -.5 || Math.hypot(o.x - c.x, o.z - c.z) < 7) see(o.x, o.z, Math.max(0, o.v * al)); } if (dm < 34) see(me.x, me.z, Math.max(0, (me.vx * ch + me.vz * sh)));
    if (c.hit > 0) { c.hit -= dt; v = 0; } c.v += clamp(v - c.v, -8 * dt, 2.6 * dt); if (c.v < .3 && v < .3) c.v = 0; c.stuck = c.v < .5 ? c.stuck + dt : 0; c.s += c.v * dt;
    if (c.s >= c.e.L) { if (!c.next || c.next.none) { c.dead = true; continue; } c.s -= c.e.L; c.e = c.next.e; c.dir = c.next.dir; c.off = laneOff(c.e, c.r); c.next = null; }
    const p = lanePt(c.e, c.dir, Math.min(c.s, c.e.L), c.off), k = 1 - Math.exp(-(c.v * .32 + .2) * dt * (c.hit > 0 ? 0 : 1)), ox = c.x, oz = c.z; c.x += c.v * ch * dt; c.z += c.v * sh * dt; c.x += (p[0] - c.x) * k + c.kx * dt; c.z += (p[1] - c.z) * k + c.kz * dt; c.kx *= Math.exp(-4 * dt); c.kz *= Math.exp(-4 * dt);
    if (c.v > .4) { const ah = c.s + 5 + c.v * .3; const q = ah < c.e.L || !c.next || c.next.none ? lanePt(c.e, c.dir, Math.min(ah, c.e.L), c.off) : lanePt(c.next.e, c.next.dir, Math.min(ah - c.e.L, c.next.e.L), laneOff(c.next.e, c.r)); let a = (Math.hypot(q[0] - c.x, q[1] - c.z) > 1.5 ? Math.atan2(q[1] - c.z, q[0] - c.x) : Math.atan2(p[3], p[2])) - c.h; a = Math.atan2(Math.sin(a), Math.cos(a)); c.h += clamp(a * Math.min(1, dt * 5), -2.4 * dt, 2.4 * dt); }
    c.y = surfaceH(c.x, c.z, c.y + 1.2);
    // against the player: two circles each
    if (dm < 7 && Math.abs(c.y - me.y) < 2.5) for (const a of [1.15, -1.15]) for (const b of [1.15, -1.15]) { const dx = me.x + Math.cos(me.h) * a - c.x - ch * b, dz = me.z + Math.sin(me.h) * a - c.z - sh * b, d = Math.hypot(dx, dz) || 1; if (d < 1.95) { const n = [dx / d, dz / d, (1.95 - d) * .6], vr = (me.vx - c.v * ch) * n[0] + (me.vz - c.v * sh) * n[1]; c.x -= n[0] * n[2] * .7; c.z -= n[1] * n[2] * .7; if (vr < 0) { c.kx += n[0] * vr * .7; c.kz += n[1] * vr * .7; if (vr < -2) { c.hit = 2.5; c.h += (Math.random() - .5) * .3; } } knock(n, .6); } }
  }
  const cnt = [0, 0, 0]; for (const c of cars) if (!c.dead) { const m = carMesh[c.kind], i = cnt[c.kind]++, e = 1.4, X = Math.cos(c.h), Z = Math.sin(c.h), pt = Math.atan2(surfaceH(c.x + X * e, c.z + Z * e, c.y + 1) - surfaceH(c.x - X * e, c.z - Z * e, c.y + 1), 2 * e); quat.setFromAxisAngle(UP, -c.h); q2.setFromAxisAngle(ZA, pt); quat.multiply(q2); mat4.compose(pos.set(c.x, c.y + .03, c.z), quat, scl.setScalar(1)); m.setMatrixAt(i, mat4); m.setColorAt(i, c.col); }
  carMesh.forEach((m, i) => { m.count = cnt[i]; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; });
}
const q2 = new THREE.Quaternion(), ZA = new V3(0, 0, 1);

/* ---------- trains ---------- */
const trains = [];
function makeTrains() {
  const ra = {}, RE = edges.filter(e => e.c === 10), np = {}; for (const e of RE) { (ra[e.a] ||= []).push({ e, dir: 1, to: e.b }); (ra[e.b] ||= []).push({ e, dir: -1, to: e.a }); np[e.a] = e.p[0]; np[e.b] = e.p[e.p.length - 1]; }
  const paths = []; for (const n in ra) { if (ra[n].length !== 1 || inside(np[n][0], np[n][1], 60)) continue; const used = new Set(), P = []; let cur = ra[n][0]; while (cur && !used.has(cur.e)) { used.add(cur.e); const p = cur.dir > 0 ? cur.e.p : [...cur.e.p].reverse(); P.push(...p.slice(P.length ? 1 : 0)); const a = P[P.length - 2], b = P[P.length - 1], ux = b[0] - a[0], uz = b[1] - a[1], ul = Math.hypot(ux, uz) || 1; let best = null, bd = .6; for (const o of ra[cur.to] || []) if (!used.has(o.e)) { const q = o.dir > 0 ? o.e.p : [...o.e.p].reverse(), vx = q[1][0] - q[0][0], vz = q[1][1] - q[0][1], d = (ux * vx + uz * vz) / ul / (Math.hypot(vx, vz) || 1); if (d > bd) { bd = d; best = o; } } cur = best; } let L = 0; for (let i = 1; i < P.length; i++) L += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]); paths.push({ P, L }); }
  paths.sort((a, b) => b.L - a.L); const g = new Geo(), sv = lin('#c3c8cc'), dk = lin('#15191d'), or = lin('#f28a1e'); g.box(0, .9, 0, 19.4, 2.9, 2.9, sv); g.box(0, 2.05, 0, 18.2, .95, 2.94, dk); g.box(0, .95, 0, 19.42, .5, 2.95, or); g.box(0, .2, 0, 15, .8, 2.3, dk);
  const chosen = []; for (const p of paths) if (p.L > 2500 && chosen.length < 4 && !chosen.some(c => Math.hypot(c.P[0][0] - p.P[0][0], c.P[0][1] - p.P[0][1]) < 1)) chosen.push(p);
  chosen.forEach((p, i) => { const S = [0]; for (let k = 1; k < p.P.length; k++) S.push(S[k - 1] + Math.hypot(p.P[k][0] - p.P[k - 1][0], p.P[k][1] - p.P[k - 1][1])); const e = { p: p.P, len: S, L: p.L }; e.y = []; for (let s = 0; s <= p.L; s += 10) { const q = edgeAt(e, s); e.y.push(surfaceH(q[0], q[1], groundH(q[0], q[1]) + 9)); } for (let r = 0; r < 4; r++) e.y = e.y.map((v, k, a) => (a[Math.max(0, k - 1)] + v * 2 + a[Math.min(a.length - 1, k + 1)]) / 4);
    const stops = []; for (const q of D.places) if (q.station) { let b = 1e9, bs = 0; for (let s = 0; s < p.L; s += 8) { const w = edgeAt(e, s), d = Math.hypot(w[0] - q.x, w[1] - q.z); if (d < b) { b = d; bs = s; } } if (b < 45) stops.push(bs + 78); } const m = new THREE.InstancedMesh(g.done(), M.solid, 8); m.castShadow = true; m.frustumCulled = false; scene.add(m); trains.push({ e, m, s: p.L * (.25 + .2 * i), v: 15, stops: stops.sort((a, b) => a - b), wait: 0, at: -1 }); });
}
function stepTrains(dt) { for (const t of trains) { const nx = t.stops.find(s => s > t.s + .5 && s !== t.at); let v = 21; if (nx) v = Math.min(v, Math.sqrt(2 * .9 * Math.max(0, nx - t.s)) + .4); if (t.wait > 0) { t.wait -= dt; v = 0; t.v = 0; } else if (nx && nx - t.s < 1.2) { t.at = nx; t.wait = 12; } t.v += clamp(v - t.v, -1.3 * dt, .9 * dt); t.s += t.v * dt; if (t.s > t.e.L + 170) { t.s = 0; t.at = -1; }
    for (let i = 0; i < 8; i++) { const s = clamp(t.s - 10 - i * 20, 0, t.e.L - .1), a = edgeAt(t.e, Math.min(s + 7, t.e.L)), b = edgeAt(t.e, Math.max(0, s - 7)), Y = q => { const u = clamp(q / 10, 0, t.e.y.length - 1.01), k = u | 0; return t.e.y[k] + (t.e.y[k + 1] - t.e.y[k]) * (u - k); }, ya = Y(s + 7), yb = Y(Math.max(0, s - 7)), h = Math.atan2(a[1] - b[1], a[0] - b[0]), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, y = (ya + yb) / 2, off = t.s - 10 - i * 20 < 0 || t.s - 10 - i * 20 > t.e.L; quat.setFromAxisAngle(UP, -h); q2.setFromAxisAngle(ZA, Math.atan2(ya - yb, 14)); quat.multiply(q2); mat4.compose(pos.set(x, y + .1, z), quat, scl.setScalar(off ? .001 : 1)); t.m.setMatrixAt(i, mat4);
      if (!off && Math.abs(me.x - x) < 14 && Math.abs(me.z - z) < 14 && Math.abs(me.y - y) < 3) { const dx = me.x - x, dz = me.z - z, l = dx * Math.cos(h) + dz * Math.sin(h), w = -dx * Math.sin(h) + dz * Math.cos(h); if (Math.abs(l) < 11 && Math.abs(w) < 2.6) { const g = Math.sign(w) || 1; knock([-Math.sin(h) * g, Math.cos(h) * g, 2.6 - Math.abs(w)]); me.vx += Math.cos(h) * t.v * .3; me.vz += Math.sin(h) * t.v * .3; } } }
    t.m.instanceMatrix.needsUpdate = true; } }

/* ---------- route finding ---------- */
let route = null, dest = null; const routeMesh = new THREE.Mesh(new THREE.BufferGeometry(), null), beacon = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 3.4, 60, 24, 1, true).translate(0, 30, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: 'varying float y;void main(){y=position.y/60.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'varying float y;void main(){gl_FragColor=vec4(1.,.82,.1,.6*pow(1.-y,2.));}' }));
beacon.visible = false; scene.add(beacon);
const okRoad = e => e.c < 9 && !e.drv;
function findRoute(x, z, tx, tz, okRoad = e => e.c < 9 && !e.drv) {
  const A = nearestRoad(x, z, okRoad), B = nearestRoad(tx, tz, okRoad); if (!A || !B) return null; const spd = e => Math.max(4, e.lim / 3.6 * (e.c === 8 ? .5 : e.c > 5 ? .8 : 1)), cost = new Map(), from = new Map(), heap = [], put = (k, f) => { heap.push([f, k]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } }, take = () => { const r = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= heap[i][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return r; };
  const H = n => Math.hypot(nodePos[n][0] - B.x, nodePos[n][1] - B.z) / 23, same = A.e === B.e && (!A.e.one || B.s >= A.s), open = (n, g, f) => { if (g < (cost.get(n) ?? 1e9)) { cost.set(n, g); from.set(n, f); put(n, g + H(n)); } };
  let end = null, seq = []; if (!same) { open(A.e.b, (A.e.L - A.s) / spd(A.e), null); if (!A.e.one) open(A.e.a, A.s / spd(A.e), null); const goalB = n => n === B.e.a || (n === B.e.b && !B.e.one); const done = new Set(); while (heap.length) { const [, n] = take(); if (done.has(n)) continue; done.add(n); if (goalB(n)) { end = n; break; } const g = cost.get(n); for (const o of adj[n]) if (okRoad(o.e) && !(o.e.one && o.dir < 0)) open(o.to, g + o.e.L / spd(o.e) + 1.2, { n, o }); } if (end === null) return null; let n = end; while (from.get(n)) { const f = from.get(n); seq.unshift(f.o); n = f.n; } var start = n; }
  const P = [], add = (e, s0, s1) => { const d = s1 > s0 ? 1 : -1, L = Math.abs(s1 - s0), k = Math.max(1, Math.ceil(L / 8)); for (let i = 0; i <= k; i++) { const q = edgeAt(e, s0 + d * L * i / k), l = P[P.length - 1]; if (l && Math.hypot(q[0] - l[0], q[1] - l[1]) < .5) continue; P.push([q[0], q[1], l ? l[2] + Math.hypot(q[0] - l[0], q[1] - l[1]) : 0, e.name]); } };
  if (same) add(A.e, A.s, B.s); else { add(A.e, A.s, start === A.e.b ? A.e.L : 0); for (const o of seq) add(o.e, o.dir > 0 ? 0 : o.e.L, o.dir > 0 ? o.e.L : 0); add(B.e, end === B.e.a ? 0 : B.e.L, B.s); }
  if (P.length < 2) P.push([B.x + .5, B.z, (P[0]?.[2] || 0) + .5, B.e.name]); return { P, L: P[P.length - 1][2], end: B, i: 0 };
}
function setDest(d) { dest = d; route = d && findRoute(me.x, me.z, d.x, d.z); beacon.visible = !!route; if (route) { const e = route.end; beacon.position.set(e.x, surfaceH(e.x, e.z, 1e9) - 1, e.z); } drawRoute(); $('nav').hidden = !route; return route; }
function drawRoute() { routeMesh.geometry.dispose(); routeMesh.visible = !!route; if (!route) return; const g = new Geo(), q = route.P, n = q.map((_, i) => { const a = q[Math.max(0, i - 1)], b = q[Math.min(q.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; }); ribbon(g, q, n, .55, -.55, lin('#00a862')); routeMesh.geometry = g.done(); routeMesh.material = M.line; routeMesh.renderOrder = -5; routeMesh.frustumCulled = false; }
const dist = m => m > 950 ? (m / 1000).toFixed(1) + ' km' : Math.max(10, Math.round(m / 10) * 10) + ' m';
function follow() {
  if (!route) return; const P = route.P; let bd = 1e9, bi = route.i; for (let i = Math.max(0, route.i - 6); i < Math.min(P.length, route.i + 30); i++) { const d = Math.hypot(P[i][0] - me.x, P[i][1] - me.z); if (d < bd) { bd = d; bi = i; } } route.i = bi; if (bd > 38 && !race.on) { route = findRoute(me.x, me.z, dest.x, dest.z); drawRoute(); if (!route) return; }
  const Q0 = route.P, i0 = route.i, rem = route.L - Q0[i0][2]; let j = i0 + 1, name = Q0[Math.min(i0 + 1, Q0.length - 1)][3], txt = dest.n, dd = rem; for (; j < Q0.length - 2; j++) if (Q0[j][3] !== name && Q0[j][3]) { const a = Q0[Math.max(0, j - 2)], b = Q0[j - 1], c = Q0[Math.min(Q0.length - 1, j + 1)], cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), dt = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]), an = Math.atan2(cr, dt); txt = (an > .5 ? 'Right into ' : an < -.5 ? 'Left into ' : 'Continue on ') + Q0[j][3]; dd = Q0[j][2] - Q0[i0][2]; break; }
  $('navT').textContent = txt; $('navD').textContent = dist(dd); $('navR').textContent = dist(rem) + ' to go';
  if (!race.on && Math.hypot(me.x - route.end.x, me.z - route.end.z) < 15 && Math.abs(me.f) < 3.5) arrive();
}

/* ---------- pizza run ---------- */
const run = { on: false, n: 0, t: 0, tips: 0 };
function newDrop() { for (let k = 0; k < 60; k++) { const r = D.addresses[Math.random() * D.addresses.length | 0], c = (r.length - 2) / 3, i = 2 + 3 * (Math.random() * c | 0), x = r[i + 1] * DM, z = r[i + 2] * DM, d = Math.hypot(x - me.x, z - me.z); if (d < 500 || d > 1500 + run.n * 120 || !['Thornleigh', 'Normanhurst', 'Westleigh', 'Pennant Hills', 'Hornsby', 'Waitara', 'Wahroonga', 'Beecroft'].includes(r[1])) continue; const n = nearestRoad(x, z, okRoad); if (!n || n.d > 70) continue; if (!setDest({ n: `${r[i]} ${r[0]}`, x, z })) continue; run.time = run.t = Math.round(route.L / (15 + Math.min(5, run.n * .4)) + 12); toast(`Deliver to ${dest.n}, ${r[1]}`, 5); return true; } return false; }
function startRun() { run.on = true; run.n = 0; run.tips = 0; placeAt(2471, -460); newDrop(); $('run').hidden = false; }
function arrive() { if (!run.on) { toast('You have arrived'); setDest(null); return; } const tip = 4 + Math.round(12 * run.t / run.time); run.tips += tip; run.n++; ding(); newDrop(); toast(`$${tip} tip. Next: ${dest.n}`, 5); }
function stepRun(dt) { if (!run.on || mapOpen || state !== 'drive') return; run.t -= dt; $('runT').textContent = Math.max(0, Math.ceil(run.t)); $('runT').parentElement.classList.toggle('low', run.t < 11); $('runS').textContent = `$${run.tips} | ${run.n} delivered`; if (run.t <= 0) { const best = Math.max(run.tips, +(store.get('best') || 0)); store.set('best', best); run.on = false; $('run').hidden = true; setDest(null); $('lbBox').hidden = true; $('again').textContent = 'Go again'; $('overT').textContent = `$${run.tips} in tips`; $('overB').textContent = `${run.n} delivered | Best $${best}`; $('over').hidden = false; state = 'over'; document.body.classList.remove('driving'); } }

/* ---------- races: each runs both ways, along the named roads only ---------- */
// id, name, roads, then one [start, finish, km, label] per direction (dual carriageways need their own ends)
const RACES = [
  ['comenarra', 'The Comenarra Parkway', ['The Comenarra Parkway', 'Doncaster Avenue', 'Yanko Road'],
    [[-21.8, 922], [4278.7, 4356.6], 6.7, 'N → S'], [[4278.7, 4356.6], [-21.8, 922], 6.7, 'S → N']],
  ['pennant', 'Pennant Hills Road', ['Pennant Hills Road'],
    [[2481.8, -457.6], [-3114.7, 4477.1], 8.6, 'N → S'], [[-3126.1, 4477], [2475.9, -464], 8.6, 'S → N']],
  ['m2', 'M2 Hills Motorway', ['M2 Hills Motorway'],
    [[-293.3, 4482.6], [-3384.7, 4076.6], 2.7, 'E → W'], [[-2993, 4004], [-236.1, 4482.5], 2.4, 'W → E']],
  ['kissing', 'Kissing Point Road', ['Kissing Point Road'],
    [[2485.2, 4141.2], [4281, 1278.7], 3.5, 'S → N'], [[4281, 1278.7], [2485.2, 4141.2], 3.5, 'N → S']],
  ['beecroft', 'Beecroft Road', ['Beecroft Road'],
    [[-1575.2, 1948.6], [-195.9, 4475.3], 3.3, 'N → S'], [[-209.3, 4477.8], [-1787.4, 2098], 3.1, 'S → N']],
];
function raceInfo(id) {
  const rev = /-r$/.test(id), x = RACES.find(r => r[0] === id.replace(/-r$/, '')); if (!x) return null;
  const [from, to, km, way] = x[rev ? 4 : 3]; return { name: x[1], names: x[2], from, to, km, way };
}
let traffic = store.get('traffic') !== '0';
const race = { id: 'comenarra', on: false, cd: 0, t: 0, go: 0, vs: false, beaten: 0 }; let invite = null;
const bestKey = () => race.id === 'comenarra' ? (race.traffic ? 'race2' : 'race2off') : `best-${race.id}${race.traffic ? '' : '-off'}`; // best times are kept apart, with and without traffic
const secs = t => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
function endRace() { if (!race.on) return; race.on = false; $('run').hidden = true; setDest(null); }
// starts and finishes stay 120 m inside the edge of the map
function inMap(r) {
  const m = D.meta, ok = q => q[0] > m.x0 + 120 && q[0] < m.x1 - 120 && q[1] > m.z0 + 120 && q[1] < m.z1 - 120;
  const i = r.P.findIndex(ok), j = r.P.findLastIndex(ok), P = r.P.slice(i, j + 1).map(q => [q[0], q[1], q[2] - r.P[i][2], q[3]]), e = P[P.length - 1];
  return { P, L: e[2], end: { x: e[0], z: e[1] }, i: 0 };
}
function startRace(id, go) {
  race.id = id; // in a room, the others get 10 seconds to accept, and everyone starts together
  const { names, from, to } = raceInfo(race.id), onRoad = e => names.includes(e.name), r = inMap(findRoute(...from, ...to, onRoad)), [a, b] = [r.P[2], r.P[5]];
  placeAt(a[0], a[1], { x: b[0], z: b[1] }, onRoad); const call = !go && code && friends.size > 0; race.vs = !!go || call; race.go = go || performance.now() + (call ? 10000 : 3000); if (call) ws.send(JSON.stringify({ race: id }));
  race.traffic = traffic; race.on = true; race.cd = Math.max(.01, (race.go - performance.now()) / 1000); race.t = 0; race.beaten = 0; invite = null; $('challenge').hidden = true;
  dest = { n: 'Finish', x: r.end.x, z: r.end.z }; route = r; drawRoute(); $('nav').hidden = false; beacon.visible = true; beacon.position.set(r.end.x, surfaceH(r.end.x, r.end.z, 1e9) - 1, r.end.z);
  $('run').hidden = false; $('run').classList.remove('low'); $('runT').textContent = Math.ceil(race.cd); $('runS').textContent = race.vs ? 'Waiting for the others' : 'Get ready';
}
function stepRace(dt) {
  if (!race.on || state !== 'drive' || (mapOpen && !race.vs)) return;
  const since = (performance.now() - race.go) / 1000;
  if (race.cd > 0) { race.cd = -since; if (race.cd > 0) { $('runT').textContent = Math.ceil(race.cd); return; } toast('Go!', 1.5); ding(); }
  race.t = race.vs ? since : race.t + dt; $('runT').textContent = secs(race.t); const P = route.P, q = P[route.i];
  $('runS').textContent = Math.hypot(me.x - q[0], me.z - q[1]) > 38 ? 'Back to the route' : store.get(bestKey()) ? `Best ${secs(+store.get(bestKey()))}` : raceInfo(race.id).name;
  if (route.L - q[2] < 25 && Math.hypot(me.x - route.end.x, me.z - route.end.z) < 25) {
    const t = race.t, old = +(store.get(bestKey()) || 0), best = old ? Math.min(old, t) : t; store.set(bestKey(), best); endRace(); ding();
    $('overT').textContent = secs(t); const note = best === t ? 'New best' : `Best ${secs(best)}`, n = race.beaten + 1; $('overB').textContent = race.vs ? `${n + (['st', 'nd', 'rd'][n - 1] || 'th')} | ${note}` : note; if (race.vs && code) ws.send(JSON.stringify({ done: Math.round(t * 10) / 10, of: race.id })); $('over').hidden = false; state = 'over'; document.body.classList.remove('driving');
    raceBoard(Math.round(t * 10) / 10, race.traffic);
  }
}

/* ---------- map ---------- */
const base = document.createElement('canvas'), BS = 4; let paths2d = [], mapOpen = false, pickd = null; const mv = { x: 0, z: 0, k: .15 };
function makeMap() {
  base.width = (D.meta.x1 - D.meta.x0) / BS; base.height = (D.meta.z1 - D.meta.z0) / BS; const g = base.getContext('2d'), im = g.createImageData(base.width, base.height), col = { 0: [236, 235, 228], 1: [178, 206, 160], 2: [198, 222, 176], 3: [200, 214, 178], 4: [184, 216, 158], 5: [240, 228, 206], 6: [222, 221, 218], 7: [150, 196, 222], 8: [236, 226, 190], 9: [184, 216, 158], 10: [205, 200, 196], 11: [184, 210, 214], 12: [236, 235, 228], 13: [216, 208, 198], 14: [214, 205, 178] };
  for (let j = 0; j < base.height; j++) for (let i = 0; i < base.width; i++) { const c = col[classAt(D.meta.x0 + (i + .5) * BS, D.meta.z0 + (j + .5) * BS)], k = (j * base.width + i) * 4; im.data[k] = c[0]; im.data[k + 1] = c[1]; im.data[k + 2] = c[2]; im.data[k + 3] = 255; } g.putImageData(im, 0, 0);
  const bins = [[8, 2.4, '#fff'], [6, 4.4, '#fff'], [4, 6, '#fff'], [3, 7, '#ffe9a8'], [2, 8, '#ffd76e'], [1, 9, '#f9b84a'], [0, 9, '#f09a3e']]; paths2d = bins.map(([c, w, s]) => { const p = new Path2D(); for (const e of edges) if (!e.drv && (e.c === c || (c === 6 && (e.c === 5 || e.c === 7)))) e.p.forEach((q, i) => i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])); return { p, w, s }; }); const rl = new Path2D(); for (const e of edges) if (e.c === 10) e.p.forEach((q, i) => i ? rl.lineTo(q[0], q[1]) : rl.moveTo(q[0], q[1])); paths2d.rail = rl;
  g.setTransform(1 / BS, 0, 0, 1 / BS, -D.meta.x0 / BS, -D.meta.z0 / BS); strokes(g, .45, .7);
}
function strokes(g, k, f) { g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#8c8682'; g.lineWidth = Math.max(3, 1.4 / k); g.stroke(paths2d.rail); for (const { p, w } of paths2d) { g.strokeStyle = '#b9b3a8'; g.lineWidth = Math.max(w + 2.4 / k * f, 2.2 / k * f); g.stroke(p); } for (const { p, w, s } of paths2d) { g.strokeStyle = s; g.lineWidth = Math.max(w, 1.1 / k); g.stroke(p); } }
const routeLine = (g, k) => { if (!route) return; g.beginPath(); for (let i = route.i; i < route.P.length; i++) g.lineTo(route.P[i][0], route.P[i][1]); g.strokeStyle = '#00693e'; g.lineWidth = Math.max(7, 4.5 / k); g.lineJoin = 'round'; g.stroke(); };
const arrow = (g, r) => { g.beginPath(); g.moveTo(r, 0); g.lineTo(-r * .75, r * .7); g.lineTo(-r * .4, 0); g.lineTo(-r * .75, -r * .7); g.closePath(); g.fillStyle = '#d3202a'; g.strokeStyle = '#fff'; g.lineWidth = r * .22; g.stroke(); g.fill(); };
const mini = $('mini'), mg = mini.getContext('2d');
function drawMini() { const s = mini.clientWidth, d = Math.min(2, devicePixelRatio); if (!s) return; if (mini.width !== s * d) mini.width = mini.height = s * d; const k = d * s / (300 + Math.abs(me.f || 0) * 9), g = mg; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#b2cea0'; g.fillRect(0, 0, mini.width, mini.height); g.translate(mini.width / 2, mini.height * .62); g.rotate(-me.h - Math.PI / 2); g.scale(k, k); g.translate(-me.x, -me.z); g.drawImage(base, D.meta.x0, D.meta.z0, D.meta.x1 - D.meta.x0, D.meta.z1 - D.meta.z0); routeLine(g, k); if (route) { g.beginPath(); g.arc(route.end.x, route.end.z, 6 * d / k, 0, 7); g.fillStyle = '#ffcf1a'; g.fill(); g.strokeStyle = '#222'; g.lineWidth = 1.5 * d / k; g.stroke(); } friendDots(g, 6 * d / k); g.translate(me.x, me.z); g.rotate(me.h); g.scale(1 / k, 1 / k); arrow(g, 9 * d); }
const mc = $('map'), mx = mc.getContext('2d'); let mapReq = 0;
function drawMap() { cancelAnimationFrame(mapReq); mapReq = requestAnimationFrame(() => {
  const d = Math.min(2, devicePixelRatio), W = mc.clientWidth, H = mc.clientHeight, g = mx; if (!W) return; mc.width = W * d; mc.height = H * d; g.fillStyle = '#b2cea0'; g.fillRect(0, 0, mc.width, mc.height); const S = () => g.setTransform(mv.k * d, 0, 0, mv.k * d, (W / 2 - mv.x * mv.k) * d, (H / 2 - mv.z * mv.k) * d); S(); g.drawImage(base, D.meta.x0, D.meta.z0, D.meta.x1 - D.meta.x0, D.meta.z1 - D.meta.z0); strokes(g, mv.k, 1); routeLine(g, mv.k);
  g.setTransform(d, 0, 0, d, 0, 0); const P = (x, z) => [(x - mv.x) * mv.k + W / 2, (z - mv.z) * mv.k + H / 2], used = [], free = (x, y, w, h) => { if (x < -50 || y < 0 || x > W + 50 || y > H) return false; for (const u of used) if (Math.abs(u[0] - x) < (u[2] + w) / 2 && Math.abs(u[1] - y) < (u[3] + h) / 2) return false; used.push([x, y, w, h]); return true; }, text = (t, x, y, f, c, pad = 6) => { g.font = f; const w = g.measureText(t).width; if (!free(x, y, w + pad, 18 + pad)) return; g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineJoin = 'round'; g.strokeText(t, x, y); g.fillStyle = c; g.fillText(t, x, y); }; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (mv.k < .75) for (const s of D.suburbs) { const c = s.c ||= (() => { const xs = s.p.map(q => q[0]), zs = s.p.map(q => q[1]); return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]; })(); text(s.n, ...P(...c), '800 17px Barlow,sans-serif', '#2c3a2f', 14); }
  if (mv.k > .2) for (const p of D.places) { const [x, y] = P(p.x, p.z); if (!free(x, y, 12, 12)) continue; g.beginPath(); g.arc(x, y, 5, 0, 7); g.fillStyle = p.station ? '#f28a1e' : '#00693e'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); text(p.n, x, y + 21, '700 14px Barlow,sans-serif', '#22302a'); }
  if (mv.k > .55) for (const e of edges) if (e.name && e.c < 8 && e.L * mv.k > 90) { const [X, Z, a, b] = edgeAt(e, e.L / 2), [x, y] = P(X, Z); g.font = '600 13px Barlow,sans-serif'; if (!free(x, y, 110, 34)) continue; let an = Math.atan2(b, a); if (Math.abs(an) > Math.PI / 2) an += Math.PI; g.save(); g.translate(x, y); g.rotate(an); g.lineWidth = 3.5; g.strokeStyle = '#fff'; g.strokeText(e.name, 0, 0); g.fillStyle = '#444'; g.fillText(e.name, 0, 0); g.restore(); }
  const q = pickd || dest; if (q) { const [x, y] = P(q.x, q.z); g.beginPath(); g.arc(x, y - 18, 11, 0, 7); g.moveTo(x - 8, y - 11); g.lineTo(x, y); g.lineTo(x + 8, y - 11); g.fillStyle = '#d3202a'; g.fill(); g.beginPath(); g.arc(x, y - 18, 4, 0, 7); g.fillStyle = '#fff'; g.fill(); }
  for (const f of friends.values()) if (f.to) { const [x, y] = P(f.g.position.x, f.g.position.z); g.beginPath(); g.arc(x, y, 7, 0, 7); g.fillStyle = '#00693e'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); text(f.name, x, y - 18, '800 14px Barlow,sans-serif', '#00693e'); }
  g.translate(...P(me.x, me.z)); g.rotate(me.h); arrow(g, 12); }); }
function openMap(on) { mapOpen = on; $('mapw').hidden = !on; document.body.classList.toggle('mapping', on); if (on) { mv.x = me.x; mv.z = me.z; mv.k = Math.max(.25, Math.min(innerWidth, 900) / 2600); setPick(null); if (dest && !race.on && !run.on) showDest(); drawMap(); } else $('q').blur(); }
// reopening the map mid-drive: show the destination, with the car in view, ready to jump to
function showDest() { const dx = Math.abs(dest.x - me.x), dz = Math.abs(dest.z - me.z); mv.k = clamp(Math.min((innerWidth - 100) / (dx || 1), (innerHeight - 320) / (dz || 1), mv.k), .08, 3); mv.x = (me.x + dest.x) / 2; mv.z = (me.z + dest.z) / 2 + 60 / mv.k; setPick(dest); }
function setPick(p) { pickd = p; $('pick').hidden = !p; if (p) { $('pickT').textContent = p.n; $('pickS').textContent = suburbAt(p.x, p.z); $('bGo').hidden = (run.on && state === 'drive') || p === dest; $('bJump').classList.toggle('main', $('bGo').hidden); } if (mapOpen) drawMap(); }
{ const pt = new Map(); let moved = 0, pd = 0; const zoom = (f, x, y) => { const k = clamp(mv.k * f, .08, 3), wx = mv.x + (x - mc.clientWidth / 2) / mv.k, wz = mv.z + (y - mc.clientHeight / 2) / mv.k; mv.x = wx - (x - mc.clientWidth / 2) / k; mv.z = wz - (y - mc.clientHeight / 2) / k; mv.k = k; mv.x = clamp(mv.x, D.meta.x0, D.meta.x1); mv.z = clamp(mv.z, D.meta.z0, D.meta.z1); drawMap(); };
  mc.addEventListener('pointerdown', e => { mc.setPointerCapture(e.pointerId); pt.set(e.pointerId, [e.offsetX, e.offsetY]); if (pt.size === 1) moved = 0; pd = 0; });
  mc.addEventListener('pointermove', e => { const o = pt.get(e.pointerId); if (!o) return; if (pt.size === 1) { const dx = e.offsetX - o[0], dy = e.offsetY - o[1]; moved += Math.abs(dx) + Math.abs(dy); mv.x = clamp(mv.x - dx / mv.k, D.meta.x0, D.meta.x1); mv.z = clamp(mv.z - dy / mv.k, D.meta.z0, D.meta.z1); drawMap(); } pt.set(e.pointerId, [e.offsetX, e.offsetY]); if (pt.size === 2) { const [a, b] = [...pt.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pd) zoom(d / pd, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); pd = d; moved = 99; } });
  mc.addEventListener('pointerup', e => { pt.delete(e.pointerId); if (moved < 8) { const x = mv.x + (e.offsetX - mc.clientWidth / 2) / mv.k, z = mv.z + (e.offsetY - mc.clientHeight / 2) / mv.k; if (inside(x, z, 30)) { const p = D.places.find(p => Math.hypot(p.x - x, p.z - z) * mv.k < 16), n = nearestRoad(x, z); setPick(p ? { ...p } : { n: n?.e.name || 'Here', x, z }); } } }); mc.addEventListener('pointercancel', e => pt.delete(e.pointerId));
  mc.addEventListener('wheel', e => { e.preventDefault(); zoom(Math.exp(-e.deltaY * .0015), e.offsetX, e.offsetY); }, { passive: false }); $('zin').onclick = () => zoom(1.6, mc.clientWidth / 2, mc.clientHeight / 2); $('zout').onclick = () => zoom(.625, mc.clientWidth / 2, mc.clientHeight / 2); }

/* ---------- search ---------- */
const AB = { st: 'street', rd: 'road', ave: 'avenue', av: 'avenue', cl: 'close', pl: 'place', cres: 'crescent', cr: 'crescent', pde: 'parade', dr: 'drive', ct: 'court', ln: 'lane', hwy: 'highway', cct: 'circuit', gr: 'grove', tce: 'terrace' };
const at = n => { const p = D.places.find(p => p.n === n); return [p.x, p.z]; };
function search(s) {
  const t = s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').trim().split(/\s+/).filter(Boolean); if (!t.length) return []; const num = /^\d+[a-z]?$/.test(t[0]) ? t.shift().toUpperCase() : null, hit = (words, q) => q.every(k => words.some(w => w.startsWith(k) || (AB[k] && w === AB[k]))), out = [];
  if (!num) for (const p of D.places) if (hit(p.n.toLowerCase().split(' '), t)) out.push({ ...p, sub: suburbAt(p.x, p.z) });
  if (t.length) for (const r of D.addresses) { if (out.length > 60) break; if (!hit((r[0] + ' ' + r[1]).toLowerCase().split(' '), t)) continue; let i = -1; if (num) { for (let k = 2; k < r.length; k += 3) if (r[k] === num) { i = k; break; } if (i < 0) continue; } else i = 2 + 3 * (((r.length - 2) / 3) >> 1); out.push({ n: (num ? num + ' ' : '') + r[0], sub: r[1], x: r[i + 1] * DM, z: r[i + 2] * DM, w: r[0].toLowerCase().startsWith(t[0]) ? 0 : 1 }); }
  const near = { Thornleigh: 0, Normanhurst: 0, Westleigh: 0 }; return out.sort((a, b) => (a.w || 0) - (b.w || 0) || (near[a.sub] ?? 1) - (near[b.sub] ?? 1)).slice(0, 6);
}
function bindSearch(inp, list, pickFn) { const show = () => { const r = search(inp.value); list.replaceChildren(...r.map(o => { const b = document.createElement('button'), s = document.createElement('small'); b.type = 'button'; b.append(o.n, s); s.textContent = o.sub; b.onclick = () => { list.replaceChildren(); inp.value = o.n; inp.blur(); pickFn(o); }; return b; })); if (inp.value.trim().length > 2 && !r.length) { const p = document.createElement('p'); p.textContent = 'No match'; list.append(p); } }; inp.oninput = show; inp.onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') list.querySelector('button')?.click(); if (e.key === 'Escape') inp.blur(); }; }

/* ---------- sound ---------- */
let ac, snd; function audio() { if (ac || !sound) return; try { ac = new (window.AudioContext || webkitAudioContext)(); } catch { return; } const out = ac.createGain(); out.gain.value = .5; out.connect(ac.destination); const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; const eg = ac.createGain(); eg.gain.value = 0; lp.connect(eg).connect(out); const os = [['sawtooth', 1, .5], ['square', .5, .35], ['triangle', 2, .3]].map(([t, m, v]) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = t; g.gain.value = v; o.connect(g).connect(lp); o.start(); return [o, m]; });
  const nb = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate), d = nb.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; const noise = (type, f, q) => { const s = ac.createBufferSource(), b = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = nb; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0; s.connect(b).connect(g).connect(out); s.start(); return g; }; const cic = noise('bandpass', 4600, 9), lfo = ac.createOscillator(), lg = ac.createGain(), cm = ac.createGain(); lfo.frequency.value = 27; lg.gain.value = .5; cm.gain.value = .5; cic.disconnect(); cic.connect(cm).connect(out); lfo.connect(lg).connect(cm.gain); lfo.start(); snd = { out, lp, eg, os, wind: noise('lowpass', 500, .5), skid: noise('bandpass', 1500, 3), cic, nb }; }
function thud(v) { if (!snd) return; const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); s.buffer = snd.nb; f.type = 'lowpass'; f.frequency.value = 320; g.gain.setValueAtTime(Math.min(.9, v / 10), ac.currentTime); g.gain.exponentialRampToValueAtTime(.001, ac.currentTime + .28); s.connect(f).connect(g).connect(snd.out); s.start(0, Math.random()); s.stop(ac.currentTime + .3); }
function ding() { if (!snd) return; [880, 1320].forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + i * .12; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.25, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + .5); o.connect(g).connect(snd.out); o.start(t); o.stop(t + .5); }); }
let bush = 0; function stepSound(dt) { if (!snd) return; const t = ac.currentTime, on = sound && !document.hidden, sp = Math.abs(me.f || 0), gears = [0, 10, 20, 32, 46, 99], g = gears.findIndex((v, i) => sp < gears[i + 1]), r = (sp - gears[g]) / (Math.min(gears[g + 1], 78) - gears[g]), rpm = 38 + (g ? 28 : 0) + r * 62 + (me.go || 0) * 9; for (const [o, m] of snd.os) o.frequency.setTargetAtTime(rpm * m, t, .05); snd.lp.frequency.setTargetAtTime(280 + (me.go || 0) * 520 + sp * 12, t, .08); snd.eg.gain.setTargetAtTime(state === 'menu' || mapOpen ? 0 : .1 + (me.go || 0) * .11, t, .08); snd.wind.gain.setTargetAtTime(state === 'menu' ? 0 : Math.min(.25, sp * .006) + (me.soft && sp > 2 ? .12 : 0), t, .1); snd.skid.gain.setTargetAtTime(!me.air && Math.abs(me.lat || 0) > 2.4 && !me.soft ? Math.min(.22, Math.abs(me.lat) * .035) : 0, t, .05); bush += ((classAt(me.x + 40, me.z) === 1 || classAt(me.x - 40, me.z) === 1 ? 1 : .15) - bush) * Math.min(1, dt); snd.cic.gain.setTargetAtTime(time === 2 ? 0 : bush * .16, t, .3); snd.out.gain.setTargetAtTime(on ? .5 : 0, t, .05); }

/* ---------- display ---------- */
let toastT = 0; function toast(s, d = 2.5) { $('toast').textContent = s; $('toast').classList.add('on'); toastT = d; }
let hudT = 0, sub = '', road = null;
function hud(dt) {
  if (toastT > 0 && (toastT -= dt) <= 0) $('toast').classList.remove('on'); hudT -= dt; if (hudT > 0) return; hudT = .12;
  const n = nearestRoad(me.x, me.z, e => e.c < 9, 26); road = n && n.d < n.e.hw + 8 ? n.e : null; const s = suburbAt(me.x, me.z); if (s) sub = s; $('street').textContent = road?.name || (classAt(me.x, me.z) === 1 ? 'Bushland' : road ? 'Side road' : 'Off road'); $('suburb').textContent = sub;
  const v = Math.round(Math.abs(me.f || 0) * 3.6); $('spd').textContent = v; const l = road && road.c < 9 ? road.lim : 0; $('lim').hidden = !l; $('lim').textContent = l; $('lim').classList.toggle('over', !!l && v > l + 3); follow(); drawMini();
}
const labels = []; function makeLabels() { for (const p of D.places) { const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = 512; c.height = 96; g.font = '800 44px Barlow,sans-serif'; const w = Math.min(500, g.measureText(p.n).width + 48); g.fillStyle = p.station ? '#f28a1e' : '#00693e'; g.beginPath(); g.roundRect(256 - w / 2, 6, w, 78, 14); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 5; g.beginPath(); g.roundRect(256 - w / 2 + 6, 12, w - 12, 66, 9); g.stroke(); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(p.n, 256, 49, w - 36); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, fog: false, depthWrite: false })); s.scale.set(17, 3.2, 1); s.position.set(p.x, groundH(p.x, p.z) + 13, p.z); s.visible = false; scene.add(s); labels.push(s); } }
const camP = new V3(), camL = new V3();
function camera(dt, t) {
  look.idle = look.hold ? 0 : look.idle + dt; // swing back behind the car once it is moving again
  if (look.idle > 1.6 && Math.abs(me.f) > 3) { const k = Math.exp(-2.6 * dt); look.yaw *= k; look.pitch *= k; }
  const c0 = Math.cos(me.h), s0 = Math.sin(me.h);
  if (state === 'menu') { const a = t * .07 + 1.2, r = 21, x = me.x + Math.cos(a) * r, z = me.z + Math.sin(a) * r; cam.position.set(x, Math.max(me.y + 7.5, groundH(x, z) + 3), z); cam.lookAt(me.x, me.y + 2.4, me.z); cam.userData.snap = true; }
  else if (camMode === 2) { cam.position.set(me.x + c0 * .55, me.y + (me.kind ? 1.62 : 1.38), me.z + s0 * .55); { const a = me.h + look.yaw; camL.set(me.x + Math.cos(a) * 20, me.y + 1.1 + Math.sin(me.pitch) * 20 * Math.cos(look.yaw) - Math.sin(look.pitch) * 20, me.z + Math.sin(a) * 20); } cam.lookAt(camL); cam.rotateZ(-me.roll * .6); }
  else { const far = camMode === 1, D0 = far ? 12 : 7, Hh = far ? 5 : 2.75, rev = me.f < -2 ? Math.PI : 0; let d = me.h + rev - camYaw; d = Math.atan2(Math.sin(d), Math.cos(d)); camYaw += d * Math.min(1, dt * (rev ? 2.5 : 4.2)); if (cam.userData.snap) camYaw = me.h; const yaw = camYaw + look.yaw, away = Math.min(1, Math.hypot(look.yaw, look.pitch) * 2), c = Math.cos(yaw), s = Math.sin(yaw), full = (D0 + Math.min(3, Math.abs(me.f) * .06)) * look.zoom, dist = full * Math.cos(Math.max(0, look.pitch)), x = me.x - c * dist, z = me.z - s * dist, y = Math.max(me.y + Hh * (1 + (look.zoom - 1) * .7) + Math.sin(look.pitch) * full - Math.sin(me.pitch) * dist * .55 * Math.cos(look.yaw), surfaceH(x, z, me.y + 3) + 1.3); camP.set(x, y, z); if (cam.userData.snap) cam.position.copy(camP); else { cam.position.x = x; cam.position.z = z; cam.position.y += (y - cam.position.y) * Math.min(1, dt * (look.hold ? 25 : 7)); } camL.set(me.x + c * 4 * (1 - away), me.y + 1.25 + Math.sin(me.pitch) * 3 * (1 - away), me.z + s * 4 * (1 - away)); cam.lookAt(camL); cam.userData.snap = false; }
  if (bump > .01) { cam.position.y += Math.sin(t * 90) * bump * .12; cam.rotateZ(Math.sin(t * 70) * bump * .02); bump *= Math.exp(-7 * dt); }
  sky.position.copy(cam.position); sun.target.position.set(me.x + c0 * 28, me.y, me.z + s0 * 28); sun.position.copy(sun.target.position).addScaledVector(sun.userData.d, 210);
  for (const l of labels) { const d = Math.hypot(l.position.x - cam.position.x, l.position.z - cam.position.z); l.visible = d < 320 && d > 14; l.material.opacity = clamp((320 - d) / 80, 0, 1); }
}

/* ---------- menu and controls ---------- */
function begin(mode) { tiltStart(); audio(); ac?.resume?.(); lastMode = mode.race ? { race: mode.race } : mode; if (!mode.pizza && !mode.race && startAt) placeAt(startAt.x, startAt.z); $('menu').hidden = $('over').hidden = true; document.body.classList.add('driving'); state = 'drive'; run.on = race.on = false; $('run').hidden = true; setDest(null); if (mode.pizza) startRun(); if (mode.race) startRace(mode.race, mode.go); if (!coarse && !store.get('told2')) { $('help').hidden = false; store.set('told2', 1); setTimeout(() => $('help').hidden = true, 9000); } }
let startAt = null, lastMode = {}; const swatch = () => { [...$('kinds').children].forEach((b, i) => b.setAttribute('aria-pressed', i === me.kind)); [...$('paints').children].forEach(b => b.setAttribute('aria-pressed', +b.dataset.i === me.paint)); };
function menu() { state = 'menu'; run.on = race.on = false; setDest(null); document.body.classList.remove('driving'); $('menu').hidden = false; $('over').hidden = true; $('run').hidden = true; $('best').textContent = store.get('best') ? `Best $${store.get('best')}` : ''; }
function cycleCam() { look.yaw = look.pitch = 0; look.zoom = 1; camMode = (camMode + 1) % 3; me.body.visible = camMode !== 2; me.wheels.forEach(w => w.p.visible = camMode !== 2); cam.userData.snap = true; }
function setSound(v) { sound = v; store.set('sound', v ? 1 : 0); [...$('snd').children].forEach(b => b.setAttribute('aria-pressed', +b.dataset.v === (v ? 1 : 0))); if (v) audio(); }
function controls() {
  CARS.forEach((c, i) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = c.n; b.onclick = () => { me.kind = i; store.set('kind', i); buildCar(); swatch(); }; $('kinds').append(b); });
  [0, 2, 4, 5, 6, 8].forEach(i => { const b = document.createElement('button'); b.type = 'button'; b.dataset.i = i; b.ariaLabel = ['White', '', 'Silver', '', 'Black', 'Blue', 'Red', '', 'Green'][i]; b.style.background = '#' + PAINT[i].getHexString(); b.onclick = () => { me.paint = i; store.set('paint', i); buildCar(); swatch(); }; $('paints').append(b); }); swatch();
  bindSearch($('from'), $('fromL'), o => { startAt = o; placeAt(o.x, o.z); }); bindSearch($('q'), $('qL'), o => { mv.x = o.x; mv.z = o.z; mv.k = Math.max(mv.k, .8); setPick(o); });
  $('bDrive').onclick = () => begin({}); $('bPizza').onclick = () => begin({ pizza: 1 }); $('again').onclick = () => begin(lastMode); $('toMenu').onclick = menu; $('bMenu').onclick = menu; mini.onclick = () => openMap(!mapOpen); $('mapX').onclick = () => openMap(false); $('bCam').onclick = cycleCam; $('bTime').onclick = () => setTime(time + 1); [...$('snd').children].forEach(b => b.onclick = () => setSound(b.dataset.v === '1'));
  $('bGo').onclick = () => { endRace(); if (!setDest(pickd)) return toast('No road there'); openMap(false); }; $('bJump').onclick = () => { const p = pickd; endRace(); if (run.on) { run.on = false; $('run').hidden = true; setDest(null); } placeAt(p.x, p.z); if (dest) setDest(dest); openMap(false); };
  addEventListener('keydown', e => { if (e.target.tagName === 'INPUT') return; if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) && state === 'drive') e.preventDefault(); keys[e.code] = true; if (state === 'menu' && !e.repeat && /^(Key[WASD]|Arrow(Up|Down|Left|Right))$/.test(e.code)) { e.preventDefault(); return begin({}); } if (e.repeat || state !== 'drive') return; if (e.code === 'KeyM') openMap(!mapOpen); if (e.code === 'Escape') mapOpen ? openMap(false) : menu(); if (e.code === 'KeyC') cycleCam(); if (e.code === 'KeyT') setTime(time + 1); if (e.code === 'KeyN') setSound(!sound); if (e.code === 'KeyR') placeAt(me.x, me.z, { x: me.x + Math.cos(me.h) * 50, z: me.z + Math.sin(me.h) * 50 }); });
  addEventListener('keyup', e => keys[e.code] = false); addEventListener('blur', () => { for (const k in keys) keys[k] = false; touch.go = touch.stop = touch.steer = 0; }); document.addEventListener('pointerup', e => { if (e.target.closest?.('button')) e.target.closest('button').blur(); });
  const hold = (el, k) => { const f = v => e => { e.preventDefault(); touch[k] = v; el.classList.toggle('dn', !!v); if (v) el.setPointerCapture(e.pointerId); }; el.addEventListener('pointerdown', f(1)); el.addEventListener('pointerup', f(0)); el.addEventListener('pointercancel', f(0)); }; hold($('tGo'), 'go'); hold($('tStop'), 'stop');
  const st = $('tSteer'), knob = st.firstElementChild, mvS = e => { const r = st.getBoundingClientRect(), v = clamp((e.clientX - r.left) / r.width * 2 - 1, -1, 1); touch.steer = Math.sign(v) * Math.abs(v) ** 1.4; knob.style.left = 50 + v * 36 + '%'; }, end = () => { touch.steer = 0; knob.style.left = '50%'; }; st.addEventListener('pointerdown', e => { e.preventDefault(); st.setPointerCapture(e.pointerId); mvS(e); }); st.addEventListener('pointermove', e => { if (st.hasPointerCapture(e.pointerId)) mvS(e); }); st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
  const view = $('view'), drag = new Map(); let pinch = 0; // drag to look around, wheel or pinch to zoom
  view.addEventListener('pointerdown', e => { if (state !== 'drive') return; view.setPointerCapture(e.pointerId); drag.set(e.pointerId, [e.clientX, e.clientY]); look.hold = drag.size; pinch = 0; view.style.cursor = 'grabbing'; });
  view.addEventListener('pointermove', e => { const o = drag.get(e.pointerId); if (!o) return; if (drag.size === 1) { look.yaw += (e.clientX - o[0]) * .0062; look.yaw = Math.atan2(Math.sin(look.yaw), Math.cos(look.yaw)); look.pitch = clamp(look.pitch + (e.clientY - o[1]) * .0045, -.3, 1.25); } drag.set(e.pointerId, [e.clientX, e.clientY]); if (drag.size === 2) { const [a, b] = [...drag.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) look.zoom = clamp(look.zoom * pinch / d, .6, 4); pinch = d; } });
  const letGo = e => { drag.delete(e.pointerId); look.hold = drag.size; pinch = 0; if (!drag.size) view.style.cursor = ''; }; view.addEventListener('pointerup', letGo); view.addEventListener('pointercancel', letGo); view.addEventListener('contextmenu', e => e.preventDefault());
  view.addEventListener('wheel', e => { e.preventDefault(); if (state === 'drive') look.zoom = clamp(look.zoom * Math.exp(e.deltaY * .001), .6, 4); }, { passive: false });
  addEventListener('resize', size);
}

/* ---------- main loop ---------- */
let last = 0, slow = 0, frames = 0;
function frame(ms) {
  requestAnimationFrame(frame); const raw = Math.min(.25, (ms - last) / 1000 || .016), dt = Math.min(.1, raw); last = ms; if (document.hidden) return;
  if (!mapOpen) { const n = Math.ceil(dt / .017); for (let i = 0; i < n; i++) { drive(dt / n); bumpFriends(); } clock += dt; stepSignals(); stepTraffic(dt); stepTrains(dt); stepRun(dt); stepRace(dt); camera(dt, ms / 1000); }
  stepFriends(dt); stepInvite();
  streamChunks(me.x + me.vx * 2, me.z + me.vz * 2, 5); if (state !== 'menu') hud(dt); stepSound(dt); if (!mapOpen) renderer.render(scene, cam);
  // hold a playable frame rate by lowering resolution, then range
  if (++frames > 90 && !mapOpen) { slow = slow * .96 + raw * .04; if (slow > .03) { if (pr > .8) { pr = Math.max(.75, pr * .8); size(); } else if (Q.mid > 2) { Q.mid = 2; Q.far = 6; scene.fog.far = 1900; } else if (renderer.shadowMap.enabled && sun.castShadow) sun.castShadow = false; frames = 0; slow = 0; } }
}
const snapshot = () => ({ x: me.x, z: me.z, h: me.h, state, time, camMode });
async function start(old) {
  try { await loadWorld(p => { $('bar').style.width = p * 80 + '%'; }); } catch (e) { console.error(e); $('loadT').textContent = 'The map did not load. Reload to try again.'; return; }
  const tick = p => { $('bar').style.width = p + '%'; return new Promise(r => setTimeout(r, 0)); };
  makeMaterials(renderer.capabilities.getMaxAnisotropy()); await tick(86); makeThings(); buildCar(); makeSignals(); makeTraffic(); makeTrains(); await tick(90); makeMap(); try { await Promise.race([document.fonts.load('800 44px Barlow'), new Promise(r => setTimeout(r, 1500))]); } catch {} makeLabels(); controls(); setTime(0); setSound(sound); placeAt(2471, -460); size();
  if (old && old.x !== undefined) { me.x = old.x; me.z = old.z; me.h = camYaw = old.h; me.y = surfaceH(me.x, me.z, 1e9); setTime(old.time || 0); }
  for (let i = 0; i < 60 && streamChunks(me.x, me.z, 60) > 260; i++) await tick(90 + i / 6);
  for (const c of cars) spawn(c, true); $('load').hidden = true; menu(); if (old?.state === 'drive') { $('menu').hidden = true; document.body.classList.add('driving'); state = 'drive'; } requestAnimationFrame(frame);
}
/* ---------- tilt steering (phones) ---------- */
let tiltOn = false, steerBy = ['slider', 'stick'].includes(store.get('steer')) ? store.get('steer') : 'tilt';
function onTilt(e) {
  if (steerBy !== 'tilt' || e.beta == null || e.gamma == null) return;
  if (!tiltOn) { tiltOn = true; document.body.classList.add('tilt'); }
  const r = Math.PI / 180, b = e.beta * r, c = e.gamma * r, a = (screen.orientation?.angle ?? window.orientation ?? 0) * r;
  // how far "down" has swung toward the screen's right-hand side, which is the steering wheel angle
  const side = Math.cos(b) * Math.sin(c) * Math.cos(a) + Math.sin(b) * Math.sin(a), deg = Math.asin(clamp(side, -1, 1)) / r;
  touch.steer = Math.sign(deg) * clamp((Math.abs(deg) - 3) / 27, 0, 1);
}
function tiltStart() {
  if (!coarse) return;
  // stay whichever way up the phone is now, so steering can't flip the screen
  document.documentElement.requestFullscreen?.().then(() => screen.orientation.lock(screen.orientation.type)).catch(() => {});
  if (steerBy !== 'tilt' || !window.DeviceOrientationEvent) return;
  addEventListener('deviceorientation', onTilt); // adding the same listener again does nothing
  DeviceOrientationEvent.requestPermission?.().then(p => { if (p !== 'granted') toast('Tilt is off, so use the slider'); }, () => {}); // iPhones ask first
}
function setSteer(v) { steerBy = v; store.set('steer', v); tiltOn = false; touch.steer = touch.go = touch.stop = 0; document.body.classList.remove('tilt'); document.body.classList.toggle('stick', v === 'stick'); for (const b of $('steers').children) b.setAttribute('aria-pressed', b.dataset.v === v); }
for (const b of $('steers').children) b.onclick = () => { setSteer(b.dataset.v); if (steerBy === 'tilt') tiltStart(); };
setSteer(steerBy);
/* joystick: sideways steers, up goes, down brakes then reverses */
{
  const pad = $('tStick'), knob = pad.firstElementChild;
  const move = e => { const r = pad.getBoundingClientRect(); let x = (e.clientX - r.left) / r.width * 2 - 1, y = (e.clientY - r.top) / r.height * 2 - 1; const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
    touch.steer = Math.sign(x) * Math.abs(x) ** 1.4; touch.go = y < -.25 ? 1 : 0; touch.stop = y > .35 ? 1 : 0; knob.style.left = 50 + x * 32 + '%'; knob.style.top = 50 + y * 32 + '%'; };
  const end = () => { touch.steer = touch.go = touch.stop = 0; knob.style.left = knob.style.top = '50%'; };
  pad.addEventListener('pointerdown', e => { e.preventDefault(); pad.setPointerCapture(e.pointerId); move(e); });
  pad.addEventListener('pointermove', e => { if (pad.hasPointerCapture(e.pointerId)) move(e); });
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(n, end);
}
/* ---------- friends: rooms joined by code ---------- */
const ROOMS = /^(localhost|127\.)/.test(location.hostname) ? 'ws://localhost:8787' : 'wss://drive-api.jackbuzzie.com';
const friends = new Map(); let ws = null, code = '', sent = '', sentAt = 0;
function nameTag(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d'); g.font = '800 48px Barlow,sans-serif';
  const w = Math.min(500, g.measureText(text).width + 44); g.fillStyle = '#00693e'; g.fillRect((512 - w) / 2, 8, w, 80); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 52, w - 24);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false })); s.scale.set(6, 1.125, 1); s.position.y = 3; return s;
}
function addFriend(p) { const f = { name: p.name, g: new THREE.Group(), to: null, look: '' }; f.g.visible = false; scene.add(f.g); friends.set(p.id, f); if (p.p) moveFriend(f, p.p); }
function moveFriend(f, [x, z, y, h, kind, paint]) {
  if (!CARS[kind] || !PAINT[paint]) return;
  if (f.look !== kind + ':' + paint) { f.look = kind + ':' + paint; f.g.clear(); const m = M.car.clone(); m.color.copy(PAINT[paint]); const b = new THREE.Mesh(carGeo(kind), m); b.castShadow = true; f.g.add(b, nameTag(f.name)); }
  if (!f.to || Math.hypot(x - f.g.position.x, z - f.g.position.z) > 40) { f.g.position.set(x, y, z); f.g.rotation.y = -h; }
  const now = performance.now(), t = Math.max(.08, (now - (f.at || 0)) / 1000); f.at = now;
  const jumped = !f.to || Math.hypot(x - f.to.x, z - f.to.z) > 40; f.v = jumped || t > 1 ? [0, 0] : [(x - f.to.x) / t, (z - f.to.z) / t]; if (jumped) f.solid = false;
  f.to = { x, y, z, h }; f.g.visible = true;
}
// each player's game pushes its own car off the others. A car that starts or lands on top of you stays passable until you're apart.
let lastAt = [0, 0];
// collision is chosen by whoever creates the room; outside a room the switch sets what your next room starts with
let myHit = store.get('hit') !== '0', roomHit = true, host = false;
function showHit() { const on = code ? roomHit : myHit; for (const b of $('hit').children) { b.setAttribute('aria-pressed', b.dataset.v === (on ? '1' : '0')); b.disabled = !!code && !host; } $('hitNote').hidden = !code || host; }
function bumpFriends() {
  if (Math.hypot(me.x - lastAt[0], me.z - lastAt[1]) > 8) for (const f of friends.values()) f.solid = false;
  lastAt = [me.x, me.z]; if (state !== 'drive' || (code && !roomHit)) return;
  for (const f of friends.values()) {
    if (!f.to) continue; const p = f.g.position, h = -f.g.rotation.y, hits = [];
    if (Math.hypot(p.x - me.x, p.z - me.z) < 7 && Math.abs(p.y - me.y) < 2.5) for (const a of [1.15, -1.15]) for (const b of [1.15, -1.15]) { const dx = me.x + Math.cos(me.h) * a - p.x - Math.cos(h) * b, dz = me.z + Math.sin(me.h) * a - p.z - Math.sin(h) * b, d = Math.hypot(dx, dz) || 1; if (d < 1.95) hits.push([dx / d, dz / d, (1.95 - d) * .3]); }
    if (!hits.length) { f.solid = true; continue; }
    if (!f.solid) continue;
    const [vx, vz] = performance.now() - f.at < 300 ? f.v : [0, 0]; me.vx -= vx; me.vz -= vz; for (const n of hits) knock(n, .6); me.vx += vx; me.vz += vz;
  }
}
function dropFriend(id) { const f = friends.get(id); if (f) scene.remove(f.g); friends.delete(id); }
function stepFriends(dt) {
  const k = Math.min(1, dt * 12);
  for (const f of friends.values()) { if (!f.to) continue; const p = f.g.position; p.x += (f.to.x - p.x) * k; p.y += (f.to.y - p.y) * k; p.z += (f.to.z - p.z) * k; const r = -f.to.h - f.g.rotation.y; f.g.rotation.y += Math.atan2(Math.sin(r), Math.cos(r)) * k; }
  if (ws?.readyState !== 1 || !code) return;
  const now = performance.now(), r = v => Math.round(v * 100) / 100, msg = JSON.stringify({ p: [r(me.x), r(me.z), r(me.y), r(me.h), me.kind, me.paint] });
  if (now - sentAt > 100 && (msg !== sent || now - sentAt > 5000)) { ws.send(msg); sent = msg; sentAt = now; }
}
function friendDots(g, r) { for (const f of friends.values()) { if (!f.to) continue; g.beginPath(); g.arc(f.g.position.x, f.g.position.z, r, 0, 7); g.fillStyle = '#00693e'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = r / 3; g.stroke(); } }
function roomUI(note = '') {
  const n = friends.size + 1; $('roomIn').hidden = !!code; $('roomOn').hidden = !code;
  $('roomT').textContent = code ? `Room ${code} | ${n} ${n === 1 ? 'player' : 'players'}` : ''; $('roomE').textContent = note; $('roomE').hidden = !note;
  $('room').textContent = code ? `Room ${code} | ${n}` : ''; $('room').hidden = !code;
}
function leaveRoom(note) { const old = ws; ws = null; code = ''; host = false; showHit(); old?.close(); for (const id of [...friends.keys()]) dropFriend(id); roomUI(note); }
function joinRoom(want, create) {
  const name = $('nick').value.trim(); if (!name) return roomUI('Enter a nickname.');
  if (!/^[A-Z2-9]{5}$/.test(want)) return roomUI('Room codes are 5 characters.');
  leaveRoom('Connecting…'); store.set('nick', name);
  const s = ws = new WebSocket(`${ROOMS}/room/${want}?name=${encodeURIComponent(name)}${create ? `&new=1&hit=${myHit ? 1 : 0}` : ''}`); let why = '';
  s.onmessage = e => { if (s !== ws) return; const m = JSON.parse(e.data);
    if (m.err) why = m.err;
    else if (m.ok) { code = want; sent = ''; host = !!create; roomHit = m.hit !== 0; showHit(); m.players.forEach(addFriend); roomUI(); }
    else if (m.hit === 0 || m.hit === 1) { roomHit = !!m.hit; showHit(); toast(`Collision ${roomHit ? 'on' : 'off'}`); }
    else if (m.join) { addFriend(m.join); sent = ''; roomUI(); toast(`${m.join.name} joined`); }
    else if (m.left) { const f = friends.get(m.left); if (f) toast(`${f.name} left`); dropFriend(m.left); roomUI(); }
    else { const f = friends.get(m.id); if (!f) return;
      if (m.race) challenged(f.name, m.race === 1 ? 'comenarra' : m.race); else if (m.done) { if (race.on && race.vs && (m.of || 'comenarra') === race.id) race.beaten++; toast(`${f.name} finished in ${secs(m.done)}`, 4); } else moveFriend(f, m.p); } };
  s.onclose = () => { if (s === ws) leaveRoom(why || (code ? 'Disconnected from the room.' : 'Could not connect. Try again.')); };
}
function challenged(name, id) { const r = raceInfo(String(id)); if (!r || (race.on && race.vs)) return; invite = { id, go: performance.now() + 10000 }; $('chT').textContent = `${name} challenged you: ${r.name} ${r.way}`; $('challenge').hidden = false; }
function stepInvite() { if (!invite) return; const left = (invite.go - performance.now()) / 1000; if (left < .5) { invite = null; $('challenge').hidden = true; } else $('chYes').textContent = `Race (${Math.ceil(left)})`; }
$('chYes').onclick = () => { const { id, go } = invite; if (mapOpen) openMap(false); begin({ race: id, go }); };
$('chNo').onclick = () => { invite = null; $('challenge').hidden = true; };
/* online leaderboard for the race: one best time per nickname, with a board each for traffic on and off */
const boardURL = () => ROOMS.replace(/^ws/, 'http') + '/race';
let myTime = 0, myTraffic = true, shown = true, added = false, asked = 0;
async function board(body) {
  const n = ++asked; $('lb').replaceChildren(); $('lbNote').textContent = 'Loading…';
  for (const b of $('lbTabs').children) b.setAttribute('aria-pressed', (b.dataset.v === '1') === shown);
  $('lbAdd').hidden = !myTime || added || shown !== myTraffic || $('lbRace').value !== race.id;
  try {
    const r = await (await fetch(body ? boardURL() : `${boardURL()}?traffic=${shown ? 1 : 0}&race=${$('lbRace').value}`, body ? { method: 'POST', body: JSON.stringify(body) } : {})).json(); if (n !== asked) return; if (r.err) return void ($('lbNote').textContent = r.err);
    $('lb').replaceChildren(...r.top.map(x => { const li = document.createElement('li'), s = document.createElement('span'); s.textContent = secs(x.time); li.append(x.name, s); return li; }));
    if (body) { added = true; $('lbAdd').hidden = true; }
    $('lbNote').textContent = body ? 'Added.' : r.top.length ? '' : 'No times yet.';
  } catch { if (n === asked) $('lbNote').textContent = 'Could not reach the leaderboard.'; }
}
function raceBoard(time, withTraffic, id = race.id) { $('lbRace').value = id; myTime = time; myTraffic = shown = withTraffic; added = false; $('again').textContent = 'Go again'; $('lbBox').hidden = false; $('lbName').value = store.get('nick') || ''; board(); }
for (const b of $('lbTabs').children) b.onclick = () => { shown = b.dataset.v === '1'; board(); };
$('lbSend').onclick = () => { const name = $('lbName').value.trim(); if (!name) return void ($('lbNote').textContent = 'Enter a nickname.'); store.set('nick', name); board({ name, time: myTime, traffic: myTraffic, race: race.id }); };
$('lbName').onkeydown = e => { e.stopPropagation(); if (e.key === 'Enter') $('lbSend').click(); };
// race tab: pick a road, then a direction, then Start
let sel = RACES.findIndex(r => r[0] === store.get('pick')), back = 0; if (sel < 0) sel = 0;
const picked = () => RACES[sel][0] + (back ? '-r' : '');
function drawRaces() {
  [...$('races').children].forEach((b, i) => b.setAttribute('aria-pressed', i === sel));
  [...$('ways').children].forEach((b, i) => { b.textContent = RACES[sel][3 + i][3]; b.setAttribute('aria-pressed', i === back); });
}
RACES.forEach(([id, name, , ...dirs], n) => {
  const row = document.createElement('button'), label = document.createElement('span'), len = document.createElement('small'); row.type = 'button'; row.className = 'item'; label.textContent = name; len.textContent = `${Math.max(dirs[0][2], dirs[1][2])} km`; row.append(label, len);
  row.onclick = () => { sel = n; store.set('pick', id); drawRaces(); }; $('races').append(row);
  dirs.forEach(([, , , way], i) => $('lbRace').add(new Option(`${name} | ${way}`, i ? id + '-r' : id)));
});
[0, 1].forEach(i => { const b = document.createElement('button'); b.type = 'button'; b.onclick = () => { back = i; drawRaces(); }; $('ways').append(b); });
drawRaces();
$('bStart').onclick = () => begin({ race: picked() });
$('lbRace').onchange = () => { lastMode = { race: $('lbRace').value }; board(); };
$('bBoard').onclick = () => { $('menu').hidden = true; state = 'over'; lastMode = { race: picked() }; $('overT').textContent = 'Leaderboard'; $('overB').textContent = ''; raceBoard(0, traffic, picked()); $('again').textContent = 'Race'; $('over').hidden = false; };
const setTraffic = v => { traffic = v; store.set('traffic', v ? '1' : '0'); for (const b of $('traf').children) b.setAttribute('aria-pressed', b.dataset.v === (v ? '1' : '0')); };
for (const b of $('traf').children) b.onclick = () => setTraffic(b.dataset.v === '1');
for (const b of $('hit').children) b.onclick = () => { const on = b.dataset.v === '1'; if (code) { roomHit = on; if (ws?.readyState === 1) ws.send(JSON.stringify({ hit: on ? 1 : 0 })); } else { myHit = on; store.set('hit', on ? '1' : '0'); } showHit(); };
showHit();
setTraffic(traffic);
// iPhones can still zoom on a double tap, so the steering and pedals cancel the browser's own touch handling
for (const type of ['touchstart', 'touchend']) $('touch').addEventListener(type, e => e.preventDefault(), { passive: false });
document.addEventListener('dblclick', e => e.preventDefault(), { passive: false });
$('nick').value = store.get('nick') || '';
$('bRoomDrive').onclick = () => begin({});
// menu tabs and the settings panel
const showTab = id => { for (const b of $('tabs').children) { const on = b.dataset.t === id; b.setAttribute('aria-pressed', on); $(b.dataset.t).hidden = !on; } };
for (const b of $('tabs').children) b.onclick = () => showTab(b.dataset.t);
const showSettings = on => { $('set').hidden = !on; $('main').hidden = on; $('bSet').setAttribute('aria-expanded', on); };
$('bSet').onclick = () => showSettings($('set').hidden); $('bSetX').onclick = () => showSettings(false);
showTab('pDrive');
$('bCreate').onclick = () => { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; joinRoom([...crypto.getRandomValues(new Uint32Array(5))].map(n => A[n % A.length]).join(''), true); };
$('bJoin').onclick = () => joinRoom($('code').value.trim().toUpperCase(), false);
$('bLeave').onclick = () => leaveRoom();
const step = dt => { drive(dt); clock += dt; stepSignals(); stepTraffic(dt); stepTrains(dt); };
window.GAME = { race, me, look, step, camera, toast,  cars, trains, setDest, placeAt, search, renderer, keys, cam, run, setTime, cycleCam, get route() { return route; }, get state() { return state; } };
const hot = window.claude?.hot; hot?.snapshot?.(snapshot); hot?.ready ? hot.ready(start) : start(hot?.data ?? {});
}
