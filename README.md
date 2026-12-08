# Solar Inverter Conveyorised Automatic Assembly and Testing Line: Simulation

Discrete-event simulation of a conveyorised assembly, aging (burn-in) and testing line for solar inverters, built for a final-year B.Tech project (Robotics & Automation).

The repository has two versions of the same model:

- **`web/`**: an interactive browser simulator with a 3D factory view, a 2D schematic, live KPIs, charts, adjustable parameters and four preset scenarios.
- **`python/`**: a SimPy model that runs the same scenarios from the command line and produces the charts used in the report.

![Hourly output](python/plots/hourly_output_15st.png)

## The line being modelled

```
Lifter 1 -> S1..S15 assembly stations (Line 1) -> Diverter 1 -> Elevator 1
  -> aging rack: 6 lines x 15 positions = 90 pallets, 3 h aging, FIFO, panel-wise switching
  -> Elevator 2 -> Diverter 2 -> 15 inspection / packing stations (Line 4)
  -> Lifter 2 -> return conveyors -> back to Lifter 1
```

| Parameter | Value |
|---|---|
| Takt time | 2 min |
| Assembly stations | 15 (the report's simulation model used 18) |
| Assembly cycle time | 110 s mean, ±10 % |
| Aging | 6 lines × 15 positions, 3 h |
| Inspection / packing stations | 15 (the report's simulation model used 4) |
| Pallets in circulation | 124 |
| Control | Mitsubishi FX5U-80M PLC, 27 Delta ME300 VFDs |

Stations are blocking with no buffer between them, as with the stopper and limit-switch logic on the real line. Aging panels of 3 pallets are powered together when full and released together.

## Running the web simulator

**Online:** open **[vishalgirase05.github.io/solar-inverter-line-simulation](https://vishalgirase05.github.io/solar-inverter-line-simulation/)**. Nothing to install.

**Easiest:** download [`dist/solar-inverter-line-simulator.html`](dist/solar-inverter-line-simulator.html) and double-click it. It is a single self-contained file that works offline in Chrome, Edge or Firefox.

**From source:** open `web/index.html` in a browser. It needs `engine.js`, `view3d.js` and `lib/` next to it, so clone or download the whole folder. You can also serve it locally:

```bash
cd web
python -m http.server 8000
# then open http://localhost:8000
```

## Running the Python model

```bash
pip install -r requirements.txt
cd python
python line_sim.py                        # installed line: 15 assembly + 15 inspection stations
python line_sim.py --insp 4               # 4 inspection stations, as in the report's model
python line_sim.py --stations 18          # 18 assembly stations, as in the report's model
python line_sim.py --plots plots          # also save PNG charts to plots/
```

`python/results.txt` holds the output for all four station combinations, and `python/plots/` holds the charts.

## Results

Compared with the report's own simulation (18 assembly + 4 inspection stations, seed 11):

| Scenario | Report | This model |
|---|---|---|
| Running line, 12 h | 346 | 350 |
| Cold start (empty line), 10 h | 182 | 181 |
| Calibration stations slowed to 140 s, 12 h | 301 | 287 |
| All stations at 95 s, 12 h | 351 | 353 |

Lead time is 3 h 48 min in both.

With the installed line (15 assembly + 15 inspection stations), output is 352 units in 12 h at the same rate, lead time is 4 h 02 min (about 20 min longer), and a cold start gives 175 units in 10 h, with the first units leaving in hour 5.

| | |
|---|---|
| ![Station states](python/plots/station_states_15st.png) | ![Rack fill, cold start](python/plots/rack_fill_cold_start_15st.png) |
| ![Output vs slowest station](python/plots/output_vs_slowest_station_15st.png) | ![Hourly output, 18 stations](python/plots/hourly_output_18st.png) |

## Repository layout

```
web/            browser simulator (index.html, engine.js, view3d.js, lib/)
python/         SimPy model, results.txt, plots/
dist/           single-file build of the web simulator
```

## Licence

The code is released under the [MIT Licence](LICENSE).

## Credits

Final-year B.Tech project, Department of Robotics & Automation, K. K. Wagh Institute of Engineering Education and Research, Nashik (2026-27). Guide: Prof. M. Badhe.

The 3D view uses [three.js](https://threejs.org/) r147 and its OrbitControls (MIT licence, © three.js authors), included in `web/lib/`.
