// Builds the game for the browser (#7, #11): the page, the simulation worker
// and the fleet worker, into site/, with the sample fleets built in.
// node tools/build.ts [--watch]
import { build, context, type BuildOptions } from 'esbuild';
import { execSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { marked } from 'marked';

const root = new URL('../', import.meta.url).pathname;
const out = root + 'site/';
mkdirSync(out, { recursive: true });

// The sample fleets the workshop offers, by file name
const programs = Object.fromEntries([
  ['starter', 'samples/starter.js'], ['trader', 'samples/trader.js'], ['lesson1', 'samples/lesson1-one-drone.js'], ['lesson2', 'samples/lesson2-trading.js'], ['lesson3', 'samples/lesson3-upgrading.js'],
  ['bootstrap', 'test/programs/bootstrap.js'],
].map(([name, file]) => [name, readFileSync(root + file, 'utf8')]));

// Which build of the game this is, kept in saved runs: the package version and the commit
let commit = 'dev';
try { commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); } catch { /* not a git checkout */ }
const game = `${JSON.parse(readFileSync(root + 'package.json', 'utf8')).version ?? '0'} (${commit})`;

const options: BuildOptions = {
  entryPoints: { main: root + 'src/ui/main.ts', sim: root + 'src/run/sim-worker.ts', fleet: root + 'src/fleet/worker.ts' },
  outdir: out, bundle: true, format: 'esm', target: 'es2022', sourcemap: true, minify: true,
  // The fleet worker only imports node:worker_threads when it runs under Node
  external: ['node:*'],
  define: { __PROGRAMS__: JSON.stringify(programs), __GAME__: JSON.stringify(game) },
  logLevel: 'info',
};

for (const f of ['style.css', 'coi.js']) copyFileSync(root + 'src/ui/' + f, out + f);
// The page, with the players' guide rendered into its Guide page (its first heading is the page's own title)
const guide = marked.parse(readFileSync(root + 'docs/guide.md', 'utf8').replace(/^# .*\n/, ''), { async: false });
writeFileSync(out + 'index.html', readFileSync(root + 'src/ui/index.html', 'utf8').replace('<!-- GUIDE -->', guide));
// The rendered pictures (tools/render/frontiers.py)
cpSync(root + 'src/ui/img', out + 'img', { recursive: true });
if (process.argv.includes('--watch')) await (await context(options)).watch();
else await build(options);
