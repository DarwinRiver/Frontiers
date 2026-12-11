# Frontiers
Browser based space economy in a bottle

You write one JavaScript program, a company. Its drones arrive in a new, randomly generated solar system and mine, refine, make parts, trade and build more drones, while charts show the economy you've grown. Made for learning to program, following on from [Advolition](https://github.com/Ludocia/Advolition), with ideas from [Ex Machinis](https://github.com/Ludocia/ExMachinis).

- [Design spec (draft)](docs/design.md)
- [Runtime speed benchmark](bench/README.md)

## Development

The engine is TypeScript in `src/engine/`, run directly by Node 22 (no build step for tests).

```bash
npm install
npm test                           # the engine's and the company worker's tests
npm run check                      # type check
node tools/engine-speed.ts 10000   # engine speed with 10,000 drones
node tools/company-speed.ts 10000  # engine, messages and program together
```
