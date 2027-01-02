// One encrypted workspace per account. No cookies or signed URLs are stored.
export type Block = {
  id: string;
  activityId: string;
  name: string;
  block: string;
  area: string;
  role: "Petugas" | "Pengawas";
  policy: string;
  status: string;
  start: string;
  end: string;
  listing: boolean;
  saved: number;
  samples: any[];
};
export type Job = {
  id: string;
  up: string;
  activityId: string;
  name: string;
  block: string;
  nus: string;
  expected: string;
  input: any;
  created: number;
  error?: string;
  hasPhoto: boolean;
};
export type Vault = { owner: string; key: CryptoKey };
type Row = {
  id: string;
  owner: string;
  kind: string;
  iv: Uint8Array;
  data: ArrayBuffer;
  salt?: Uint8Array;
};
const enc = new TextEncoder();
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
let opening: Promise<IDBDatabase> | undefined;
async function database() {
  if (!opening)
    opening = new Promise<IDBDatabase>((ok, bad) => {
      const q = indexedDB.open("simanis-lapangan", 1);
      q.onupgradeneeded = () =>
        q.result
          .createObjectStore("vault", { keyPath: "id" })
          .createIndex("items", ["owner", "kind"]);
      q.onsuccess = () => {
        q.result.onversionchange = () => {
          opening = undefined;
          q.result.close();
        };
        ok(q.result);
      };
      q.onerror = () => bad(q.error);
    }).catch((e) => {
      opening = undefined;
      throw e;
    });
  return opening;
}
async function run<T>(
  mode: IDBTransactionMode,
  work: (s: IDBObjectStore, finish: (v: T) => void) => void,
) {
  const db = await database();
  return new Promise<T>((ok, bad) => {
    const tr = db.transaction("vault", mode);
    let result: T;
    tr.oncomplete = () => ok(result);
    tr.onabort = () => bad(tr.error ?? new Error("Penyimpanan gagal."));
    try {
      work(tr.objectStore("vault"), (v) => {
        result = v;
      });
    } catch (e) {
      tr.abort();
      bad(e);
    }
  });
}
function read(id: string) {
  return run<Row | undefined>("readonly", (s, end) => {
    const r = s.get(id);
    r.onsuccess = () => end(r.result);
  });
}
function rows(owner: string, kind: string) {
  return run<Row[]>("readonly", (s, end) => {
    const r = s.index("items").getAll([owner, kind]);
    r.onsuccess = () => end(r.result);
  });
}
async function seal(v: Vault, kind: string, k: string, value: any) {
  const id = v.owner + ":" + kind + (k ? ":" + k : ""),
    iv = random(12);
  const raw =
    value instanceof Blob
      ? await value.arrayBuffer()
      : enc.encode(JSON.stringify(value));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: enc.encode(id) },
    v.key,
    raw,
  );
  return { owner: v.owner, id, kind, data, iv };
}
async function open(v: Vault, r: Row, blob = false) {
  const bytes = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: new Uint8Array(r.iv),
      additionalData: enc.encode(r.id),
    },
    v.key,
    r.data,
  );
  return blob
    ? new File([bytes], "foto.jpg", { type: "image/jpeg" })
    : JSON.parse(new TextDecoder().decode(bytes));
}
async function readLegacy(
  owner: string,
  pin: string,
  existing: Row,
): Promise<Vault> {
  if (!/^\d{6,12}$/.test(pin)) throw Error("Gunakan PIN 6–12 angka.");
  const salt = existing?.salt ? new Uint8Array(existing.salt) : random(16);
  const base = await crypto.subtle.importKey(
    "raw",
    enc.encode(pin),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const v = { owner, key };
  try {
    await open(v, existing);
  } catch {
    throw Error("PIN lama tidak cocok atau salinan rusak.");
  }
  return v;
}
export class LegacyCopy extends Error {}
export async function deviceVault(
  owner: string,
  oldPin?: string,
): Promise<Vault> {
  if (!owner || !crypto.subtle) throw Error("Gunakan HTTPS atau localhost.");
  const id = owner + ":device";
  const prior = (await read(id)) as (Row & { key: CryptoKey }) | undefined;
  if (prior) return { owner, key: prior.key };
  const old = await read(owner + ":pin");
  if (old && !oldPin)
    throw new LegacyCopy("Buka Ruang lapangan untuk memindahkan salinan lama.");
  const key = old
    ? (await readLegacy(owner, oldPin!, old)).key
    : await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
        "encrypt",
        "decrypt",
      ]);
  return run<Vault>("readwrite", (s, end) => {
    const req = s.get(id);
    req.onsuccess = () => {
      if (req.result) return end({ owner, key: req.result.key });
      s.add({ id, owner, kind: "device", key });
      if (old) s.delete(owner + ":pin");
      end({ owner, key });
    };
  });
}
export async function blocks(v: Vault): Promise<Block[]> {
  return Promise.all((await rows(v.owner, "block")).map((r) => open(v, r)));
}
export async function storeBlock(v: Vault, block: Block) {
  const row = await seal(v, "block", block.role + ":" + block.id, block);
  await run("readwrite", (s) => {
    const prefix = v.owner + ":job:" + block.id + ":";
    const pending = s.count(IDBKeyRange.bound(prefix, prefix + "\uffff"));
    const profile = s.get(v.owner + ":device");
    profile.onsuccess = () => {
      if (profile.result && !pending.result) s.put(row);
    };
  });
}
export function pendingCount(owner: string) {
  return run<number>("readonly", (s, end) => {
    const count = s.index("items").count([owner, "job"]);
    count.onsuccess = () => end(count.result);
  });
}
export async function jobs(v: Vault): Promise<Job[]> {
  const items: Job[] = await Promise.all(
    (await rows(v.owner, "job")).map((r) => open(v, r)),
  );
  return items.sort((a, b) => a.created - b.created);
}
export async function enqueue(v: Vault, job: Job, file?: File) {
  const row = await seal(v, "job", job.id, job),
    photo = file ? await seal(v, "photo", job.id, file) : null;
  await run("readwrite", (s) => {
    const profile = s.get(v.owner + ":device");
    profile.onsuccess = () => {
      if (!profile.result) s.transaction.abort();
    };
    s.add(row);
    if (photo) s.add(photo);
  });
}
export async function picture(v: Vault, job: Job): Promise<File | undefined> {
  if (!job.hasPhoto) return;
  const row = await read(v.owner + ":photo:" + job.id);
  if (!row) throw Error("Foto dalam antrean tidak ditemukan.");
  return open(v, row, true);
}
export async function settle(
  v: Vault,
  job: Job,
  reason: string | null,
  sample?: any,
) {
  const id = v.owner + ":job:" + job.id;
  const old = await read(id);
  if (!old || (await open(v, old)).created !== job.created) return;
  const next =
    reason === null
      ? null
      : await seal(v, "job", job.id, { ...job, error: reason });
  const bid = v.owner + ":block:Petugas:" + job.up;
  const before = sample ? await read(bid) : undefined;
  let saved: Row | undefined;
  if (before) {
    const block: Block = await open(v, before);
    block.samples = block.samples
      .filter((x) => x.id !== sample.id)
      .concat(sample)
      .sort((a, b) => Number(a.nus) - Number(b.nus));
    saved = await seal(v, "block", "Petugas:" + job.up, block);
  }
  const same = (a: Row, b: Row) => a && a.iv.toString() === b.iv.toString();
  await run("readwrite", (s) => {
    const q = s.get(id);
    q.onsuccess = () => {
      if (!same(q.result, old)) return;
      if (next) s.put(next);
      else {
        if (saved && before) {
          const check = s.get(bid);
          check.onsuccess = () => {
            if (!same(check.result, before)) s.transaction.abort();
            else s.put(saved);
          };
        }
        s.delete(id);
        s.delete(v.owner + ":photo:" + job.id);
      }
    };
  });
}
export async function forget(v: Vault) {
  await run("readwrite", (s) => {
    const range = IDBKeyRange.bound(v.owner + ":", v.owner + ":\uffff");
    const pending = s.index("items").count([v.owner, "job"]);
    pending.onsuccess = () => {
      if (pending.result) s.transaction.abort();
      else s.delete(range);
    };
  });
}
