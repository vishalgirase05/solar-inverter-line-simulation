/* Discrete-event engine for the solar inverter line.
   A small SimPy-style kernel (generators as processes) plus the line model,
   written to match python/line_sim.py step for step. */
(function (root) {
  "use strict";

  // ---------- kernel ----------
  function Env() { this.now = 0; this.h = []; this.seq = 0; }
  Env.prototype.push = function (t, ev) {
    const h = this.h, n = { t: t, s: this.seq++, ev: ev };
    h.push(n); let i = h.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (lt(h[p], h[i])) break; [h[p], h[i]] = [h[i], h[p]]; i = p; }
  };
  function lt(a, b) { return a.t < b.t || (a.t === b.t && a.s < b.s); }
  Env.prototype.pop = function () {
    const h = this.h, top = h[0], last = h.pop();
    if (h.length) {
      h[0] = last; let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let m = i;
        if (l < h.length && lt(h[l], h[m])) m = l;
        if (r < h.length && lt(h[r], h[m])) m = r;
        if (m === i) break; [h[m], h[i]] = [h[i], h[m]]; i = m;
      }
    }
    return top;
  };
  function Ev(env) { this.env = env; this.cbs = []; this.trig = false; this.done = false; this.value = undefined; }
  Ev.prototype.succeed = function (v) { this.trig = true; this.value = v; this.env.push(this.env.now, this); return this; };
  Env.prototype.event = function () { return new Ev(this); };
  Env.prototype.timeout = function (d) { const e = new Ev(this); e.trig = true; this.push(this.now + Math.max(0, d), e); return e; };
  Env.prototype.process = function (gen) {
    const env = this, fin = new Ev(env);
    function resume(v) {
      const r = gen.next(v);
      if (r.done) { fin.succeed(r.value); return; }
      const ev = r.value;
      if (ev.done) { const e = env.event(); e.cbs.push(() => resume(ev.value)); e.succeed(); }
      else ev.cbs.push(() => resume(ev.value));
    }
    const s = env.event(); s.cbs.push(() => resume()); s.succeed();
    return fin;
  };
  Env.prototype.step = function () {
    const n = this.pop(); this.now = n.t; const ev = n.ev; ev.done = true;
    const cbs = ev.cbs; ev.cbs = []; for (const cb of cbs) cb(ev);
  };
  Env.prototype.run = function (until) {
    while (this.h.length && this.h[0].t <= until) this.step();
    this.now = Math.max(this.now, until);
  };

  function Res(env, cap, prio) { this.env = env; this.cap = cap || 1; this.users = 0; this.q = []; this.prio = !!prio; }
  Res.prototype.request = function (pr) {
    const e = this.env.event(); e.pr = pr || 0; e.sq = this.env.seq++;
    if (this.users < this.cap) { this.users++; e.succeed(); }
    else { this.q.push(e); if (this.prio) this.q.sort((a, b) => a.pr - b.pr || a.sq - b.sq); }
    return e;
  };
  Res.prototype.release = function () {
    this.users--;
    if (this.q.length) { this.users++; this.q.shift().succeed(); }
  };

  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0; let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- parameters (Table 5.1 + assumed transfer times) ----------
  const DEFAULTS = {
    stations: 15, stationMean: 110, slow: [], slowMean: 140, variation: 0.10,
    inspMean: 100, failRate: 0.02, inspStations: 15,
    lines: 6, panels: 5, panelSize: 3, agingH: 3, pallets: 124,
    tMove: 6, tLifter1: 12, tDiv1: 8, tElev1: 15, tElev2: 15, tDiv2: 8, tLifter2: 12,
    tReturn: 3 * 45 + 2 * 8, seed: 11, kw: 5,
  };

  // I1 electrical test, I2 functional (fail check at its last station), I3 visual, I4 label and pack
  function inspGroups(m) { const g = [0, 0, 0, 0]; for (let k = 0; k < m; k++) g[k % 4]++; return g; }

  // ---------- the line ----------
  function Line(opts) {
    const p = Object.assign({}, DEFAULTS, opts || {});
    this.p = p;
    const env = this.env = new Env();
    const R = this.rand = rng(p.seed);
    const n = p.stations;
    this.lifter1 = new Res(env); this.div1 = new Res(env); this.elev1 = new Res(env);
    this.elev2 = new Res(env, 1, true); this.div2 = new Res(env); this.lifter2 = new Res(env);
    this.S = []; for (let i = 0; i < n; i++) this.S.push(new Res(env));
    const m = p.inspStations;
    this.I = []; for (let i = 0; i < m; i++) this.I.push(new Res(env));
    this.groups = inspGroups(m);
    this.failAt = this.groups[0] + this.groups[1] - 1;
    this.stState = new Array(n).fill("idle");
    this.inState = new Array(m).fill("idle");
    this.stBusy = new Array(n).fill(0); this.stBlocked = new Array(n).fill(0);
    this.xfer = { lifter1: 0, div1: 0, elev1: 0, elev2: 0, div2: 0, lifter2: 0 };
    this.finished = []; this.samples = []; this.wip = 0; this.t0 = 0;
    this.waitL1 = [];
    // rack
    this.rack = { lines: [], inRack: 0, powered: 0, free: env.event() };
    for (let i = 0; i < p.lines; i++) this.rack.lines.push([]);
    this.P = [];
    for (let k = 0; k < p.pallets; k++) {
      const pal = { id: k, inv: false, fail: false, where: "ret", seg: null, panel: null, build: 0 };
      this.P.push(pal);
      env.process(this.pallet(pal));
    }
    env.process(this.sampler());
    this.vary = (m) => m * (1 - p.variation + 2 * p.variation * R());
  }

  Line.prototype.sampler = function* () {
    for (;;) {
      this.samples.push([this.env.now, this.rack.inRack, this.rack.powered, this.wip]);
      if (this.samples.length > 4000) this.samples.splice(0, 1000);
      yield this.env.timeout(60);
    }
  };

  Line.prototype.reserve = function* () {
    const rk = this.rack, p = this.p;
    for (;;) {
      let pan = null;
      for (const ln of rk.lines) { const last = ln[ln.length - 1]; if (last && last.reserved < p.panelSize) { pan = last; break; } }
      if (!pan) {
        let best = -1;
        for (let i = 0; i < rk.lines.length; i++) {
          const L = rk.lines[i].length;
          if (L < p.panels && (best < 0 || L > rk.lines[best].length)) best = i;
        }
        if (best >= 0) {
          pan = { line: best, reserved: 0, present: 0, left: 0, on: null, doneAt: null, ev: this.env.event(), slots: [] };
          rk.lines[best].push(pan);
        }
      }
      if (pan) { pan.reserved++; return pan; }
      yield rk.free;
    }
  };

  Line.prototype.age = function* (pan) {
    const rk = this.rack, p = this.p;
    pan.on = this.env.now; rk.powered += p.panelSize;
    yield this.env.timeout(p.agingH * 3600);
    rk.powered -= p.panelSize; pan.doneAt = this.env.now; pan.ev.succeed();
  };

  Line.prototype.seg = function (pal, pts, d) { pal.seg = { pts: pts, t0: this.env.now, t1: this.env.now + d }; };

  Line.prototype.pallet = function* (pal) {
    const env = this.env, p = this.p, n = p.stations, rk = this.rack, self = this;
    const X = (name, t) => { self.xfer[name] += t; return env.timeout(t); };
    pal.seg = { pts: ["retEnd"], t0: 0, t1: 0 };
    this.waitL1.push(pal);
    yield env.timeout(pal.id * 0.5);
    for (;;) {
      // Lifter 1
      let r = this.lifter1.request(); yield r;
      this.waitL1.splice(this.waitL1.indexOf(pal), 1);
      pal.where = "lifter1"; this.seg(pal, ["retEnd", "L1"], p.tLifter1);
      yield X("lifter1", p.tLifter1);
      let held = this.lifter1;
      r = this.S[0].request(); yield r; held.release(); held = this.S[0];
      // Assembly S1..Sn (blocking, no buffer)
      for (let i = 0; i < n; i++) {
        pal.where = "S" + i; this.seg(pal, [i ? "S" + (i - 1) : "L1", "S" + i], p.tMove);
        yield env.timeout(p.tMove);
        if (i === 0) { pal.tLoad = env.now; pal.inv = true; pal.fail = false; this.wip++; }
        const t = this.vary(p.slow.indexOf(i + 1) >= 0 ? p.slowMean : p.stationMean);
        this.stState[i] = "work";
        yield env.timeout(t);
        this.stBusy[i] += t;
        pal.build = (i + 1) / n;
        const td = env.now; this.stState[i] = "blocked";
        const nxt = i + 1 < n ? this.S[i + 1] : this.div1;
        r = nxt.request(); yield r;
        this.stBlocked[i] += env.now - td; this.stState[i] = "idle";
        held.release(); held = nxt;
      }
      // Diverter 1 -> Elevator 1
      pal.where = "div1"; this.seg(pal, ["S" + (n - 1), "D1"], p.tDiv1);
      yield X("div1", p.tDiv1);
      r = this.elev1.request(); yield r; held.release();
      pal.where = "elev1wait"; this.seg(pal, ["D1", "E1b"], 3);
      const pan = yield* this.reserve();
      pal.panel = pan; pal.where = "elev1";
      this.seg(pal, ["E1b", "E1:" + pan.line, "slot"], p.tElev1);
      yield X("elev1", p.tElev1);
      this.elev1.release();
      pan.present++; pan.slots.push(pal); rk.inRack++; pal.where = "rack";
      if (pan.present === p.panelSize) env.process(this.age(pan));
      // Aging
      yield pan.ev;
      // Elevator 2 (oldest panel first) and Diverter 2
      r = this.elev2.request(pan.doneAt); yield r;
      const r2 = this.div2.request(); yield r2;
      pan.left++; rk.inRack--;
      pal.where = "elev2"; this.seg(pal, ["slotNow", "E2:" + pan.line, "E2t"], p.tElev2);
      pal.slotSnap = this.slotPos(pal);
      if (pan.left === p.panelSize) {
        const ln = rk.lines[pan.line]; ln.splice(ln.indexOf(pan), 1);
        const ev = rk.free; rk.free = env.event(); ev.succeed();
      }
      pal.panel = null;
      yield X("elev2", p.tElev2);
      this.elev2.release();
      pal.where = "div2"; this.seg(pal, ["E2t", "D2"], p.tDiv2);
      yield X("div2", p.tDiv2);
      held = this.div2;
      // Inspection I1..I4
      const m = this.I.length;
      for (let j = 0; j < m; j++) {
        r = this.I[j].request(); yield r; held.release(); held = this.I[j];
        pal.where = "I" + j; this.seg(pal, [j ? "I" + (j - 1) : "D2", "I" + j], p.tMove);
        yield env.timeout(p.tMove);
        this.inState[j] = "work";
        yield env.timeout(this.vary(p.inspMean));
        this.inState[j] = "idle";
        if (j === this.failAt && this.rand() < p.failRate) pal.fail = true;
      }
      // Lifter 2 and return
      r = this.lifter2.request(); yield r; held.release();
      this.finished.push([env.now, !pal.fail, env.now - pal.tLoad]); this.wip--;
      pal.inv = false; pal.build = 0;
      pal.where = "lifter2"; this.seg(pal, ["I" + (m - 1), "L2", "L2b"], p.tLifter2);
      yield X("lifter2", p.tLifter2);
      this.lifter2.release();
      pal.where = "ret"; this.seg(pal, ["L2b", "R1", "R2", "retEnd"], p.tReturn);
      yield env.timeout(p.tReturn);
      this.waitL1.push(pal);
    }
  };

  // position of a pallet inside the rack: line, slot index from the exit (head) end
  Line.prototype.slotPos = function (pal) {
    const pan = pal.panel; if (!pan) return null;
    const ln = this.rack.lines[pan.line]; const j = ln.indexOf(pan);
    let k = pan.slots.indexOf(pal); if (k < 0) k = pan.slots.length;
    return { line: pan.line, slot: j * this.p.panelSize + k, state: pan.doneAt != null ? "done" : pan.on != null ? "on" : "wait" };
  };

  Line.prototype.markStart = function () {
    this.t0 = this.env.now;
    this.base = { busy: this.stBusy.slice(), blk: this.stBlocked.slice(), x: Object.assign({}, this.xfer) };
  };

  Line.prototype.stats = function () {
    const t0 = this.t0, now = this.env.now, T = Math.max(1, now - t0), b = this.base || { busy: this.stBusy.map(() => 0), blk: this.stBlocked.map(() => 0), x: {} };
    const fin = this.finished.filter((f) => f[0] >= t0);
    const hours = Math.ceil(T / 3600 - 1e-9) || 1, hourly = new Array(hours).fill(0);
    for (const f of fin) { const h = Math.floor((f[0] - t0) / 3600); if (h < hours) hourly[h]++; }
    const smp = this.samples.filter((s) => s[0] >= t0);
    const steadyFrom = t0 + (this.warm ? 0 : 4 * 3600);
    let st = smp.filter((s) => s[0] >= steadyFrom); if (!st.length) st = smp;
    const avg = (a, i) => a.length ? a.reduce((s, x) => s + x[i], 0) / a.length : 0;
    const leads = fin.map((f) => f[2]);
    const lastH = this.finished.filter((f) => f[0] > now - 3600 && f[0] >= t0).length;
    const recent = this.samples.filter((s) => s[0] > now - 3600);
    const xb = {}; for (const k in this.xfer) xb[k] = (this.xfer[k] - (b.x[k] || 0)) / T;
    return {
      T: T, output: fin.length, passed: fin.filter((f) => f[1]).length, failed: fin.filter((f) => !f[1]).length,
      perHour: fin.length / (T / 3600), hourly: hourly, lastHour: lastH,
      rackAvg: avg(st, 1), poweredAvg: avg(st, 2), rackRecent: avg(recent, 1),
      lead: leads.length ? leads.reduce((a, c) => a + c, 0) / leads.length : null,
      busy: this.stBusy.map((v, i) => (v - b.busy[i]) / T), blocked: this.stBlocked.map((v, i) => (v - b.blk[i]) / T),
      xfer: xb, samples: smp,
    };
  };

  function runScenario(opts, hours, warmup) {
    const L = new Line(opts); L.warm = warmup > 0;
    if (warmup) L.env.run(warmup * 3600);
    L.markStart(); L.env.run(L.env.now + hours * 3600);
    return L.stats();
  }

  root.LineSim = { Line: Line, DEFAULTS: DEFAULTS, runScenario: runScenario, inspGroups: inspGroups };
})(typeof window !== "undefined" ? window : globalThis);
