"""
Discrete-event simulation of the
Solar Inverter Conveyorised Automatic Assembly and Testing Line
(Rishabh Instruments, Nashik — B.Tech project, KKWIEER Robotics & Automation)

Model built with SimPy. Every pallet is a process that loops forever:

  Lifter 1 -> S1..Sn (Line 1, VFD 7) -> Diverter 1 -> Elevator 1
  -> aging rack (6 lines x 5 panels x 3 pallets = 90, FIFO, panel-wise switching, 3 h)
  -> Elevator 2 -> Diverter 2 -> 15 inspection/packing stations (Line 4, VFD 8)
  -> Lifter 2 -> return conveyors 1-3 + pop-ups 1-2 -> back to Lifter 1

Stations hold the pallet until the next place is free (blocking, no buffer
between stations), exactly like the stopper + limit-switch logic of the PLC.

Usage:
  python line_sim.py                  # runs the four report scenarios, prints a table
  python line_sim.py --plots out_dir  # also saves PNG charts (needs matplotlib)
  python line_sim.py --stations 15 --hours 12 --warmup 6 --seed 11
"""
import argparse
import random
from collections import deque

import simpy


# --------------------------------------------------------------------------
# Parameters (Table 5.1 of the report + assumed transfer times)
# --------------------------------------------------------------------------
DEFAULTS = dict(
    stations=15,            # installed line: S1-S15 (report sim used 18)
    station_mean=110.0,     # s, mean assembly cycle time per station
    slow_stations=(),       # indices (1-based) of stations with a different mean
    slow_mean=140.0,        # s, mean for the slow stations
    variation=0.10,         # +/-10 % uniform variation on every task time
    insp_mean=100.0,        # s, mean time per inspection station
    insp_stations=15,       # Line 4 has 15 stations (report's sim model used 4: I1-I4)
    fail_rate=0.02,         # fail at functional check (I2)
    lines=6, panels=5, panel_size=3,
    aging_h=3.0,
    pallets=124,
    # transfer-unit times (assumed, s) - give 5-12 % busy as in the report
    t_move=6.0,             # conveyor index from one station to the next
    t_lifter1=12.0, t_div1=8.0, t_elev1=15.0,
    t_elev2=15.0, t_div2=8.0, t_lifter2=12.0,
    t_return=3 * 45.0 + 2 * 8.0,   # 3 return conveyors + 2 pop-ups
    seed=11,
)


class Panel:
    """One rack panel = 3 pallet positions switched together by the line contactor."""
    def __init__(self, env, line_idx):
        self.env = env
        self.line = line_idx
        self.reserved = 0       # pallets assigned (incl. on their way)
        self.present = 0        # pallets physically in the panel
        self.left = 0           # pallets already unloaded
        self.on_at = None
        self.done_at = None
        self.done = env.event()


class Rack:
    def __init__(self, env, p):
        self.env, self.p = env, p
        self.lines = [deque() for _ in range(p["lines"])]
        self.free_event = env.event()
        self.powered = 0
        self.in_rack = 0

    def _open_panel(self):
        for ln in self.lines:
            if ln and ln[-1].reserved < self.p["panel_size"]:
                return ln[-1]
        return None

    def reserve(self):
        """Elevator 1 asks for a position. Returns a Panel (waits if rack is full)."""
        while True:
            pan = self._open_panel()
            if pan is None:
                # open a new panel in a line that still has a free panel position
                cand = [i for i, ln in enumerate(self.lines) if len(ln) < self.p["panels"]]
                if cand:
                    # keep filling the same line (staggered loading, Fig. 3.2)
                    i = min(cand, key=lambda k: (-len(self.lines[k]), k))
                    pan = Panel(self.env, i)
                    self.lines[i].append(pan)
            if pan is not None:
                pan.reserved += 1
                return pan
            yield self.free_event

    def place(self, pan):
        pan.present += 1
        self.in_rack += 1
        if pan.present == self.p["panel_size"]:
            self.env.process(self._age(pan))

    def _age(self, pan):
        pan.on_at = self.env.now
        self.powered += self.p["panel_size"]
        yield self.env.timeout(self.p["aging_h"] * 3600)
        self.powered -= self.p["panel_size"]
        pan.done_at = self.env.now
        pan.done.succeed()

    def unload(self, pan):
        pan.left += 1
        self.in_rack -= 1
        if pan.left == self.p["panel_size"]:
            self.lines[pan.line].remove(pan)
            ev, self.free_event = self.free_event, self.env.event()
            ev.succeed()


