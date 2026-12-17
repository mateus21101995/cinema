/**
 * Cofre local do painel /staff (RN-58): IndexedDB com tudo cifrado em AES-GCM. A chave é gerada no
 * dispositivo como não exportável, por isso fica guardada no IndexedDB mas o JavaScript não a lê.
 */
const DB_NAME = "zap-staff";
const KEYS = "keys";
const DATA = "data";

let dbPromise: Promise<IDBDatabase> | null = null;
let keyPromise: Promise<CryptoKey> | null = null;

const req = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

function db() {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(KEYS);
      open.result.createObjectStore(DATA);
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  return dbPromise;
}

async function store(name: string, mode: IDBTransactionMode) {
  return (await db()).transaction(name, mode).objectStore(name);
}

function key() {
  keyPromise ??= (async () => {
    const existing = await req<CryptoKey | undefined>((await store(KEYS, "readonly")).get("main"));
    if (existing) return existing;
    const created = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    await req((await store(KEYS, "readwrite")).put(created, "main"));
    return created;
  })();
  return keyPromise;
}

interface Sealed {
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

export async function save(name: string, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key(), new TextEncoder().encode(JSON.stringify(value)));
  await req((await store(DATA, "readwrite")).put({ iv, data } satisfies Sealed, name));
}

export async function load<T>(name: string): Promise<T | null> {
  const sealed = await req<Sealed | undefined>((await store(DATA, "readonly")).get(name));
  if (!sealed) return null;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: sealed.iv }, await key(), sealed.data);
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch {
    return null; // chave nova (ex.: dados do navegador limpos em parte)
  }
}

export async function remove(name: string) {
  await req((await store(DATA, "readwrite")).delete(name));
}

/** Executa as alterações uma de cada vez (ler, mudar, gravar) para não perder leituras. */
let chain: Promise<unknown> = Promise.resolve();
export function update<T>(name: string, change: (current: T | null) => T): Promise<T> {
  const next = chain.then(async () => {
    const value = change(await load<T>(name));
    await save(name, value);
    return value;
  });
  chain = next.catch(() => undefined);
  return next;
}

/** SHA-256 em hexadecimal, igual ao da API (cap. 11.3). */
export async function sha256(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
