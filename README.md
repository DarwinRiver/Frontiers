# Frontiers
Browser based space economy in a bottle

You write one JavaScript program to run a fleet of drones. Its drones arrive in a new, randomly generated solar system and mine, refine, make parts, trade and launch more drones, while charts show the economy you've grown. Made for learning to program, following on from [Advolition](https://github.com/Ludocia/Advolition), with ideas from [Ex Machinis](https://github.com/Ludocia/ExMachinis).

- [Design spec (draft)](docs/design.md)
- [Runtime speed benchmark](bench/README.md)

## Development

The engine is TypeScript in `src/engine/`, run directly by Node 22 (no build step for tests).

```bash
npm install
npm test                           # the engine's and the fleet worker's tests
npm run check                      # type check
node tools/engine-speed.ts 10000   # engine speed with 10,000 drones
node tools/fleet-speed.ts 10000    # engine, messages and program together
node tools/balance.ts             # play test/programs/growth.js for 90 days and report
```

To watch a run in the browser:

```bash
npm run build    # bundles the run screen into site/ (add -- --watch to rebuild on change)
npm run serve    # serves site/ at http://localhost:8080 with the headers it needs
```

The page has the workshop (write, load and save fleets as cards) and the run screen. The page, the simulation and the fleet's program each run on their own thread (`src/ui/`, `src/run/`, `src/fleet/`); cards are in `src/cards/`.
