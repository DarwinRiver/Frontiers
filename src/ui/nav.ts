// The site's pages: one topic each, picked from the menus
// at the top. It stays one page underneath, so a run keeps going while you
// move between them; the address's #name says which page shows.

export const PAGES = ['home', 'workshop', 'deck', 'library', 'colony', 'economy', 'industry', 'market', 'drones', 'company', 'diagnostics', 'lessons', 'guide', 'about'] as const;
export type Page = typeof PAGES[number];
/** Pages about a run: the run bar shows on these (not on the workshop, which is left by saving or cancelling) */
const RUN_PAGES = new Set<Page>(['deck', 'library', 'colony', 'economy', 'industry', 'market', 'drones', 'company', 'diagnostics']);

let current: Page = 'home';
let onShow: (page: Page) => void = () => {};

export const currentPage = (): Page => current;

function pageOf(hash: string): Page {
  // #production is the Industry page's old address
  const name = (hash === '#production' ? 'industry' : hash.replace(/^#/, '')) as Page;
  return PAGES.includes(name) ? name : 'home';
}

function show(page: Page): void {
  current = page;
  for (const p of PAGES) document.getElementById(`page-${p}`)!.hidden = p !== page;
  document.getElementById('run-bar')!.hidden = !RUN_PAGES.has(page);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.site-nav a[data-page]')) {
    a.classList.toggle('current', a.dataset.page === page);
    if (a.dataset.page === page) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  // A menu holding the page is marked too
  for (const d of document.querySelectorAll('.site-nav .drop')) d.classList.toggle('current', !!d.querySelector('a.current'));
  closeMenus();
  const title = document.getElementById(`page-${page}`)!.dataset.title;
  document.title = page === 'home' ? 'Frontiers' : `${title} · Frontiers`;
  onShow(page);
}

/** Goes to a page; with an element, scrolls to it once the page shows */
export function go(page: Page, el?: Element, block: ScrollLogicalPosition = 'start'): void {
  if (page !== current) {
    history.pushState(null, '', `#${page}`);
    show(page);
    window.scrollTo(0, 0);
  }
  if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block }));
}

/** Shows another page in place of the one asked for, without a step in the history */
export function redirect(page: Page): void {
  history.replaceState(null, '', `#${page}`);
  show(page);
  window.scrollTo(0, 0);
}

/** Shows an element, going to the page it's on first */
export function reveal(el: Element, block: ScrollLogicalPosition = 'start'): void {
  const page = el.closest('.page')?.id.replace(/^page-/, '') as Page | undefined;
  go(page ?? current, el, block);
}

function closeMenus(except?: Element): void {
  for (const d of document.querySelectorAll('.site-nav .drop')) {
    if (d === except) continue;
    d.classList.remove('open');
    d.querySelector('button')!.setAttribute('aria-expanded', 'false');
  }
}

export function initNav(shown: (page: Page) => void): void {
  onShow = shown;
  for (const d of document.querySelectorAll('.site-nav .drop')) {
    const b = d.querySelector('button')!;
    b.addEventListener('click', ev => {
      ev.stopPropagation();
      const open = !d.classList.contains('open');
      closeMenus(d);
      d.classList.toggle('open', open);
      b.setAttribute('aria-expanded', String(open));
    });
  }
  document.addEventListener('click', () => closeMenus());
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeMenus(); });
  window.addEventListener('hashchange', () => { show(pageOf(location.hash)); window.scrollTo(0, 0); });
  show(pageOf(location.hash));
}

// The menu bar and game controls stay at the top: scrolling to a card leaves room for them
{
  const top = document.querySelector<HTMLElement>('.top');
  if (top) new ResizeObserver(() => { document.documentElement.style.scrollPaddingTop = `${top.offsetHeight + 8}px`; }).observe(top);
}
