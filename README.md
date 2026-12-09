# BoardBudget

BoardBudget helps hardware designers catch a rail overload before committing to a proposed component change. Import a board's rail ratings and estimated idle, active, and startup currents. Compare the baseline against a different current for one component and see which rail has the least relative headroom.

## Run

Use Node.js 24 or newer. BoardBudget has no package dependencies.

```sh
node server.ts
```

Open [the local workbench](http://127.0.0.1:8199/). Use `node server.ts --port 8299` to choose another port. The server listens on loopback. It keeps analyzed board data in memory for the duration of the request.

## Try a startup fix

The fictional gateway's radio and accessory share a rail with a nominal 2,000 mA rating. Its 75% usable rating leaves 1,500 mA of capacity. The two loads require 1,620 mA together during startup, putting the rail 120 mA over budget.

Change the accessory's startup current from 520 to 300 mA. The candidate draws 1,400 mA from the rail, with 100 mA to spare. The idle and active budgets remain the same. Startup rail output falls from 8.1 W to 7.0 W.

```sh
node cli.ts demo
node cli.ts example | node cli.ts analyze --file - --component aux --mode startup --current 300
```

To analyze a file, use `node cli.ts analyze --file board.json`. Omit the component, mode, and current flags for a baseline-only report.

## Board JSON

The browser import and CLI accept this shape. Use `node cli.ts example` to print the complete gateway model.

```json
{
  "name": "Sensor board",
  "rails": [
    { "id": "logic", "label": "Logic", "voltageMv": 3300, "ratedMa": 1000, "usablePercent": 80 }
  ],
  "components": [
    { "id": "cpu", "label": "Controller", "rail": "logic", "currents": { "idle": 100, "active": 300, "startup": 420 } }
  ]
}
```

BoardBudget accepts UTF-8 JSON up to 64 KiB, 1 to 16 rails, and up to 128 components. Each rail and component needs a unique identifier within its respective list. An identifier can have up to 24 lowercase letters, digits, hyphens, or underscores and must begin with a lowercase letter. A rail's voltage must be 1 to 60,000 mV, its rating 1 to 100,000 mA, and its usable rating 1% to 100% with at least 1 usable mA. Component currents must be whole numbers from 0 to 100,000 mA and refer to an existing rail.

## Budget model

For each mode, the workbench sums the component currents on each rail. It rounds rated current times usable percentage down to whole mA and subtracts load to get margin. Exact per-rail power uses `voltageMv × currentMa` in microwatts. Mode power is the sum of **rail output** power. The limiting rail is the one with the smallest margin as a fraction of its usable capacity.

Each mode is a simultaneous, static load snapshot. Startup values are inputs, so this tool cannot establish their overlap or duration. This planning model omits conversion losses, regulator transients, voltage drop, heating, and fault behavior. Use measured current profiles and component datasheets when designing real hardware.

## Tests

```sh
node --test test/board.test.ts
node --check web/app.js
```

The tests exercise the actual CLI and loopback HTTP API, including an overloaded startup and candidate fix, capacity rounding, 64 KiB input limits, strict reference validation, and exact power calculations.

[Engineering walkthrough](ENGINEERING.md) covers a reproducible comparison, the expected evidence, and the model boundary.
