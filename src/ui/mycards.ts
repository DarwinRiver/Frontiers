// My cards (#127, step 4): the player's own shelf in the library, kept in this browser
// (IndexedDB). It lasts while the browser keeps the site's data: clearing site data, a
// private window, or (in Safari) weeks without a visit can erase it, so the page asks
// players to keep a downloaded copy of each card too.

export interface MyCard {
  id: number;
  code: string;
  /** When it was put on the shelf (ms) */
  added: number;
  /** Whether it has been downloaded since it was last changed */
  backedUp: boolean;
}

const DB = 'frontiers', STORE = 'my-cards';

function open(): Promise<IDBDatabase> {
  return new Promise((done, fail) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true }); };
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error);
  });
}
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((done, fail) => {
    const req = work(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => done(req.result);
    req.onerror = () => fail(req.error);
  });
}

/** Every card on the shelf, oldest first */
export const listCards = (): Promise<MyCard[]> => run('readonly', s => s.getAll() as IDBRequest<MyCard[]>);
/** Puts a card on the shelf, or updates the one with the same id */
export const putCard = (card: Omit<MyCard, 'id'> & { id?: number }): Promise<IDBValidKey> => run('readwrite', s => s.put(card));
export const deleteCard = (id: number): Promise<undefined> => run('readwrite', s => s.delete(id));

/** Asks the browser to keep the site's storage unless the player clears it (it may say no) */
export async function keepStorage(): Promise<boolean> {
  try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; } catch { return false; }
}
