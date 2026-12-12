// Builds the game for the browser (#7, #11): the page, the simulation worker
// and the fleet worker, into site/, with the sample fleets built in.
// node tools/build.ts [--watch]
import { build, context, type BuildOptions } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url).pathname;
const out = root + 'site/';
mkdirSync(out, { recursive: true });

// The sample fleets the run screen offers (the workshop and cards come with #9)
const programs = {
  'Growth (balance check fleet)': readFileSync(root + 'test/programs/growth.js', 'utf8'),
  'Bootstrap (first drone)': readFileSync(root + 'test/programs/bootstrap.js', 'utf8'),
};

const options: BuildOptions = {
  entryPoints: { main: root + 'src/ui/main.ts', sim: root + 'src/run/sim-worker.ts', fleet: root + 'src/fleet/worker.ts' },
  outdir: out, bundle: true, format: 'esm', target: 'es2022', sourcemap: true, minify: true,
  // The fleet worker only imports node:worker_threads when it runs under Node
  external: ['node:*'],
  define: { __PROGRAMS__: JSON.stringify(programs) },
  logLevel: 'info',
};

for (const f of ['index.html', 'style.css']) copyFileSync(root + 'src/ui/' + f, out + f);
if (process.argv.includes('--watch')) await (await context(options)).watch();
else await build(options);
