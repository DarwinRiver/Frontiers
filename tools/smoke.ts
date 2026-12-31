// The browser smoke test (#11): builds nothing, serves site/ and drives it in
// Chromium twice, once as `npm run serve` serves it (with the isolation
// headers) and once as GitHub Pages does (under /Frontiers/, without them, so
// the service worker has to isolate the page). Each time it checks that the
// page is isolated, a card saves and loads back with the same code, a short
// run finishes with a score, and an endless loop is stopped naming its drone.
// npm run build && npm run smoke
// npm run smoke -- --url=https://darwinriver.github.io/Frontiers/   (the published site)
import { chromium, type Page } from 'playwright';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './serve.ts';

const LOOP = `// @name Loop
// @start refiner
async function company(me) {
  if (me.identity === 'refiner') for (;;) {}
  await me.wait(1);
}
`;

let failed = 0;
function check(ok: unknown, what: string): void {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed++;
}

/** Puts code in the workshop's editor, as typing it would */
const setCode = (p: Page, text: string) => p.evaluate(t => {
  const a = document.querySelector<HTMLTextAreaElement>('.code-input')!;
  a.value = t; a.dispatchEvent(new Event('input', { bubbles: true }));
}, text);
const code = (p: Page) => p.evaluate(() => document.querySelector<HTMLTextAreaElement>('.code-input')!.value);
const statusIs = (p: Page, re: RegExp, timeout = 60000) =>
  p.waitForFunction(s => new RegExp(s).test(document.querySelector('#status')!.textContent ?? ''), re.source, { timeout })
    .catch(async e => { throw new Error(`waited for the status to match ${re}, but it reads "${await p.textContent('#status')}"`, { cause: e }); });

/** Plays on until n days have ended, then stops the game: games have no length */
async function playDays(p: Page, n: number): Promise<void> {
  await p.waitForFunction(n => Number((document.querySelector('#day-slider') as HTMLInputElement).max) >= n, n, { timeout: 180000 });
  await p.click('#stop');
  await statusIs(p, /You stopped the game/, 60000);
}

/** Sets the speed slider: 0 is 0.1 days a second, 10 one, 20 ten, 31 as fast as it goes */
const setSpeed = (p: Page, v: number) => p.evaluate(v => { const s = document.querySelector('#speed-slider') as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event('input')); }, v);
/** Moves the look-back slider all the way right: back to now */
const backToNow = (p: Page) => p.evaluate(() => { const s = document.querySelector('#day-slider') as HTMLInputElement; s.value = s.max; s.dispatchEvent(new Event('input')); });

/** Goes to one of the site's pages, as its menu does */
/** Adds a sample card through the + card at the end of the deck */
async function addSample(p: Page, label: string): Promise<void> {
  if (!(await p.isVisible('#add-card'))) await p.click('#deck-plus');
  await p.selectOption('#add-card', { label });
}

async function go(p: Page, page: string): Promise<void> {
  await p.evaluate(pg => { location.hash = pg; }, page);
  await p.waitForSelector(`#page-${page}:not([hidden])`);
}