class Line:
    def __init__(self, p):
        self.p = p
        self.env = env = simpy.Environment()
        self.rng = random.Random(p["seed"])
        n = p["stations"]
        self.lifter1 = simpy.Resource(env, 1)
        self.S = [simpy.Resource(env, 1) for _ in range(n)]
        self.div1 = simpy.Resource(env, 1)
        self.elev1 = simpy.Resource(env, 1)
        self.rack = Rack(env, p)
        self.elev2 = simpy.PriorityResource(env, 1)
        self.div2 = simpy.Resource(env, 1)
        m = p["insp_stations"]
        self.I = [simpy.Resource(env, 1) for _ in range(m)]
        # I1 electrical, I2 functional, I3 visual, I4 label+pack spread over the m stations
        g = [0, 0, 0, 0]
        for k in range(m):
            g[k % 4] += 1
        self.fail_at = g[0] + g[1] - 1   # functional check = last station of the I2 group
        self.lifter2 = simpy.Resource(env, 1)
        # stats
        self.finished = []          # (time, passed, lead_time)
        self.st_busy = [0.0] * n
        self.st_blocked = [0.0] * n
        self.xfer_busy = dict(lifter1=0, div1=0, elev1=0, elev2=0, div2=0, lifter2=0)
        self.samples = []           # (t, in_rack, powered, wip)
        self.wip = 0
        for k in range(p["pallets"]):
            env.process(self.pallet(k))
        env.process(self.sampler())

    def vary(self, mean):
        v = self.p["variation"]
        return mean * self.rng.uniform(1 - v, 1 + v)

    def st_mean(self, i):
        return self.p["slow_mean"] if (i + 1) in self.p["slow_stations"] else self.p["station_mean"]

    def sampler(self):
        while True:
            self.samples.append((self.env.now, self.rack.in_rack, self.rack.powered, self.wip))
            yield self.env.timeout(60)

    def xfer(self, name, t):
        self.xfer_busy[name] += t
        return self.env.timeout(t)

    def pallet(self, k):
        env, p = self.env, self.p
        # stagger the initial pallets on the return conveyor
        yield env.timeout(k * 0.5)
        while True:
            # ---------- Lifter 1 raises an empty pallet ----------
            r = self.lifter1.request(); yield r
            yield self.xfer("lifter1", p["t_lifter1"])
            held = (self.lifter1, r)
            # ---------- Assembly line S1..Sn ----------
            t_load = None
            r = self.S[0].request(); yield r
            held[0].release(held[1]); held = (self.S[0], r)
            for i, st in enumerate(self.S):
                r = held[1]
                yield env.timeout(p["t_move"])
                if i == 0:
                    t_load = env.now
                    self.wip += 1
                t = self.vary(self.st_mean(i))
                yield env.timeout(t)
                self.st_busy[i] += t
                t_done = env.now
                nxt = self.S[i + 1] if i + 1 < len(self.S) else self.div1
                r2 = nxt.request(); yield r2
                self.st_blocked[i] += env.now - t_done
                st.release(r); held = (nxt, r2)
            # ---------- Diverter 1 -> Elevator 1 ----------
            yield self.xfer("div1", p["t_div1"])
            r = self.elev1.request(); yield r
            self.div1.release(held[1]); held = (self.elev1, r)
            pan = yield from self.rack.reserve()   # waits here if the rack is full
            yield self.xfer("elev1", p["t_elev1"])
            self.elev1.release(r)
            self.rack.place(pan)
            # ---------- Aging (3 h at rated load, panel-wise) ----------
            yield pan.done
            # ---------- Elevator 2 (oldest panel first) ----------
            r = self.elev2.request(priority=pan.done_at); yield r
            r2 = self.div2.request(); yield r2      # Diverter 2 must be free
            self.rack.unload(pan)
            yield self.xfer("elev2", p["t_elev2"])
            self.elev2.release(r)
            yield self.xfer("div2", p["t_div2"])
            held = (self.div2, r2)
            # ---------- Inspection, Line 4 (I1-I4 functions over 15 stations) ----------
            passed = True
            for j, st in enumerate(self.I):
                r = st.request(); yield r
                held[0].release(held[1]); held = (st, r)
                yield env.timeout(p["t_move"])
                yield env.timeout(self.vary(p["insp_mean"]))
                if j == self.fail_at and self.rng.random() < p["fail_rate"]:
                    passed = False      # sent to repair after I2 check, logged as fail
            # ---------- Lifter 2 -> return ----------
            r = self.lifter2.request(); yield r
            held[0].release(held[1])
            self.finished.append((env.now, passed, env.now - t_load))
            self.wip -= 1
            yield self.xfer("lifter2", p["t_lifter2"])
            self.lifter2.release(r)
            yield env.timeout(p["t_return"])

    def run(self, hours, warmup=0.0):
        env = self.env
        if warmup:
            env.run(until=warmup * 3600)
        t0 = env.now
        base_busy = list(self.st_busy); base_blk = list(self.st_blocked)
        base_x = dict(self.xfer_busy)
        env.run(until=t0 + hours * 3600)
        T = hours * 3600
        fin = [f for f in self.finished if f[0] >= t0]
        hourly = [0] * int(hours)
        for t, _, _ in fin:
            h = int((t - t0) // 3600)
            if h < len(hourly):
                hourly[h] += 1
        smp = [s for s in self.samples if s[0] >= t0]
        steady = [s for s in smp if s[0] >= t0 + (0 if warmup else 4 * 3600)] or smp
        busy = [(self.st_busy[i] - base_busy[i]) / T for i in range(len(self.S))]
        blk = [(self.st_blocked[i] - base_blk[i]) / T for i in range(len(self.S))]
        xb = {k: (self.xfer_busy[k] - base_x[k]) / T for k in self.xfer_busy}
        leads = [f[2] for f in fin]
        return dict(
            output=len(fin),
            passed=sum(1 for f in fin if f[1]),
            failed=sum(1 for f in fin if not f[1]),
            per_hour=len(fin) / hours,
            hourly=hourly,
            rack_avg=sum(s[1] for s in steady) / len(steady),
            rack_min=min(s[1] for s in steady), rack_max=max(s[1] for s in steady),
            powered_avg=sum(s[2] for s in steady) / len(steady),
            lead_min=(sum(leads) / len(leads) / 60) if leads else None,
            station_busy=busy, station_blocked=blk, xfer_busy=xb,
            samples=smp, t0=t0,
        )


def run(**kw):
    p = dict(DEFAULTS); p.update(kw)
    hours = p.pop("hours", 12); warmup = p.pop("warmup", 6)
    return Line(p).run(hours, warmup)


SCENARIOS = [
    ("Running line, 12 h (stations 110 s)", dict()),
    ("Empty line (cold start), 10 h", dict(hours=10, warmup=0)),
    ("Calibration stations slowed to 140 s, 12 h", dict(slow="calib")),
    ("All stations at 95 s, 12 h", dict(station_mean=95.0)),
]


def scenario_kwargs(kw, n):
    kw = dict(kw, stations=n)
    if kw.pop("slow", None) == "calib":
        # report: S15-S16 of the 18-station model; on the 15-station line: S13-S14
        kw["slow_stations"] = (15, 16) if n == 18 else (13, 14)
        kw["slow_mean"] = 140.0
    return kw


def fmt_h(m):
    return f"{int(m // 60)} h {int(round(m % 60)):02d} min"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stations", type=int, default=None, help="15 (installed) or 18 (report model)")
    ap.add_argument("--seed", type=int, default=11)
    ap.add_argument("--insp", type=int, default=15, help="inspection stations on Line 4 (15 installed, 4 in report sim)")
    ap.add_argument("--plots", default=None, help="folder to save PNG charts")
    a = ap.parse_args()
    for n in ([a.stations] if a.stations else [18, 15]):
        print(f"\n=== {n} assembly stations, {a.insp} inspection stations, seed {a.seed} ===")
        print(f"{'Scenario':46s} {'Output':>6s} {'/h':>5s} {'Pass':>5s} {'Fail':>4s} "
              f"{'Rack avg':>8s} {'Lead time':>11s} {'Stn busy':>9s} {'Xfer busy':>10s}  Hourly")
        res = []
        for name, kw in SCENARIOS:
            r = run(seed=a.seed, insp_stations=a.insp, **scenario_kwargs(kw, n))
            res.append((name, r))
            xb = r["xfer_busy"]
            print(f"{name:46s} {r['output']:6d} {r['per_hour']:5.1f} {r['passed']:5d} {r['failed']:4d} "
                  f"{r['rack_avg']:8.1f} {fmt_h(r['lead_min']):>11s} "
                  f"{min(r['station_busy'])*100:3.0f}-{max(r['station_busy'])*100:3.0f}% "
                  f"{min(xb.values())*100:3.0f}-{max(xb.values())*100:3.0f}%  {r['hourly']}")
        if a.plots:
            save_plots(res, n, a.plots, a.insp)


def save_plots(res, n, out, insp=15):
    import os
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    os.makedirs(out, exist_ok=True)
    # hourly output, running line + cold start
    fig, ax = plt.subplots(1, 2, figsize=(11, 3.6))
    for a_, (name, r) in zip(ax, res[:2]):
        a_.bar(range(1, len(r["hourly"]) + 1), r["hourly"], color="#5b2a86")
        a_.axhline(30, ls="--", color="#2a9d5c", label="30/h aging capacity")
        a_.set_title(name, fontsize=10); a_.set_xlabel("hour of run"); a_.set_ylabel("inverters")
        a_.legend(fontsize=8)
    fig.tight_layout(); fig.savefig(f"{out}/hourly_output_{n}st.png", dpi=150); plt.close(fig)
    # rack fill, cold start
    r = res[1][1]
    t = [(s[0] - r["t0"]) / 3600 for s in r["samples"]]
    fig, a_ = plt.subplots(figsize=(7, 3.4))
    a_.plot(t, [s[1] for s in r["samples"]], color="#e09f1f", label="pallets in rack")
    a_.plot(t, [s[2] for s in r["samples"]], color="#3366cc", ls="--", label="pallets powered")
    a_.axhline(90, color="grey", lw=0.8); a_.set_ylim(0, 95)
    a_.set_xlabel("hours from empty line"); a_.set_ylabel("pallets"); a_.legend(fontsize=8)
    a_.set_title("Aging rack fill from a cold start", fontsize=10)
    fig.tight_layout(); fig.savefig(f"{out}/rack_fill_cold_start_{n}st.png", dpi=150); plt.close(fig)
    # station states, running line
    r = res[0][1]
    busy = [b * 100 for b in r["station_busy"]]; blk = [b * 100 for b in r["station_blocked"]]
    idle = [max(0, 100 - a - b) for a, b in zip(busy, blk)]
    x = range(1, n + 1)
    fig, a_ = plt.subplots(figsize=(8, 3.4))
    a_.bar(x, busy, color="#3366cc", label="working")
    a_.bar(x, blk, bottom=busy, color="#e09f1f", label="blocked")
    a_.bar(x, idle, bottom=[a + b for a, b in zip(busy, blk)], color="#bbbbbb", label="starved")
    a_.set_xticks(list(x)); a_.set_xticklabels([f"S{i}" for i in x], fontsize=7)
    a_.set_ylabel("% of time"); a_.legend(fontsize=8, ncol=3); a_.set_title("Station states, running line 12 h", fontsize=10)
    fig.tight_layout(); fig.savefig(f"{out}/station_states_{n}st.png", dpi=150); plt.close(fig)
    # output vs slowest station
    cts = [90, 100, 110, 120, 130, 140, 150, 160, 180]
    outs = []
    for c in cts:
        rr = run(stations=n, insp_stations=insp, slow_stations=(n // 2,), slow_mean=float(c), seed=11)
        outs.append(rr["per_hour"])
    fig, a_ = plt.subplots(figsize=(7, 3.4))
    a_.plot(cts, outs, "o-", color="#5b2a86", label="simulation")
    a_.plot(cts, [min(30, 3600 / c) for c in cts], "--", color="grey", label="min(30, 3600 / cycle)")
    a_.set_xlabel("cycle time of slowest station (s)"); a_.set_ylabel("inverters / hour")
    a_.legend(fontsize=8); a_.set_title("Line output vs slowest station", fontsize=10)
    fig.tight_layout(); fig.savefig(f"{out}/output_vs_slowest_station_{n}st.png", dpi=150); plt.close(fig)


if __name__ == "__main__":
    main()
