# Frontiers
Browser based space economy in a bottle

You write one JavaScript program to run a fleet of drones. Its drones arrive in a new, randomly generated solar system and mine, refine, make parts, trade and launch more drones, while charts show the economy you've grown. Made for learning to program. A game by Darwin River.

- [Play it](https://darwinriver.github.io/Frontiers/)
- [Players' guide](docs/guide.md): the program interface, recipes and rules
- Samples: [Lesson 1](samples/lesson1-one-drone.js), [Lesson 2](samples/lesson2-trading.js), [Lesson 3](samples/lesson3-upgrading.js), [Starter](samples/starter.js), [Trader](samples/trader.js)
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
node tools/balance.ts             # play samples/starter.js for 90 days and report
```

To watch a run in the browser:

```bash
npm run build    # bundles the run screen into site/ (add -- --watch to rebuild on change)
npm run serve    # serves site/ at http://localhost:8080 with the headers it needs
npm run serve -- --pages   # or as GitHub Pages serves it, at http://localhost:8080/Frontiers/
npm run smoke    # drives the built game in Chromium both ways (needs Playwright's Chromium)
```

GitHub Actions runs the type check, the tests, the build and the smoke test on every push and pull request (`.github/workflows/ci.yml`), and publishes `main` to GitHub Pages (`pages.yml`). Pages can't send the headers the game needs to share memory between its threads, so `src/ui/coi.js` adds them with a service worker.

The page loads Darwin River's gameplay counts and feedback panel (`https://darwinriver.github.io/feedback/dr-feedback.js`, called through `src/ui/stats.ts`): a few counts such as games started and ended, never code or a player's own card names. What is recorded, and the opt-out, are at https://darwinriver.github.io/privacy.html. The smoke test opts out, so tests send nothing.

The page has the workshop (write, load and save fleets as cards) and the run screen. The page, the simulation and the fleet's program each run on their own thread (`src/ui/`, `src/run/`, `src/fleet/`); cards are in `src/cards/`.