async function run(mode: 'headers' | 'pages', port: number, url?: string): Promise<void> {
  const pages = mode === 'pages';
  const base = pages ? '/Frontiers/' : '/';
  const server = url ? null : await serve({ port, base, isolate: !pages });
  const browser = await chromium.launch();
  const dir = mkdtempSync(join(tmpdir(), 'frontiers-smoke-'));
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    // Darwin River's gameplay counts (dr-feedback.js): opted out, so tests never send any
    await context.addInitScript(() => { try { localStorage.setItem('dr-optout', '1'); } catch { /* storage off */ } });
    // ...and its "How was that game?" box, which opens after a game, is hidden so it can't sit over the buttons the test clicks
    await context.addInitScript(() => addEventListener('DOMContentLoaded', () => {
      const st = document.createElement('style'); st.textContent = '.dr-fb[role="dialog"] { display: none !important; }'; document.head.append(st);
    }));
    const p = await context.newPage();
    const errors: string[] = [];
    let ignored = 0;
    // Errors from Darwin River's feedback script (dr-feedback.js) and the service it reports to don't count:
    // it isn't part of the game, it fails where its host is blocked, and the game runs without it
    const feedback = (where = '') => /\/feedback\/|supabase\.co/.test(where);
    p.on('console', m => { if (m.type() === 'error' && !feedback(m.location().url) && !feedback(m.text())) errors.push(m.text()); });
    p.on('requestfailed', r => { if (feedback(r.url())) ignored++; });
    p.on('pageerror', e => { if (!feedback(e.stack)) errors.push(e.message); });
    // "Discard your changes?" when cancelling an edited card: yes
    p.on('dialog', d => void d.accept());
    console.log(url ? `\nThe published site, ${url}:` : `\n${pages ? 'As GitHub Pages serves it (no headers; the service worker isolates the page)' : 'With the isolation headers'}:`);

    await p.goto(url ?? `http://localhost:${port}${base}`);
    // Without headers, the service worker reloads the page once
    await p.waitForFunction(() => crossOriginIsolated, null, { timeout: 15000 }).catch(() => undefined);
    check(await p.isVisible('#page-home') && await p.locator('.site-nav .drop').count() === 2, 'the home page opens, with the site menus');
    await p.click('.site-nav .drop button >> text=Economy');
    await p.click('.drop-menu a[href="#economy"]');
    await p.waitForSelector('#page-economy:not([hidden])', { timeout: 5000 }).catch(() => undefined);
    check(await p.isVisible('#page-economy') && !(await p.isVisible('#page-home')) && /^Trends/.test(await p.title()), 'a menu opens another page');
    check(await p.locator('#page-guide h2').count() > 5, 'the players\' guide is on its own page');
    await go(p, 'lessons');
    check(await p.locator('#lessons li').count() === 4 && await p.locator('#sample-decks li').count() >= 3 && await p.locator('#sample-cards li').count() >= 12,
      'the lessons page lists the lessons, sample decks and sample companies');
    check(await p.evaluate(() => crossOriginIsolated), 'the page is cross-origin isolated');
    await go(p, 'deck');
    const first = await p.locator('#deck li').allTextContents();
    check(first.length === 6 && await p.locator('#deck select, #deck input').count() === 0 && first.every(t => !/◀|▶|Start as|Arrives/.test(t)),
      `the first deck is six named companies, with no start or day controls (${first.length})`);
    // The workshop isn't in the menu, and opens only to edit a deck's card
    await p.evaluate(() => { location.hash = 'workshop'; });
    await p.waitForSelector('#page-deck:not([hidden])');
    check(await p.locator('.site-nav a[data-page="workshop"]').count() === 0 && await p.isVisible('#page-deck'), 'the workshop is not in the menu, and without a card to edit the deck shows');
    await p.click('#deck li:nth-child(2) button[aria-label^="Edit"]');
    await p.waitForSelector('#page-workshop:not([hidden]) .code-input');
    check(await p.textContent('#fleet-name') === 'Deep Vein Mining' && !(await p.isVisible('.site-nav .menu')) && !(await p.isVisible('#run-bar')),
      'Edit opens the card in the workshop, with no menu or run bar: it is left by saving or cancelling');

    // A card saves and loads back
    const original = await code(p);
    const [download] = await Promise.all([p.waitForEvent('download'), p.click('#save-card')]);
    const card = join(dir, download.suggestedFilename());
    await download.saveAs(card);
    await p.selectOption('#sample', 'gap-runners');
    check(await p.textContent('#fleet-name') === 'Gap Runners Trading' && !(await p.textContent('#checks'))?.match(/error/i), 'a sample company loads with no errors');
    const [download2] = await Promise.all([p.waitForEvent('download'), p.click('#save-card')]);
    const card2 = join(dir, 'gap-runners-' + download2.suggestedFilename());
    await download2.saveAs(card2);
    await p.selectOption('#sample', 'lesson1');
    check(await p.textContent('#fleet-name') === 'Lesson 1: One Drone', 'a sample loads');
    await p.setInputFiles('#file', card);
    await p.waitForFunction(() => /Loaded the card|couldn.t/.test(document.querySelector("#checks")!.textContent ?? ""), null, { timeout: 30000 });
    check(await code(p) === original, `the saved card (${download.suggestedFilename()}) loads back with the same code`);
    // A syntax error says its line, with a button that selects it in the editor (#94)
    await setCode(p, original.replace(/async function company\(me\) \{/, 'async function company(me) {\n  if (me.holdFree > 0 {}'));
    const broken = (await code(p)).split('\n').findIndex(l => l.includes('if (me.holdFree > 0 {')) + 1;
    const said = (await p.textContent('#checks')) ?? '';
    await p.click('#checks .go-line');
    const picked = await p.evaluate(() => { const a = document.querySelector<HTMLTextAreaElement>('.code-input')!; return a.value.slice(0, a.selectionStart).split('\n').length; });
    check(said.includes(`Line ${broken}, column`) && picked === broken, `a syntax error names its line and Go to line selects it (line ${broken}: "${said.slice(0, 80)}", selected ${picked})`);
    // Cancel leaves the card as it was, even after changes
    await setCode(p, original + '\n// a change\n');
    await p.click('#cancel-edit');
    await p.waitForSelector('#page-deck:not([hidden])');
    const kept = await p.evaluate(() => (JSON.parse(localStorage.getItem('frontiers:deck')!) as { code: string }[])[1].code);
    check(kept === original && await p.isVisible('.site-nav .menu'), 'Cancel discards the changes and goes back to the deck');
    // Save keeps them
    await p.click('#deck li:nth-child(2) button[aria-label^="Edit"]');
    await p.waitForSelector('#page-workshop:not([hidden])');
    await setCode(p, original.replace('// @version 2.0', '// @version 2.1'));
    await p.click('#save-edit');
    await p.waitForSelector('#page-deck:not([hidden])');
    const saved1 = await p.evaluate(() => (JSON.parse(localStorage.getItem('frontiers:deck')!) as { code: string }[])[1].code);
    check(saved1.includes('// @version 2.1') && /Saved Deep Vein Mining/.test(await p.textContent('#deck-note') ?? ''), 'Save keeps the changes in the deck');
    // The blank + card at the end of the deck imports several card images at once; a company already in the deck is refused
    const n0 = await p.locator('#deck li').count();
    const closed = !(await p.isVisible('#deck-import'));
    await p.click('#deck-plus');
    check(closed && await p.isVisible('#deck-import') && await p.isVisible('#deck-new') && !(await p.isVisible('#deck-plus')), 'the + card at the end of the deck opens the ways to add cards');
    await p.setInputFiles('#deck-file', [card2, card]);
    await p.waitForFunction(() => /Added|Couldn/.test(document.querySelector('#deck-note')?.textContent ?? ''), null, { timeout: 30000 });
    const note1 = await p.textContent('#deck-note') ?? '';
    check(await p.locator('#deck li').count() === n0 + 1 && /Added Gap Runners Trading/.test(note1) && /already has Deep Vein Mining/.test(note1),
      `card images are imported into the deck together, and a duplicate company is refused: "${note1.slice(0, 120)}"`);
    await p.click('#deck li:last-child button[aria-label^="Remove"]');

    // A short run at full speed, from the deck page, in a named system (the checks below expect system "1")
    check(await p.textContent('.site-nav a[data-page="deck"]') === 'Colony' && /^Colony:/.test(await p.textContent('#page-deck .page-title') ?? ''),
      'the Deck page is called Colony');
    check(await p.locator('.site-nav .menu > li > a[data-page="colony"]').textContent() === 'Star System' && await p.locator('.drop-menu a[data-page="colony"]').count() === 0
      && await p.locator('#page-colony #seed, #page-colony #dice').count() === 2 && await p.locator('#run-bar #seed, #page-deck #seed').count() === 0,
      'Star System is in the top menu, not under Economy, and the star system is chosen at the top of its page');
    await go(p, 'colony');
    check(await p.textContent('#page-colony .page-title') === 'Star System', 'the page is called Star System');

    check(await p.locator('#days, #save-run, #open-run, #pause').count() === 0 && await p.getAttribute('#seed', 'placeholder') === 'Star system',
      'the run bar has no days, save run, open run or separate pause, and the star system box reads "Star system"');
    await p.fill('#seed', '1');
    check(await p.isVisible('#speed-slider') && !(await p.isVisible('#day-slider')) && await p.locator('#day-now, #speeds').count() === 0,
      'the speed slider shows before a game, in place of the look-back slider, and there is no Back to now button');
    await setSpeed(p, 31);
    check(await p.textContent('#speed-label') === 'As fast as it goes', 'the speed slider\'s last step runs as fast as it goes');
    await p.click('#start');
    check(await p.textContent('#start') === 'Pause', 'Run turns into Pause while the game plays');
    const controls = await p.evaluate(() => { window.scrollTo(0, 2000); const r = (id: string) => document.getElementById(id)!.getBoundingClientRect(); return { start: r('start'), speed: r('speed-slider') }; });
    check(controls.start.top < 120 && Math.abs(controls.speed.top + controls.speed.height / 2 - (controls.start.top + controls.start.height / 2)) < 12,
      'the game controls stay at the top of the page, with the slider on the line of Run and Stop');
    await p.evaluate(() => window.scrollTo(0, 0));
    await playDays(p, 20);
    check(await p.textContent('#start') === 'Run', 'Pause turns back into Run when the game stops');
    check(await p.isVisible('#page-colony'), 'a run opens the colony overview');
    // Cards carry no level: a game writes nothing into the deck's cards
    const levelled = await p.evaluate(() => (JSON.parse(localStorage.getItem('frontiers:deck')!) as { code: string }[]).filter(c => /@level/.test(c.code)).length);
    check(!/level/.test((await p.textContent('#status')) ?? '') && levelled === 0, 'a game gives the deck\'s cards no level');
    const total = Number((await p.textContent('#score-total'))!.replace(/,/g, ''));
    const milestones = await p.locator('#milestones li.done').count();
    check(await p.locator('#findings li').count() > 0 || /Nothing looks wrong/.test((await p.textContent('#findings-note')) ?? ''), 'the "what went wrong" panel has its say');
    check(await p.locator('#ch-act svg').count() === 1 && await p.locator('#lg-act span, #lg-act li, #lg-act div').count() > 0, 'the activity chart shows what the drones did');
    // A company's stats page, from the Stats button on its card: its market stats, and its drones linking to their own pages
    await go(p, 'deck');
    await p.click('#deck li:nth-child(2) button[aria-label*="stats in this game"]');
    await p.waitForSelector('#page-company:not([hidden])');
    await p.waitForFunction(() => document.querySelectorAll('#co-drones tbody tr').length > 0, null, { timeout: 15000 });
    const coName = await p.textContent('#co-name');
    const goodsRows = await p.locator('#co-goods tbody tr').count();
    check(await p.locator('#lg-co-hold').count() === 1 && !/Fitted modules/.test(await p.textContent('#page-company') ?? ''),
      'the company page charts its holdings over time, without a list of fitted modules');
    check(coName === 'Deep Vein Mining' && goodsRows > 0 && await p.locator('#co-tiles .tile').count() === 6 && await p.locator('#ch-co-drones svg').count() === 1,
      `Stats on a card opens its company's page, with its market stats (${coName}, ${goodsRows} goods)`);
    const droneId = (await p.textContent('#co-drones tbody tr:first-child td:first-child'))!.trim();
    await p.click('#co-drones tbody tr:first-child');
    await p.waitForSelector('#page-drones:not([hidden])');
    await p.waitForFunction(id => new RegExp(`^Drone ${id}:`).test(document.querySelector('#drone-title')?.textContent ?? ''), droneId, { timeout: 15000 });
    check(/Traded so far/.test(await p.textContent('#inspect') ?? ''), `a drone in the company's list opens its own page (drone ${droneId}), with what it has traded so far`);
    await go(p, 'diagnostics');
    // Inactive drones: hovering a day names the drones inactive longest, and clicking it looks back and follows one
    {
      await p.locator('#ch-idle').scrollIntoViewIfNeeded();
      const box = (await p.locator('#ch-idle').boundingBox())!;
      const x = box.x + box.width * 0.85, y = box.y + box.height * 0.5;
      await p.mouse.move(x, y);
      const tipText = await p.textContent('.ex-tip');
      await p.mouse.click(x, y);
      await p.waitForFunction(() => /^End of Day/.test(document.querySelector('#day-label')!.textContent ?? '')
        && /^Drone \d+/.test(document.querySelector('#drone-title')!.textContent ?? ''), null, { timeout: 10000 }).catch(() => undefined);
      check(await p.locator('#ch-idle svg').count() === 1 && /Longest: drone/.test(tipText ?? '') && /^Drone \d+/.test((await p.textContent('#drone-title')) ?? ''),
        'the inactive-drones chart names the longest and follows one');
      check(await p.isVisible('#page-drones'), 'following a drone goes to the drones page');
      await backToNow(p);
      await go(p, 'diagnostics');
    }
    // How long things wait: ask about bodies, then offers; each gets an answer and a chart
    await p.selectOption('#wq-kind', 'body');
    await p.waitForFunction(() => /bod(y|ies)/.test(document.querySelector('#wq-answer')!.textContent ?? ''), null, { timeout: 20000 });
    await p.selectOption('#wq-kind', 'offer');
    await p.waitForFunction(() => /^(Offers sold|No offer)/.test(document.querySelector('#wq-answer')!.textContent ?? '')
      && !!document.querySelector('#wq-good'), null, { timeout: 10000 });
    check(await p.locator('#ch-waits svg').count() === 1 && await p.locator('#wq-longest li').count() > 0
      && await p.locator('#ch-waits-age svg').count() === 1 && await p.locator('#ch-waits-start svg').count() === 1,
      'latency questions get an answer, charts over the run and the longest waits');
    // Goods, modules and deposits too, each with its own answer and the longest waits
    const kinds: [string, RegExp][] = [['resource', /units were used|No goods/], ['equipment', /Modules were used again|No module/], ['deposit', /deposits have been mined|No deposit/]];
    for (const [kind, said] of kinds) {
      await p.selectOption('#wq-kind', kind);
      await p.waitForFunction(r => new RegExp(r).test(document.querySelector('#wq-answer')!.textContent ?? ''), said.source, { timeout: 10000 });
    }
    check(await p.locator('#wq-longest li').count() > 0 && await p.locator('#wq-longest button', { hasText: 'Show on the map' }).count() > 0,
      'goods, modules and deposits get answers, and a deposit can be shown on the map');
    // The overview: a row for every kind of wait; its "lost most on" button asks about that
    check(await p.locator('#wq-overview tbody tr').count() === 7 && await p.locator('#wq-overview svg').count() === 7, 'the waits overview has a row and a trend for every kind');
    await p.locator('#wq-overview tbody tr').nth(2).locator('td.why button').click();
    await p.waitForFunction(() => (document.querySelector('#wq-kind') as HTMLSelectElement).value === 'resource'
      && !!(document.querySelector('#wq-good') as HTMLSelectElement | null)?.value, null, { timeout: 10000 });
    // A finding links to the wait question behind it
    const ask = p.locator('#findings button', { hasText: 'Wait times' }).first();
    if (await ask.count()) {
      const before = (await p.textContent('#wq-answer')) ?? '';
      await ask.click();
      await p.waitForFunction(t => (document.querySelector('#wq-answer')!.textContent ?? '') !== t, before, { timeout: 10000 });
    }
    check(true, 'the overview and findings ask wait questions');
    await p.selectOption('#wq-kind', 'drone');
    check(total > 0 && milestones >= 3, `a 20-day run finishes and scores (${total} points, ${milestones} milestones)`);
    check(await p.locator('#results tbody tr').count() >= 1, 'its result is kept');

    // Looking back at a past day (#25): the tiles, market and inspector show that day
    await p.$eval('#day-slider', e => { (e as HTMLInputElement).value = '5'; e.dispatchEvent(new Event('input')); });
    await p.waitForFunction(() => /Market on Day 6/.test(document.querySelector('#market-title')!.textContent ?? ''), null, { timeout: 10000 });
    await go(p, 'colony');
    check(await p.isVisible('#page-colony #drones') && await p.locator('.site-nav a[data-page="drones"]').count() === 0,
      'the drone table is on the Star System page, by the map, and Drones is no longer in the menu');
    const dots = await p.evaluate(() => ({ busy: document.querySelectorAll('#map circle.drone.busy').length, idle: document.querySelectorAll('#map circle.drone:not(.busy):not(.in-flight)').length,
      faint: getComputedStyle(document.querySelector('#map circle.drone:not(.busy):not(.in-flight)') ?? document.body).opacity }));
    // A flying drone's dot is a plain dot the size of the others: no outline
    const flyer = await p.evaluate(() => { const c = document.querySelector('#map circle.drone.in-flight'); const o = document.querySelector('#map g.body circle.drone');
      return c ? { stroke: getComputedStyle(c).stroke, same: !o || c.getAttribute('r') === o.getAttribute('r') } : null; });
    check(!flyer || (flyer.stroke === 'none' && flyer.same), `a flying drone is a plain dot the size of the others (${JSON.stringify(flyer)})`);
    check(dots.busy > 0 && (dots.idle === 0 || Number(dots.faint) < 0.5), `the map lights up drones at work (${dots.busy} at work, ${dots.idle} faint)`);
    // Map labels stay inside the map, and don't sit on top of each other
    const labels = await p.evaluate(() => {
      const box = document.querySelector('#map svg')!.getBoundingClientRect();
      const rs = [...document.querySelectorAll('#map g.body text')].map(t => t.getBoundingClientRect());
      const out = rs.filter(r => r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1).length;
      let overlaps = 0;
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i], b = rs[j];
        if (a.left < b.right - 2 && a.right > b.left + 2 && a.top < b.bottom - 2 && a.bottom > b.top + 2) overlaps++;
      }
      return { n: rs.length, out, overlaps };
    });
    check(labels.n > 0 && labels.out === 0, `map labels stay inside the map (${labels.n} labels, ${labels.out} outside, ${labels.overlaps} overlapping)`);
    // On a narrow screen every menu item is on screen
    const wide = p.viewportSize()!;
    await p.setViewportSize({ width: 412, height: 800 });
    await p.waitForTimeout(200);
    const offMenu = await p.evaluate(() => [...document.querySelectorAll('.site-nav .menu > li')].filter(li => { const r = li.getBoundingClientRect(); return r.right > innerWidth + 1 || r.top < 0; }).map(li => li.textContent!.trim()));
    await p.setViewportSize(wide);
    check(offMenu.length === 0, `on a 412px screen every menu item is on screen${offMenu.length ? ` (off: ${offMenu.join(', ')})` : ''}`);
    check(await p.locator('#whole').count() === 0 && await p.locator('#map g.body').count() > 3, `the map always shows the whole system, with no checkbox (${await p.locator('#map g.body').count()} bodies)`);
    await p.click('#drones tbody tr:nth-child(2)');
    await p.waitForSelector('#page-drones:not([hidden])');
    check(!(await p.isVisible('#page-drones #drones')), 'clicking a drone in the table opens its own page, which has no table of every drone');
    await p.waitForFunction(() => /at the end of Day 6/.test(document.querySelector('#inspect h2')!.textContent ?? ''), null, { timeout: 10000 });
    check(await p.locator('#ch-dx-act svg').count() === 1 && /^Since Day/.test((await p.textContent('#dx-note')) ?? ''),
      'the drone explorer follows the inspected drone over the run');
    const traded = await p.locator('#market tbody tr').count();
    const quotes = await p.$$eval('#market tbody td:nth-child(6), #market tbody td:nth-child(7)', tds => tds.map(td => td.textContent ?? ''));
    const heads = await p.$$eval('#market thead th', ths => ths.map(th => th.textContent));
    check(quotes.length > 0 && quotes.every(q => q === '–' || /^\d[\d,]* for \d+\.\d\d$/.test(q)) && quotes.some(q => q !== '–') && !heads.includes('Wanted') && !heads.includes('Offered'),
      `the market table shows the best bid and ask as units for price (${quotes.find(q => q !== '–')}), with no Wanted or Offered columns`);
    const acts = await p.locator('#inspect .acts li').count();
    check(traded > 0 && acts > 0, `looking back at day 6 shows its market (${traded} rows) and what a drone did (${acts} lines)`);
    // The drone page names its company, linking to the company's page, and charts what its hold carried
    const holdChart = await p.locator('#ch-dx-hold svg rect').count() > 0 || /held nothing at the end/.test(await p.textContent('#ch-dx-hold') ?? '');
    const company = (await p.textContent('#inspect .company-link'))?.trim();
    const tank = await p.locator('#ch-dx-tank svg path, #ch-dx-tank svg polyline, #ch-dx-tank svg circle').count() > 0 || /appears once a day is over/.test(await p.textContent('#ch-dx-tank') ?? '');
    check(tank && await p.textContent('#lg-dx-tank') === 'fuel in the tank', 'the drone page charts the fuel in its tank over time');
    check(holdChart && /<dt>Company<\/dt>/.test(await p.innerHTML('#inspect')) && !/<dt>Fleet<\/dt>/.test(await p.innerHTML('#inspect')),
      `the drone page names its company (${company}) and charts its hold good by good`);
    await p.click('#inspect .company-link');
    await p.waitForSelector('#page-company:not([hidden])');
    await p.waitForFunction(n => document.querySelector('#co-name')?.textContent === n, company, { timeout: 15000 });
    check(true, 'the company on a drone page links to the company\'s page');
    // The market explorer follows a good chosen from the market panel
    await go(p, 'market');
    const good = (await p.locator('#market tbody tr').first().locator('td').nth(1).textContent())!;
    await p.locator('#market tbody tr').first().click();
    await p.waitForFunction(g => (document.querySelector('#ex-note')!.textContent ?? '').startsWith(`${g} at`), good, { timeout: 10000 });
    check(await p.locator('#ch-ex-units svg, #ch-ex-price svg').count() >= 1 && await p.locator('#ex-flows tbody tr').count() >= 1,
      `the market explorer follows ${good} over the run, with who traded it by function`);
    await backToNow(p);
    await p.waitForFunction(() => document.querySelector('#day-label')!.textContent === 'Now', null, { timeout: 10000 });
    // The Industry page, in the top menu: every good, how many exist, and a click opens its market
    check(await p.textContent('.menu > li > a[data-page="industry"]') === 'Industry' && await p.locator('.drop-menu a[data-page="production"]').count() === 0,
      'Industry is in the top menu, no longer under Economy');
    await go(p, 'industry');
    await p.waitForFunction(() => document.querySelectorAll('.tm-item').length > 40 && document.querySelectorAll('.tm-lines path[d]').length > 40, null, { timeout: 10000 });
    const plates = Number((await p.textContent('.tm-item[data-good="plate"] .tm-n'))!.replace(/,/g, ''));
    // Each line's thickness shows how much went along it: the used ones grow, the unused ones are dashed
    const widths = await p.$$eval('.tm-lines path:not(.tm-flow)', ps => ps.map(x => ({ w: parseFloat((x as SVGPathElement).style.strokeWidth), unused: x.classList.contains('unused') })));
    const used = widths.filter(w => !w.unused);
    const moving = await p.$$eval('.tm-lines path.tm-flow', ps => ps.filter(x => getComputedStyle(x).display !== 'none' && getComputedStyle(x).animationName === 'tm-flow').length);
    const lit = await p.$$eval('.tm-item.active', xs => xs.map(x => (x as HTMLElement).dataset.good!));
    const into = await p.$$eval('.tm-lines path.active', ps => ps.length);
    const idleSolid = await p.$$eval('.tm-lines path:not(.tm-flow):not(.active)', ps => ps.filter(x => getComputedStyle(x).strokeDasharray === 'none').length);
    const activeDotted = await p.$$eval('.tm-lines path.active', ps => ps.filter(x => getComputedStyle(x).strokeDasharray !== 'none').length);
    check(idleSolid === 0 && activeDotted === 0, `lines not in use are dotted or dashed and lines in use are solid (${idleSolid} idle solid, ${activeDotted} active dotted)`);
    check(lit.length > 0 && moving === into && into > 0 && into <= used.length,
      `goods made or mined lately light up (${lit.join(', ')}), with dots only on the ${into} lines into them`);
    check(used.length > 0 && Math.max(...used.map(w => w.w)) > 4 && widths.some(w => w.unused && w.w <= 1),
      `Industry lines are sized by what flowed along them (${used.length} used, ${widths.length - used.length} not yet, thickest ${Math.max(...used.map(w => w.w)).toFixed(1)}px), unused ones dashed`);
    await p.click('.tm-item[data-good="plate"]');
    await p.waitForFunction(() => (document.querySelector('#ex-note')!.textContent ?? '').startsWith('plate at'), null, { timeout: 10000 });
    check(plates > 0 && await p.isVisible('#page-market'), `the Industry page counts goods (${plates} plates) and opens a good's market`);

    // A deck: one company per card, each with one drone; adding a card adds a company with its own standing
    await go(p, 'deck');
    const before = await p.locator('#deck li').count();
    await addSample(p, 'Gap Runners Trading');
    const companies = await p.locator('#deck li').count();
    await addSample(p, 'Gap Runners Trading');
    check(await p.locator('#deck li').count() === companies && /already has Gap Runners Trading/.test(await p.textContent('#deck-note') ?? ''),
      'a card already in the deck is refused: every card is a different company');
    await p.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('#deck img.deck-image')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 20000 });
    check(before >= 1 && companies === before + 1, `a card is added to the deck, each shown as its card (${before} → ${companies} companies)`);
    // Each card shows both sides as one full-size picture: saved (or copied) from the page, it loads as that card again
    const size = await p.$eval('#deck li:last-child img.deck-image', i => [(i as HTMLImageElement).naturalWidth, (i as HTMLImageElement).naturalHeight]);
    // With a mouse, the card slides to its back while the pointer is over it, and back to its front when it leaves; a click downloads it
    const shift = () => p.$eval('#deck li:last-child .deck-image', i => new DOMMatrix(getComputedStyle(i).transform).m41);
    await p.hover('#deck li:last-child .card-view');
    await p.waitForTimeout(600);
    const turned = await shift() < -10;
    const [shared] = await Promise.all([p.waitForEvent('download'), p.click('#deck li:last-child .card-view')]);
    await p.mouse.move(5, 5);
    await p.waitForTimeout(600);
    const front = Math.abs(await shift()) < 1;
    if (await p.isVisible('#deck-plus')) await p.click('#deck-plus');
    const sharedFile = join(dir, shared.suggestedFilename());
    await shared.saveAs(sharedFile);
    await p.setInputFiles('#deck-file', sharedFile);
    await p.waitForFunction(() => /already has|Added|Couldn/.test(document.querySelector('#deck-note')?.textContent ?? ''), null, { timeout: 30000 });
    check(turned && front && size[0] === 1500 && size[1] === 1050 && /already has Gap Runners Trading/.test(await p.textContent('#deck-note') ?? '')
      && await p.locator('#deck li:last-child button[aria-label^="Copy the card"]').count() === 1,
      `each card shows its front (${front}), slides to its back on hover (${turned}) and downloads when clicked (picture ${size.join(' × ')}), has Copy card, and the downloaded card loads as the card: "${(await p.textContent('#deck-note'))?.slice(0, 200)}" (${shared.suggestedFilename()})`);
    await p.fill('#deck-name', 'Smoke deck');
    const [savedDeck] = await Promise.all([p.waitForEvent('download'), p.click('#save-deck')]);
    await p.click('#deck li:last-child button[aria-label^="Remove"]');
    await p.setInputFiles('#deck-input', (await savedDeck.path())!);
    await p.waitForFunction(n => document.querySelectorAll('#deck li').length === n, companies, { timeout: 10000 });
    check(savedDeck.suggestedFilename() === 'smoke-deck.deck.json' && (await p.textContent('#deck-title')) === 'Smoke deck',
      `a deck is saved (${savedDeck.suggestedFilename()}) and opened again with all ${companies} companies`);
    await p.click('#start');
    await playDays(p, 20);
    const standings = await p.locator('#standings tbody tr').count();
    const swatches = await p.locator('#drones tbody .swatch').count();
    check(standings === companies && !(await p.$eval('#fleets-card', e => (e as HTMLElement).hidden)) && swatches >= companies,
      `a deck's run ranks every company (${standings} standings, ${swatches} drones marked by company)`);
    const columns = await p.locator('#standings thead th').count();
    // By company (#62): trade and output charts, and the drone table filtered to one company
    await go(p, 'economy');
    const companyCharts = await p.locator('#ch-fleet-trade svg, #ch-fleet-output svg').count();
    await go(p, 'colony');
    const everyone = await p.locator('#drones tbody tr').count();
    await p.selectOption('#drone-company', '0');
    await p.waitForFunction(n => document.querySelectorAll('#drones tbody tr').length < n, everyone, { timeout: 10000 });
    const one = await p.locator('#drones tbody tr').count();
    check(companyCharts === 2 && one >= 1 && one < everyone, `charts by company (${companyCharts}), and the drone table shows one company (${one} of ${everyone} drones)`);
    await p.selectOption('#drone-company', '');
    await go(p, 'deck');
    const deckRuns = await p.locator('#deck-results tbody tr').count();
    check(columns === 9 && deckRuns >= 1 && /Smoke deck/.test((await p.textContent('#results tbody')) ?? ''),
      `each company's line has every record (${columns} columns), and the deck's result is kept (${deckRuns} on the Colony page)`);
    await p.click('#deck li:last-child button[aria-label^="Remove"]');
    check(await p.locator('#deck li').count() === before, 'the card is removed from the deck');
    // A sample deck, from the lessons page
    await go(p, 'lessons');
    await p.click('#sample-decks li:has(h2:text-is("Specialists")) button');
    await p.waitForSelector('#page-deck:not([hidden])');
    const specialists = await p.locator('#deck li').allTextContents();
    check(specialists.length === 6 && new Set(specialists).size === 6 && specialists.some(t => t.includes('Keel Yard Assembly')) && (await p.textContent('#deck-title')) === 'Specialists',
      `a sample deck opens on the Colony page (${specialists.length} companies, each named)`);

    // A game with no limit: looking back opens only while paused or stopped; code can be updated
    // and cards launched while it plays; Stop ends it
    await setSpeed(p, 20);
    check(await p.textContent('#speed-label') === '10 days/s', `the speed slider is logarithmic ("${await p.textContent('#speed-label')}")`);
    await p.click('#start');
    await p.waitForFunction(() => document.body.classList.contains('live'), null, { timeout: 30000 });
    // While the game plays, a drone's page shows what it does when paused: inside it and its charts over the run, titled with its name
    await go(p, 'colony');
    await p.waitForFunction(() => document.querySelectorAll('#drones tbody tr').length > 0, null, { timeout: 30000 });
    await p.click('#drones tbody tr:first-child');
    await p.waitForSelector('#page-drones:not([hidden])');
    await p.waitForFunction(() => document.querySelector('#ch-dx-act svg') && /^Drone \d+: \S/.test(document.querySelector('#drone-title')?.textContent ?? ''), null, { timeout: 30000 });
    check(await p.evaluate(() => document.body.classList.contains('live')) && await p.isVisible('#drone-explorer') && await p.locator('#ch-dx-hold').count() === 1
      && /^Drone \d+: .* · Frontiers$/.test(await p.title()),
      `while the game plays, a drone's page shows its charts over the run, titled "${await p.textContent('#drone-title')}"`);
    await go(p, 'diagnostics');
    check(await p.isVisible('#page-diagnostics .review-note') && !(await p.isVisible('#findings-card')) && /no limit|Running: Day \d+$/.test(await p.textContent('#nav-run') ?? ''),
      'with no limit, the game plays on and looking back is closed while it does');
    // Once a day has ended, there is something to look back at
    await p.waitForFunction(() => Number((document.querySelector('#day-slider') as HTMLInputElement).max) > 0, null, { timeout: 30000 });
    await p.click('#start');
    await p.waitForFunction(() => !document.body.classList.contains('live'));
    check(await p.textContent('#start') === 'Run', 'pausing turns the button back into Run');
    check(await p.isVisible('#day-slider') && !(await p.isVisible('#speed-slider')), 'pausing swaps the speed slider for the look-back slider');
    check(await p.isVisible('#findings-card') && await p.isEnabled('#day-slider'), 'pausing opens looking back');
    // Looking back at the first day: the score, events and charts are as they stood then (#99)
    await p.evaluate(() => { const s = document.querySelector('#day-slider') as HTMLInputElement; s.value = '0'; s.dispatchEvent(new Event('input')); });
    await go(p, 'colony');
    await p.waitForFunction(() => /^Events to the end of /.test(document.querySelector('#feed-title')?.textContent ?? ''), null, { timeout: 10000 });
    const scoreThen = await p.textContent('#score-state') ?? '';
    check(/^at the end of /.test(scoreThen) && await p.isVisible('#feed-past') && !(await p.isVisible('#feed')),
      `looking back shows the score and events as they stood on that day ("${scoreThen}")`);
    await backToNow(p);
    check(await p.evaluate(() => (document.querySelector('#seed') as HTMLInputElement).readOnly) && !(await p.isEnabled('#dice')), 'the star system is locked while the game plays');
    await p.click('#start');
    // Saving a card while the game plays updates its company; a card added to the deck can be launched
    await go(p, 'deck');
    await p.click('#deck li:nth-child(3) button[aria-label^="Edit"]');
    await p.waitForSelector('#page-workshop:not([hidden])');
    await setCode(p, (await code(p)) + '\n// changed in play\n');
    await p.click('#save-edit');
    await statusIs(p, /^Updated/, 30000);
    // Replace: another card takes the first card's place, and in the game its company takes over the old one's drones under the new name
    const firstCode = await p.evaluate(() => (JSON.parse(localStorage.getItem('frontiers:deck')!) as { code: string }[])[0].code);
    const firstName = firstCode.match(/@name (.*)/)![1].trim();
    const replacement = join(dir, 'replacement.js');
    writeFileSync(replacement, firstCode.replace(/@name .*/, '@name Second Sight'));
    await p.click('#deck li:nth-child(1) button[aria-label^="Replace"]');
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('#deck li:nth-child(1) .deck-replace button.primary')]);
    await chooser.setFiles(replacement);
    await statusIs(p, /^Updated Second Sight \(which took over/, 30000);
    const companiesNow = await p.$$eval('#drone-company option', os => os.map(o => o.textContent ?? ''));
    check(/Replaced .* with Second Sight/.test(await p.textContent('#deck-note') ?? '') && (await p.textContent('#deck li:nth-child(1)'))!.includes('Second Sight')
      && companiesNow.includes('Second Sight') && !companiesNow.includes(firstName),
      `Replace puts a new card in the deck, and its company takes over ${firstName}'s drones in the game under the new name`);
    await addSample(p, 'Gap Runners Trading');
    await p.click('#deck li:last-child button[aria-label^="Launch"]');
    await statusIs(p, /^Launched Gap Runners Trading/, 30000);
    check((await p.$$eval('#drone-company option', os => os.map(o => o.textContent ?? ''))).includes('Gap Runners Trading'), 'saving a card updates its company in play, and a card is launched while the game plays');
    await p.click('#stop');
    await statusIs(p, /You stopped the game/, 30000);
    // The scorecard is redrawn on the next frame
    const final = await p.waitForFunction(() => document.querySelector('#score-state')?.textContent === 'final', null, { timeout: 10000 }).then(() => true, () => false);
    check(final, 'Stop ends the game with a final score');
    check(!(await p.evaluate(() => (document.querySelector('#seed') as HTMLInputElement).readOnly)) && await p.isEnabled('#dice'), 'the star system unlocks when the game stops');

    // A new card, written in the workshop and saved into the deck: an endless loop stops its company, naming the drone (this needs shared memory)
    await go(p, 'deck');
    await p.click('#deck-plus');
    await p.click('#deck-new');
    await p.waitForSelector('#page-workshop:not([hidden])');
    await setCode(p, LOOP);
    await p.click('#save-edit');
    await p.waitForSelector('#page-deck:not([hidden])');
    check(await p.locator('#deck li:has-text("Loop")').count() === 1, 'a new card is saved into the deck');
    // The star system: the dice names a new one; an empty box plays a new random one, kept in the box and the page's address
    await go(p, 'colony');
    await p.fill('#seed', 'x');
    await p.click('#dice');
    const rolled = await p.inputValue('#seed');
    await p.fill('#seed', '');
    await p.click('#start');
    await p.waitForFunction(() => (document.querySelector('#seed') as HTMLInputElement).value !== '');
    const system = await p.inputValue('#seed');
    check(/^\w+ \w+ \w+$/.test(rolled) && /^\w+ \w+ \w+$/.test(system) && new URL(p.url()).searchParams.get('system') === system,
      `the dice names a star system ("${rolled}"), and an empty box plays a new one, shared in the address ("${system}")`);
    await statusIs(p, /was stopped/);
    const status = (await p.textContent('#status')) ?? '';
    check(/drone \d+ took longer/.test(status), `an endless loop is stopped and named: "${status.slice(0, 90)}…"`);
    if (await p.isEnabled('#stop')) { await p.click('#stop'); await statusIs(p, /stopped/, 30000); }

    // A syntax error stops a run before it starts
    await go(p, 'deck');
    await p.click('#deck li:has-text("Loop") button[aria-label^="Edit"]');
    await p.waitForSelector('#page-workshop:not([hidden])');
    await setCode(p, '// @name Loop\nasync function company(me) {');
    await p.click('#save-edit');
    await p.waitForSelector('#page-deck:not([hidden])');
    await p.click('#start');
    check(/Fix the deck first: Loop/.test((await p.textContent('#status')) ?? ''), 'a syntax error is caught before a run');
    // Replace with a sample card
    await p.click('#deck li:has-text("Loop") button[aria-label^="Replace"]');
    await p.selectOption('#deck li:has-text("Loop") .deck-replace select', { label: 'Pioneer Mining' });
    check(await p.locator('#deck li:has-text("Loop")').count() === 0 && await p.locator('#deck li:has-text("Pioneer Mining")').count() === 1
      && /Replaced Loop with Pioneer Mining/.test(await p.textContent('#deck-note') ?? ''), 'Replace can put a sample card in a card\'s place');
    check(await p.locator('#scenario, #storms').count() === 0, 'the menu has no scenario or storms options');

    // Watch a game, from the home page: plays the colony's cards (here a sample deck) and opens the Star System page
    if (await p.isEnabled('#stop')) { await p.click('#stop'); await statusIs(p, /stopped/, 30000); }
    await go(p, 'deck');
    await p.selectOption('#sample-deck', 'Specialists');
    // The library (#127): shelves of companies by function, those in the colony marked, a search, and Add
    await go(p, 'library');
    const lib = await p.evaluate(() => ({ cards: document.querySelectorAll('.lib-card').length, shelves: document.querySelectorAll('.lib-shelf:not(.lib-mine)').length,
      marked: document.querySelectorAll('.lib-card.in-colony').length, lessons: [...document.querySelectorAll('.lib-card')].some(li => /^Lesson/.test((li as HTMLElement).dataset.name ?? '')) }));
    check(lib.cards >= 12 && lib.shelves === 6 && lib.marked === 6 && !lib.lessons && await p.isVisible('.site-nav a[data-page="library"]'),
      `the Deck page shelves the sample companies by function, without the lessons' cards, and marks the colony's (${lib.cards} cards, ${lib.marked} in the colony)`);
    const helpsLines = await p.locator('.lib-card .lib-helps').allTextContents();
    check(helpsLines.length === lib.cards && helpsLines.every(t => /^Helps when /.test(t)) && await p.isHidden('#lib-helping'),
      `every library company says what it helps with ("${helpsLines[0]?.slice(0, 60)}…")`);
    await p.fill('#lib-search', 'freight');
    const found = await p.locator('.lib-card').evaluateAll(l => l.filter(x => (x as HTMLElement).offsetParent !== null).length);
    await p.fill('#lib-search', '');
    check(found >= 1 && found < lib.cards, `the library's search narrows the shelves (${found} for "freight")`);
    await p.click('.lib-card[data-name="Pioneer Surveys"] .lib-add');
    check(await p.locator('.lib-card[data-name="Pioneer Surveys"].in-colony').count() === 1 && await p.locator('#deck li').count() === 7,
      'Add to colony puts a library card in the colony');
    // Tweak (#127, step 3): a library company's Settings, changed and saved on the Colony page
    await p.click('.lib-card[data-name="Cheap Smelt Refining"] .lib-add');
    await go(p, 'deck');
    const smelt = p.locator('#deck li', { hasText: 'Cheap Smelt Refining' });
    const noTweak = await p.locator('#deck li', { hasText: 'Crucible Refining' }).locator('button', { hasText: 'Tweak' }).count();
    await smelt.locator('button', { hasText: 'Tweak' }).click();
    const rows = await smelt.locator('.tweak-row').count();
    await smelt.locator('input[name="STALE"]').fill('360');
    await smelt.locator('.deck-tweak button[type="submit"]').click();
    const tweaked = await p.evaluate(() => JSON.parse(localStorage.getItem('frontiers:deck') ?? '[]').map((c: { code: string }) => c.code).find((c: string) => /@name Cheap Smelt Refining/.test(c)) ?? '');
    check(noTweak === 0 && rows === 3 && /const SETTINGS = \{ MARGIN_SELL: 0\.04, MARGIN_BUY: 0\.03, STALE: 360 \};/.test(tweaked) && /STALE 720 → 360/.test(await p.textContent('#deck-note') ?? ''),
      `Tweak shows a card's settings (${rows}) and saves a changed one into its code`);
    await smelt.locator('button', { hasText: 'Remove' }).click();
    await go(p, 'library');
    // In or out of the colony, Remove from colony, and the header's company count
    await p.click('#lib-where .chip[data-where="in"]');
    const inCount = await p.locator('.lib-card:not([hidden])').evaluateAll(l => l.filter(x => (x as HTMLElement).offsetParent !== null).length);
    await p.click('#lib-where .chip[data-where="out"]');
    const outCount = await p.locator('.lib-card:not([hidden])').evaluateAll(l => l.filter(x => (x as HTMLElement).offsetParent !== null).length);
    await p.click('#lib-where .chip[data-where=""]');
    check(inCount === 7 && inCount + outCount === lib.cards, `the deck filters (visibly) to cards in the colony (${inCount}) or not in it (${outCount})`);
    const header7 = await p.textContent('#nav-companies');
    await p.click('.lib-card[data-name="Pioneer Surveys"] .lib-remove');
    const removed = await p.locator('.lib-card[data-name="Pioneer Surveys"].in-colony').count() === 0 && await p.locator('#deck li').count() === 6;
    await p.waitForTimeout(100);
    const header6 = await p.textContent('#nav-companies');
    check(removed && header7 === '7 companies' && header6 === '6 companies', `Remove from colony takes a card out, and the header counts the colony's companies ("${header7}", then "${header6}")`);
    await p.click('.lib-card[data-name="Pioneer Surveys"] .lib-add');
    await go(p, 'home');
    await p.click('#page-home .watch-game');
    await p.waitForFunction(() => /Day [2-9]/.test(document.querySelector('#tiles')?.textContent ?? ''), null, { timeout: 30000 });
    check(await p.isVisible('#page-colony') && (await p.textContent('#start')) === 'Pause', 'Watch a game plays the colony\'s cards on the Star System page');
    // While a game plays, a library card joins it at once
    await go(p, 'library');
    await p.click('.lib-card[data-name="Pioneer Mining"] .lib-add');
    check(/joins the game now/.test(await p.textContent('#lib-note') ?? ''), 'a library card added during a game joins it at once');
    await go(p, 'colony');
    await p.click('#stop'); await statusIs(p, /stopped/, 30000);
    // My cards (#127, step 4): kept in this browser, through a reload, with a backup warning, a download and a delete
    if (await p.isEnabled('#stop')) { await p.click('#stop'); await statusIs(p, /stopped/, 30000); }
    await go(p, 'library');
    await p.waitForSelector('#mine-warning');
    const warnEmpty = (await p.textContent('#mine-warning')) ?? '';
    await p.selectOption('#mine-keep', { label: 'Deep Vein Mining' });
    await p.waitForSelector('#mine-row .lib-card[data-name="Deep Vein Mining"]');
    const unsavedTag = await p.locator('#mine-row .lib-unsaved').count();
    await p.reload();
    await go(p, 'library');
    await p.waitForSelector('#mine-row .lib-card[data-name="Deep Vein Mining"]', { timeout: 10000 });
    const warnOne = (await p.textContent('#mine-warning')) ?? '';
    check(/in this browser only/.test(warnEmpty) && unsavedTag === 1 && /1 card isn't backed up/.test(warnOne),
      `My cards keeps a colony card in this browser through a reload, and warns that it isn't backed up ("${warnOne.slice(-40)}")`);
    const [mineDownload] = await Promise.all([p.waitForEvent('download'), p.click('#mine-row .mine-download')]);
    await p.waitForFunction(() => /Every card here is backed up/.test(document.getElementById('mine-warning')?.textContent ?? ''));
    check(mineDownload.suggestedFilename() === 'deep-vein-mining.png' && await p.locator('#mine-row .lib-unsaved').count() === 0,
      `Download saves one of My cards as its picture (${mineDownload.suggestedFilename()}) and marks it backed up`);
    await p.click('#mine-row .mine-delete');
    await p.waitForSelector('#mine-empty:not([hidden])');
    check(await p.locator('#mine-row .lib-card').count() === 0, 'Delete takes a card off My cards');
    check(errors.length === 0, `no errors in the console${errors.length ? ': ' + errors.slice(0, 3).join(' | ') : ''}${ignored ? ` (ignored ${ignored} failed requests of the feedback script)` : ''}`);
  } finally {
    await browser.close();
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const live = process.argv.find(a => a.startsWith('--url='))?.slice(6);
if (live) await run('pages', 0, live);
else {
  await run('headers', 8091);
  await run('pages', 8092);
}
console.log(failed ? `\n${failed} checks failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
