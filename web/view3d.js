/* 3D factory view of the line, driven by the LineSim model (three.js r147). */
(function () {
  "use strict";
  const T = window.THREE;
  if (!T) return;

  // ---------- layout in metres ----------
  const YT = 0.85, YR = 0.35, ZA = 3, ZB = -3, ZS = 0.78;
  const X_L1 = 0, X_E1 = 21.6, X_E2 = 1.0, X_L2 = 21.0, X_RX = -1.3;
  let IX = [];
  let L, n, nl, tiers, scene, cam, ren, ctl, host, pals = [], stLamps = [], inLamps = [], panLamps = [], ops = [], carE1 = [], carE2 = [], plat1, plat2, labels = [], follow = -1, built = false, camAnim = null;

  const stX = (i) => 1.6 + i * (18.2 / Math.max(1, n - 1));
  const slotX = (s) => 2.6 + s * 1.12 + Math.floor(s / 3) * 0.3;
  const tierOf = (i) => tiers - 1 - Math.floor(i / 2);
  const tierY = (t) => YT + t * 1.05;
  const sideZ = (i) => (i % 2 === 0 ? ZS : -ZS);
  const RET = [[X_L2, YR, ZB], [X_RX, YR, ZB], [X_RX, YR, ZA], [X_L1, YR, ZA]];

  function backAlong(path, d) {
    for (let i = path.length - 1; i > 0; i--) {
      const a = path[i], b = path[i - 1], len = Math.hypot(b[0] - a[0], b[2] - a[2]);
      if (d <= len) { const u = d / len; return [a[0] + u * (b[0] - a[0]), a[1], a[2] + u * (b[2] - a[2])]; }
      d -= len;
    }
    return path[0];
  }
  function pt(key, pal) {
    if (key[0] === "S") return [stX(+key.slice(1)), YT, ZA];
    if (key[0] === "I") return [IX[+key.slice(1)], YT, ZB];
    if (key.startsWith("E1:")) { const i = +key.slice(3); return [X_E1, tierY(tierOf(i)), sideZ(i)]; }
    if (key.startsWith("E2:")) { const i = +key.slice(3); return [X_E2, tierY(tierOf(i)), sideZ(i)]; }
    switch (key) {
      case "L1": return [X_L1, YT, ZA];
      case "retEnd": { const q = pal ? L.waitL1.indexOf(pal) : -1; return q <= 0 ? [X_L1, YR, ZA] : backAlong(RET, Math.min(q * 0.82, 27)); }
      case "D1": return [X_E1, YT, ZA];
      case "E1b": return [X_E1, YT, 1.7];
      case "slot": { const s = pal && L.slotPos(pal); return s ? [slotX(s.slot), tierY(tierOf(s.line)), sideZ(s.line)] : [X_E1, YT, 1.7]; }
      case "slotNow": { const s = pal && pal.slotSnap; return s ? [slotX(s.slot), tierY(tierOf(s.line)), sideZ(s.line)] : [X_E2, YT, -1.7]; }
      case "E2t": return [X_E2, YT, -1.7];
      case "D2": return [X_E2, YT, ZB];
      case "L2": return [X_L2, YT, ZB];
      case "L2b": return [X_L2, YR, ZB];
      case "R1": return [X_RX, YR, ZB];
      case "R2": return [X_RX, YR, ZA];
    }
    return [0, 0, 0];
  }
  function poly(c, f) {
    const d = [0];
    for (let i = 1; i < c.length; i++) d.push(d[i - 1] + Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1], c[i][2] - c[i - 1][2]));
    const want = f * (d[d.length - 1] || 1);
    for (let i = 1; i < c.length; i++) if (d[i] >= want) {
      const u = (want - d[i - 1]) / ((d[i] - d[i - 1]) || 1);
      return [0, 1, 2].map((k) => c[i - 1][k] + u * (c[i][k] - c[i - 1][k]));
    }
    return c[c.length - 1];
  }
  function palPos(pal) {
    const sg = pal.seg, now = L.env.now;
    if (sg && now < sg.t1 && sg.pts.length > 1) return poly(sg.pts.map((k) => pt(k, pal)), Math.max(0, (now - sg.t0) / (sg.t1 - sg.t0)));
    if (pal.where === "rack") return pt("slot", pal);
    return pt(sg ? sg.pts[sg.pts.length - 1] : "retEnd", pal);
  }

  // ---------- materials ----------
  const M = {};
  function mats() {
    const S = (c, o) => new T.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.6, metalness: 0.1 }, o || {}));
    M.alu = S(0xc9ced3, { metalness: 0.55, roughness: 0.35 });
    M.aluDark = S(0x8d949b, { metalness: 0.5, roughness: 0.4 });
    M.belt = S(0x3f6b4f, { roughness: 0.85 });
    M.beltGrey = S(0x5a6066, { roughness: 0.85 });
    M.roller = S(0xe8681f, { roughness: 0.5 });
    M.pallet = S(0x3b3f44, { roughness: 0.7 });
    M.inv = S(0xf4f5f6, { roughness: 0.45 });
    M.invGrey = S(0xc5c9cc, { roughness: 0.5 });
    M.yellow = S(0xf2c200, { roughness: 0.5 });
    M.lane = S(0xd9a900, { roughness: 0.8 });
    M.motor = S(0x6e7a86, { metalness: 0.4, roughness: 0.45 });
    M.floor = S(0xdfe2e0, { roughness: 0.9 });
    M.wall = S(0xf1f2f0, { roughness: 1 });
    M.cab = S(0xb8bdc2, { metalness: 0.3, roughness: 0.5 });
    M.skin = S(0xb57a52);
    M.shirt = S(0x2d5f9e); M.shirt2 = S(0x6b7c8f); M.pants = S(0x2a2f3a); M.hair = S(0x1c1a18);
    M.board = S(0xffffff, { roughness: 0.8 });
    M.box = S(0xc8a06a, { roughness: 0.9 });
    const mesh = new T.CanvasTexture(meshCanvas()); mesh.wrapS = mesh.wrapT = T.RepeatWrapping;
    M.mesh = new T.MeshStandardMaterial({ color: 0xf2c200, map: mesh, alphaMap: mesh, transparent: true, side: T.DoubleSide, roughness: 0.6, depthWrite: false });
    M.mesh.userData.tex = mesh;
  }
  function meshCanvas() {
    const c = document.createElement("canvas"); c.width = c.height = 64; const g = c.getContext("2d");
    g.fillStyle = "#000"; g.fillRect(0, 0, 64, 64); g.strokeStyle = "#fff"; g.lineWidth = 3;
    for (let i = 0; i <= 64; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 64); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(64, i); g.stroke(); }
    return c;
  }
  function textTex(lines, w, h, bg, fg, size) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d");
    g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle";
    lines.forEach((t, i) => { g.font = `${i ? 400 : 700} ${i ? size * 0.62 : size}px IBM Plex Sans, Arial, sans-serif`; g.fillText(t, w / 2, h / 2 + (i - (lines.length - 1) / 2) * size * 1.1); });
    const t = new T.CanvasTexture(c); t.anisotropy = 4; return t;
  }

  // ---------- helpers ----------
  const G = {};
  function box(w, h, d, m, x, y, z, parent, shadow) {
    const k = w + "," + h + "," + d; G[k] = G[k] || new T.BoxGeometry(w, h, d);
    const o = new T.Mesh(G[k], m); o.position.set(x, y, z);
    if (shadow !== false) { o.castShadow = true; o.receiveShadow = true; }
    (parent || scene).add(o); return o;
  }
  function beam(x1, y1, z1, x2, y2, z2, s, m) {
    const dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1), dz = Math.abs(z2 - z1);
    return box(Math.max(dx, s), Math.max(dy, s), Math.max(dz, s), m || M.alu, (x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
  }
  function rollers(x1, x2, y, z, w, step) {
    const geo = new T.CylinderGeometry(0.03, 0.03, w, 10); geo.rotateX(Math.PI / 2);
    const cnt = Math.floor(Math.abs(x2 - x1) / step) + 1, im = new T.InstancedMesh(geo, M.roller, cnt), m4 = new T.Matrix4();
    for (let i = 0; i < cnt; i++) { m4.makeTranslation(Math.min(x1, x2) + i * step, y, z); im.setMatrixAt(i, m4); }
    im.receiveShadow = true; scene.add(im);
  }
  // a straight belt conveyor along x, with aluminium frame and legs
  function conveyorX(x1, x2, y, z, w, beltMat) {
    const len = x2 - x1, cx = (x1 + x2) / 2;
    box(len, 0.03, w - 0.06, beltMat, cx, y - 0.04, z);
    box(len, 0.1, 0.05, M.alu, cx, y - 0.02, z + w / 2);
    box(len, 0.1, 0.05, M.alu, cx, y - 0.02, z - w / 2);
    for (let x = x1; x <= x2 + 0.01; x += Math.max(1.2, len / Math.ceil(len / 1.6))) {
      beam(x, 0, z + w / 2, x, y - 0.06, z + w / 2, 0.05); beam(x, 0, z - w / 2, x, y - 0.06, z - w / 2, 0.05);
      box(0.05, 0.04, w, M.aluDark, x, 0.18, z);
    }
  }
  function conveyorZ(z1, z2, y, x, w, beltMat) {
    const len = Math.abs(z2 - z1), cz = (z1 + z2) / 2;
    box(w - 0.06, 0.03, len, beltMat, x, y - 0.04, cz);
    box(0.05, 0.1, len, M.alu, x + w / 2, y - 0.02, cz); box(0.05, 0.1, len, M.alu, x - w / 2, y - 0.02, cz);
    for (let z = Math.min(z1, z2); z <= Math.max(z1, z2) + 0.01; z += 1.5) { beam(x + w / 2, 0, z, x + w / 2, y - 0.06, z, 0.05); beam(x - w / 2, 0, z, x - w / 2, y - 0.06, z, 0.05); }
  }
  function fence(x1, z1, x2, z2, h) {
    const len = Math.hypot(x2 - x1, z2 - z1), ang = Math.atan2(z2 - z1, x2 - x1);
    const t = M.mesh.userData.tex; const pl = new T.Mesh(new T.PlaneGeometry(len, h - 0.1), M.mesh);
    pl.position.set((x1 + x2) / 2, h / 2 + 0.05, (z1 + z2) / 2); pl.rotation.y = -ang; scene.add(pl);
    pl.material = M.mesh.clone(); pl.material.map = t.clone(); pl.material.alphaMap = pl.material.map; pl.material.map.needsUpdate = true; pl.material.map.repeat.set(len * 6, (h - 0.1) * 6);
    const k = Math.max(1, Math.round(len / 1.4));
    for (let i = 0; i <= k; i++) { const u = i / k; beam(x1 + u * (x2 - x1), 0, z1 + u * (z2 - z1), x1 + u * (x2 - x1), h, z1 + u * (z2 - z1), 0.05, M.yellow); }
    const top = box(len, 0.04, 0.04, M.yellow, (x1 + x2) / 2, h, (z1 + z2) / 2); top.rotation.y = -ang;
    const bot = box(len, 0.04, 0.04, M.yellow, (x1 + x2) / 2, 0.1, (z1 + z2) / 2); bot.rotation.y = -ang;
  }
  function geared(x, y, z, rotY) {
    const g = new T.Group(); g.position.set(x, y, z); g.rotation.y = rotY || 0; scene.add(g);
    box(0.28, 0.26, 0.3, M.motor, 0, 0, 0, g);
    const cyl = new T.Mesh(new T.CylinderGeometry(0.11, 0.11, 0.34, 18), M.motor); cyl.rotation.z = Math.PI / 2; cyl.position.set(0.3, 0.02, 0); cyl.castShadow = true; g.add(cyl);
    box(0.06, 0.2, 0.2, M.aluDark, 0.48, 0.02, 0, g);
  }
  function tower(x, top, name) {
    const hx = 0.62, hz = 1.35;
    for (const sx of [-hx, hx]) for (const sz of [-hz, hz]) beam(x + sx, 0, sz, x + sx, top, sz, 0.08);
    for (const y of [0.15, top]) { beam(x - hx, y, -hz, x + hx, y, -hz, 0.07); beam(x - hx, y, hz, x + hx, y, hz, 0.07); beam(x - hx, y, -hz, x - hx, y, hz, 0.07); beam(x + hx, y, -hz, x + hx, y, hz, 0.07); }
    for (let t = 0; t < tiers; t++) { const y = tierY(t) - 0.12; beam(x - hx, y, -hz, x - hx, y, hz, 0.04, M.aluDark); beam(x + hx, y, -hz, x + hx, y, hz, 0.04, M.aluDark); }
    geared(x - 0.25, top + 0.2, -0.6); geared(x - 0.25, top + 0.2, 0.6); geared(x + 0.3, top + 0.2, 0, Math.PI);
    const cars = [];
    for (const z of [ZS, -ZS]) {
      const c = new T.Group(); scene.add(c); c.position.set(x, YT, z);
      box(1.0, 0.05, 0.72, M.aluDark, 0, -0.06, 0, c); rollerBed(c);
      box(0.04, 0.36, 0.72, M.alu, -0.5, 0.12, 0, c).visible = true; box(0.04, 0.36, 0.72, M.alu, 0.5, 0.12, 0, c);
      cars.push(c);
    }
    label(name, x, top + 0.75, 0);
    return cars;
  }
  function rollerBed(parent) {
    for (let i = -0.4; i <= 0.41; i += 0.13) { const r = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.66, 8), M.roller); r.rotation.x = Math.PI / 2; r.position.set(i, -0.02, 0); parent.add(r); }
  }
  function label(text, x, y, z, sub, small) {
    const c = document.createElement("canvas"), g = c.getContext("2d"), fs = small ? 34 : 42;
    g.font = `700 ${fs}px IBM Plex Sans, Arial, sans-serif`; let w = g.measureText(text).width;
    if (sub) { g.font = `400 ${fs * 0.66}px IBM Plex Sans, Arial, sans-serif`; w = Math.max(w, g.measureText(sub).width); }
    c.width = Math.ceil(w + 40); c.height = sub ? Math.round(fs * 2.2) : Math.round(fs * 1.5);
    g.fillStyle = "rgba(22,50,92,0.9)"; g.beginPath(); g.roundRect ? g.roundRect(0, 0, c.width, c.height, 10) : g.rect(0, 0, c.width, c.height); g.fill();
    g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `700 ${fs}px IBM Plex Sans, Arial, sans-serif`; g.fillText(text, c.width / 2, sub ? fs * 0.75 : c.height / 2);
    if (sub) { g.font = `400 ${fs * 0.66}px IBM Plex Sans, Arial, sans-serif`; g.fillText(sub, c.width / 2, fs * 1.6); }
    const tex = new T.CanvasTexture(c); tex.minFilter = T.LinearFilter;
    const sp = new T.Sprite(new T.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
    const k = 0.0003; sp.scale.set(c.width * k, c.height * k, 1); sp.center.set(0.5, 0);
    sp.position.set(x, y, z); sp.renderOrder = 10; scene.add(sp); labels.push(sp); return sp;
  }
  function person(x, z, faceZ, shirt) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = faceZ > 0 ? 0 : Math.PI; scene.add(g);
    box(0.13, 0.82, 0.16, M.pants, -0.09, 0.41, 0, g); box(0.13, 0.82, 0.16, M.pants, 0.09, 0.41, 0, g);
    box(0.4, 0.6, 0.22, shirt, 0, 1.12, 0, g);
    const head = new T.Mesh(new T.SphereGeometry(0.12, 16, 12), M.skin); head.position.set(0, 1.56, 0); head.castShadow = true; g.add(head);
    const hair = new T.Mesh(new T.SphereGeometry(0.125, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.hair); hair.position.set(0, 1.58, -0.01); g.add(hair);
    const arms = [];
    for (const s of [-1, 1]) {
      const a = new T.Group(); a.position.set(s * 0.25, 1.38, 0); g.add(a);
      box(0.1, 0.55, 0.11, shirt, 0, -0.26, 0, a); const hnd = box(0.09, 0.1, 0.1, M.skin, 0, -0.56, 0, a); hnd.castShadow = false;
      a.rotation.x = 0.55; arms.push(a);
    }
    return { g: g, arms: arms, ph: Math.random() * 6 };
  }
  function lamp(x, y, z) {
    const m = new T.MeshStandardMaterial({ color: 0x9aa0a6, emissive: 0x000000, roughness: 0.3 });
    const o = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 0.12, 12), m); o.position.set(x, y, z); scene.add(o);
    beam(x, y - 0.06, z, x, y - 0.5, z, 0.025, M.aluDark); return m;
  }

  // ---------- build ----------
  function build(line) {
    L = line; n = L.p.stations; nl = L.p.lines; tiers = Math.ceil(nl / 2);
    const m = L.I.length; IX = []; for (let j = 0; j < m; j++) IX.push(2.6 + j * (17.0 / Math.max(1, m - 1)));
    if (!scene) init();
    while (scene.children.length) scene.remove(scene.children[0]);
    labels = []; pals = []; stLamps = []; inLamps = []; panLamps = []; ops = [];
    lights();
    // hall
    const floor = new T.Mesh(new T.PlaneGeometry(80, 40), M.floor); floor.rotation.x = -Math.PI / 2; floor.position.set(10, 0, 0); floor.receiveShadow = true; scene.add(floor);
    for (const z of [5.4, -5.4]) box(34, 0.005, 0.08, M.lane, 10.5, 0.003, z, null, false);
    for (const x of [-4.2, 25.2]) box(0.08, 0.005, 10.8, M.lane, x, 0.003, 0, null, false);
    for (let x = -8; x <= 30; x += 9) box(0.5, 7, 0.5, M.wall, x, 3.5, -11);
    // Line 1 assembly
    conveyorX(-0.5, X_E1 - 0.6, YT, ZA, 0.82, M.belt);
    conveyorX(X_E1 - 0.6, X_E1 + 0.5, YT, ZA, 0.82, M.beltGrey);
    for (let i = 0; i < n; i++) {
      const x = stX(i);
      box(0.9, 0.04, 0.55, M.alu, x, 0.95, ZA + 0.75); beam(x - 0.4, 0, ZA + 0.98, x - 0.4, 0.93, ZA + 0.98, 0.04); beam(x + 0.4, 0, ZA + 0.98, x + 0.4, 0.93, ZA + 0.98, 0.04);
      beam(x, YT, ZA - 0.5, x, 2.3, ZA - 0.5, 0.05);
      const b = new T.Mesh(new T.PlaneGeometry(0.75, 0.42), new T.MeshStandardMaterial({ map: textTex(["S" + (i + 1), stationName(i)], 256, 144, "#ffffff", "#16325c", 64), roughness: 0.8 }));
      b.position.set(x, 2.35, ZA - 0.47); scene.add(b);
      stLamps.push(lamp(x + 0.34, 1.55, ZA - 0.5));
      ops.push(person(x, ZA + 1.25, -1, M.shirt));
      box(0.2, 0.12, 0.14, M.cab, x - 0.25, 1.03, ZA + 0.75);
    }
    label("Line 1: assembly", stX(Math.floor(n / 2)), 3.1, ZA, `${n} stations, 2 min takt, VFD 7`);
    // Lifter 1
    conveyorZ(ZA - 0.5, ZA + 0.5, YR, X_RX, 0.82, M.beltGrey);
    tinyLift(X_L1, ZA, "Lifter 1");
    // Aging rack: posts at panel joints, orange roller beds per tier
    const xs = [], x0 = slotX(0) - 0.75, x1 = X_E1 - 0.75;
    for (let k = 0; k <= 5; k++) xs.push(k === 0 ? x0 : k === 5 ? x1 : (slotX(3 * k - 1) + slotX(3 * k)) / 2);
    const top = tierY(tiers - 1) + 0.55;
    for (const z of [ZS + 0.45, ZS - 0.45, -ZS + 0.45, -ZS - 0.45]) {
      for (const x of xs) beam(x, 0, z, x, top, z, 0.07);
      for (let t = 0; t < tiers; t++) beam(x0, tierY(t) - 0.08, z, x1, tierY(t) - 0.08, z, 0.06);
      beam(x0, top, z, x1, top, z, 0.06);
    }
    for (let i = 0; i < nl; i++) {
      const y = tierY(tierOf(i)) - 0.07, z = sideZ(i);
      rollers(x0 + 0.1, x1 - 0.1, y, z, 0.78, 0.22);
      const row = [];
      for (let k = 0; k < 5; k++) row.push(lamp(slotX(3 * k) - 0.2, y + 0.62, z + (z > 0 ? 0.44 : -0.44)));
      panLamps.push(row);
      label(`Aging line ${i + 1}`, x0 - 0.5, y + 0.15, z + (z > 0 ? 0.5 : -0.5), null, true);
    }
    for (let t = 0; t < tiers; t++) {   // overhead power trunking per tier
      box(x1 - x0, 0.08, 0.16, M.aluDark, (x0 + x1) / 2, tierY(t) + 0.82, 0);
    }
    label("Aging rack", (x0 + x1) / 2, top + 0.7, 0, `${nl} lines × 15 pallets = ${nl * 15}, ${L.p.agingH} h at rated load`);
    // elevators + fences
    const topE = tierY(tiers - 1) + 0.9;
    carE1 = tower(X_E1, topE, "Elevator 1");
    carE2 = tower(X_E2, topE, "Elevator 2");
    fence(X_E1 + 1.3, -2.1, X_E1 + 1.3, 2.1, 2.0); fence(X_E1 - 0.9, -2.1, X_E1 + 1.3, -2.1, 2.0);
    fence(X_E2 - 1.25, -2.1, X_E2 - 1.25, 2.1, 2.0); fence(X_E2 - 1.25, 2.1, X_E2 + 0.9, 2.1, 2.0);
    // Diverters
    conveyorZ(ZA - 0.4, 1.4, YT, X_E1, 0.82, M.beltGrey); label("Diverter 1", X_E1 + 0.9, 1.3, ZA + 0.2, null, true);
    conveyorZ(ZB + 0.4, -1.4, YT, X_E2, 0.82, M.beltGrey); label("Diverter 2", X_E2 - 0.9, 1.3, ZB - 0.2, null, true);
    // Line 4 inspection
    conveyorX(X_E2 - 0.4, X_L2 - 0.5, YT, ZB, 0.82, M.belt);
    const gn = ["electrical test", "functional", "visual", "label & pack"], gs = window.LineSim.inspGroups(m), gOf = [];
    gs.forEach((c, g) => { for (let k = 0; k < c; k++) gOf.push([g, k]); });
    IX.forEach((x, j) => {
      box(0.9, 0.04, 0.55, M.alu, x, 0.95, ZB - 0.75); beam(x - 0.4, 0, ZB - 0.98, x - 0.4, 0.93, ZB - 0.98, 0.04); beam(x + 0.4, 0, ZB - 0.98, x + 0.4, 0.93, ZB - 0.98, 0.04);
      box(0.42, 0.3, 0.3, M.cab, x - 0.2, 1.12, ZB - 0.8);
      const scr = box(0.36, 0.22, 0.01, new T.MeshStandardMaterial({ color: 0x0c2233, emissive: 0x174a6e, emissiveIntensity: 0.7 }), x - 0.2, 1.13, ZB - 0.64, null, false); scr.castShadow = false;
      beam(x, YT, ZB + 0.5, x, 2.3, ZB + 0.5, 0.05);
      const b = new T.Mesh(new T.PlaneGeometry(0.8, 0.42), new T.MeshStandardMaterial({ map: textTex([`I${gOf[j][0] + 1}-${gOf[j][1] + 1}`, gn[gOf[j][0]]], 256, 144, "#ffffff", "#16325c", 60), roughness: 0.8 }));
      b.position.set(x, 2.35, ZB + 0.47); b.rotation.y = Math.PI; scene.add(b);
      inLamps.push(lamp(x - 0.34, 1.55, ZB + 0.5));
      ops.push(person(x, ZB - 1.25, 1, M.shirt2));
    });
    label("Line 4: inspection and packaging", 11, 3.1, ZB, `${m} stations (I1 to I4), VFD 8`);
    // packed cartons
    for (let i = 0; i < 9; i++) box(0.55, 0.4, 0.45, M.box, 22.4 + (i % 3) * 0.6, 0.2 + Math.floor(i / 3) * 0.41, ZB - 0.4);
    box(1.9, 0.12, 1.1, M.aluDark, 23.0, 0.06, ZB - 0.4);
    // Lifter 2 and return
    tinyLift(X_L2, ZB, "Lifter 2");
    conveyorX(X_RX, X_L2, YR, ZB, 0.82, M.beltGrey);
    conveyorZ(ZB, ZA, YR, X_RX, 0.82, M.beltGrey);
    conveyorX(X_RX, X_L1 + 0.4, YR, ZA, 0.82, M.beltGrey);
    for (const [x, z] of [[X_RX, ZB], [X_RX, ZA]]) box(0.86, 0.08, 0.86, M.yellow, x, YR - 0.1, z);
    label("Return conveyors 1–3", 10, 0.9, ZB + 0.6, "pop-ups 1–2, VFD 23–27");
    // control panel
    const cx = -3.2, cz = 6.6;
    box(2.4, 2.1, 0.6, M.cab, cx, 1.05, cz);
    const door = new T.Mesh(new T.PlaneGeometry(2.2, 1.9), new T.MeshStandardMaterial({ map: vfdTex(), roughness: 0.7 }));
    door.position.set(cx, 1.08, cz - 0.31); door.rotation.y = Math.PI; scene.add(door);
    label("Control panel", cx, 2.75, cz, "FX5U-80M PLC, 27 × Delta ME300 VFD");
    // pallets
    const pg = new T.BoxGeometry(0.72, 0.06, 0.6), ig = new T.BoxGeometry(0.5, 0.2, 0.4), dg = new T.BoxGeometry(0.28, 0.012, 0.16), fg = new T.BoxGeometry(0.52, 0.025, 0.42);
    for (const pal of L.P) {
      const g = new T.Group(); scene.add(g);
      const b = new T.Mesh(pg, M.pallet); b.castShadow = true; b.receiveShadow = true; g.add(b);
      const fix = new T.Mesh(fg, M.aluDark); fix.position.y = 0.04; g.add(fix);
      const inv = new T.Group(); inv.position.y = 0.05; g.add(inv);
      const bm = M.inv.clone(); const body = new T.Mesh(ig, bm); body.position.y = 0.1; body.castShadow = true; inv.add(body);
      const dm = new T.MeshStandardMaterial({ color: 0x15181c, emissive: 0x000000, roughness: 0.3 });
      const disp = new T.Mesh(dg, dm); disp.position.set(0, 0.206, 0.06); inv.add(disp);
      g.visible = true;
      pals.push({ g: g, inv: inv, dm: dm, bm: bm, p: null });
    }
    built = true;
    resize();
  }
  function stationName(i) {
    const f = i / n;
    return f < 0.56 ? "bottom cover" : f < 0.8 ? "top cover" : f < 0.9 ? "calibration" : "power test";
  }
  function tinyLift(x, z, name) {
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.55, 0.55]) beam(x + sx, 0, z + sz, x + sx, 1.45, z + sz, 0.06);
    beam(x - 0.5, 1.45, z - 0.55, x + 0.5, 1.45, z - 0.55, 0.06); beam(x - 0.5, 1.45, z + 0.55, x + 0.5, 1.45, z + 0.55, 0.06);
    geared(x, 1.62, z);
    const pl = new T.Group(); scene.add(pl); pl.position.set(x, YT, z); box(0.9, 0.05, 0.82, M.aluDark, 0, -0.06, 0, pl); rollerBed(pl);
    if (name === "Lifter 1") plat1 = pl; else plat2 = pl;
    label(name, x, 2.0, z, null, true);
  }
  function vfdTex() {
    const c = document.createElement("canvas"); c.width = 512; c.height = 440; const g = c.getContext("2d");
    g.fillStyle = "#d9dcdf"; g.fillRect(0, 0, 512, 440);
    g.fillStyle = "#9aa0a6"; for (let r = 0; r < 4; r++) g.fillRect(14, 40 + r * 100, 484, 8);
    let k = 1;
    for (let r = 0; r < 4; r++) for (let i = 0; i < 7 && k <= 27; i++, k++) {
      const x = 22 + i * 68, y = 50 + r * 100;
      g.fillStyle = "#1d2126"; g.fillRect(x, y, 58, 82);
      g.fillStyle = "#3a8fd6"; g.fillRect(x + 8, y + 10, 42, 16);
      g.fillStyle = "#cfd3d7"; g.font = "bold 13px Arial"; g.textAlign = "center"; g.fillText("VFD " + k, x + 29, y + 50);
      g.fillStyle = "#e0a100"; g.fillRect(x + 22, y + 62, 14, 6);
    }
    g.fillStyle = "#1d2126"; g.fillRect(22, 8, 150, 26); g.fillStyle = "#fff"; g.font = "bold 14px Arial"; g.textAlign = "left"; g.fillText("MELSEC FX5U-80M", 30, 26);
    const t = new T.CanvasTexture(c); return t;
  }
  function lights() {
    scene.add(new T.HemisphereLight(0xffffff, 0xb8b4aa, 0.75));
    const d = new T.DirectionalLight(0xffffff, 0.85); d.position.set(14, 18, 10); d.target.position.set(10, 0, 0);
    d.castShadow = true; d.shadow.mapSize.set(2048, 2048);
    Object.assign(d.shadow.camera, { left: -18, right: 18, top: 12, bottom: -12, near: 1, far: 60 }); d.shadow.bias = -0.0005;
    scene.add(d); scene.add(d.target);
    for (let x = -2; x <= 24; x += 6.5) { const p = new T.PointLight(0xfff6e8, 0.18, 14); p.position.set(x, 5.5, 0); scene.add(p); }
  }

  // ---------- init, camera ----------
  const VIEWS = {
    overview: { p: [21, 8.5, 13.5], t: [9.5, 0.8, 0] },
    assembly: { p: [6, 3.2, 9.5], t: [10, 1, 3] },
    rack: { p: [26.5, 5.2, 4.6], t: [10, 1.6, 0] },
    inspection: { p: [4, 4.2, -11], t: [11, 1, -3] },
    elevator: { p: [16.5, 4.5, 6.5], t: [X_E1, 2, 0] },
  };
  function init() {
    host = document.getElementById("v3d");
    ren = new T.WebGLRenderer({ antialias: true });
    ren.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    ren.shadowMap.enabled = true; ren.shadowMap.type = T.PCFSoftShadowMap;
    ren.outputEncoding = T.sRGBEncoding;
    host.appendChild(ren.domElement);
    scene = new T.Scene(); scene.background = new T.Color(0xe9ecee); scene.fog = new T.Fog(0xe9ecee, 30, 70);
    cam = new T.PerspectiveCamera(45, 2, 0.1, 200);
    ctl = new T.OrbitControls(cam, ren.domElement); ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI * 0.49; ctl.minDistance = 2; ctl.maxDistance = 55;
    ctl.addEventListener("start", () => { camAnim = null; });
    mats(); setView("overview", true);
    new ResizeObserver(resize).observe(host);
  }
  function resize() {
    if (!ren) return; const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    ren.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  }
  function setView(name, now) {
    follow = -1;
    if (name === "follow") {
      const cand = L.P.filter((p) => p.where[0] === "S" && +p.where.slice(1) < 3);
      follow = (cand[0] || L.P.find((p) => p.inv) || L.P[0]).id;
      const p = pals[follow].g.position; camAnim = null;
      ctl.target.set(p.x, p.y + 0.2, p.z); cam.position.set(p.x - 1.6, p.y + 1.1, p.z + 2.9); return;
    }
    const v = VIEWS[name]; if (!v) return;
    if (now) { cam.position.set(...v.p); ctl.target.set(...v.t); ctl.update(); return; }
    camAnim = { p0: cam.position.clone(), t0: ctl.target.clone(), p1: new T.Vector3(...v.p), t1: new T.Vector3(...v.t), s: performance.now() };
  }

  // ---------- per frame ----------
  const amber = new T.Color(0xffa600), green = new T.Color(0x22c55e), red = new T.Color(0xef4444), blue = new T.Color(0x3b82f6), off = new T.Color(0x000000), white = new T.Color(0xe8eef5);
  function update(realDt) {
    if (!built) return;
    const now = L.env.now;
    let c1 = [null, null], c2 = [null, null];
    L.P.forEach((pal, i) => {
      const o = pals[i]; const [x, y, z] = palPos(pal);
      o.g.position.set(x, y + 0.03, z);
      o.inv.visible = pal.inv;
      if (pal.inv) {
        let e = off, sc = 1;
        const s = pal.where === "rack" ? L.slotPos(pal) : null;
        if (s) e = s.state === "on" ? amber : s.state === "done" ? green : off;
        else if (pal.where[0] === "S" || pal.where === "lifter1") { sc = 0.25 + 0.75 * pal.build; e = pal.build > 0.85 ? blue : off; }
        else if (pal.where === "div1" || pal.where.startsWith("elev1")) e = blue;
        else e = pal.fail ? red : green;
        o.inv.scale.y = sc; o.dm.emissive.copy(e); o.dm.emissiveIntensity = 1.6; o.bm.emissive.copy(e); o.bm.emissiveIntensity = e === off ? 0 : 0.55;
      }
      if (pal.where === "elev1" || pal.where === "elev1wait") c1[z >= 0 ? 0 : 1] = y;
      if (pal.where === "elev2") c2[z >= 0 ? 0 : 1] = y;
      if (pal.where === "lifter1") plat1.position.y = y;
      if (pal.where === "lifter2") plat2.position.y = y;
    });
    carE1.forEach((c, k) => { c.position.y += ((c1[k] != null ? c1[k] : YT) - c.position.y) * 0.3; });
    carE2.forEach((c, k) => { c.position.y += ((c2[k] != null ? c2[k] : YT) - c.position.y) * 0.3; });
    const col = (s) => (s === "work" ? blue : s === "blocked" ? amber : off);
    stLamps.forEach((m, i) => { m.emissive.copy(col(L.stState[i])); m.color.set(L.stState[i] === "idle" ? 0x9aa0a6 : 0xffffff); });
    inLamps.forEach((m, j) => { m.emissive.copy(col(L.inState[j])); m.color.set(L.inState[j] === "idle" ? 0x9aa0a6 : 0xffffff); });
    panLamps.forEach((row, i) => row.forEach((m, k) => {
      const pn = L.rack.lines[i][k]; const e = !pn ? off : pn.doneAt != null ? green : pn.on != null ? amber : white;
      m.emissive.copy(e); m.color.set(pn ? 0xffffff : 0x9aa0a6);
    }));
    const t = performance.now() / 1000;
    ops.forEach((o, i) => {
      const st = i < n ? L.stState[i] : L.inState[i - n];
      const w = st === "work" ? 0.55 + 0.35 * Math.sin(t * 4 + o.ph) : 0.15;
      o.arms[0].rotation.x += (w - o.arms[0].rotation.x) * 0.2;
      o.arms[1].rotation.x += ((st === "work" ? 0.55 + 0.35 * Math.sin(t * 4 + o.ph + 2) : 0.15) - o.arms[1].rotation.x) * 0.2;
    });
    if (follow >= 0) {
      const p = pals[follow].g.position; const tgt = new T.Vector3(p.x, p.y + 0.2, p.z);
      const off3 = cam.position.clone().sub(ctl.target); ctl.target.lerp(tgt, 0.15); cam.position.copy(ctl.target).add(off3);
    }
    if (camAnim) {
      const u = Math.min(1, (performance.now() - camAnim.s) / 1100), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      cam.position.lerpVectors(camAnim.p0, camAnim.p1, e); ctl.target.lerpVectors(camAnim.t0, camAnim.t1, e); if (u >= 1) camAnim = null;
    }
    ctl.update();
    ren.render(scene, cam);
  }
  function setLabels(on) { labels.forEach((l) => (l.visible = on)); }
  function followId() { return follow; }

  window.View3D = { build: build, update: update, setView: setView, setLabels: setLabels, followId: followId };
})();
