importScripts("/field-queue.js");
// Only the public offline shell and its immutable assets. Never cache API responses.
const PREFIX = "simanis-lapangan-";
const INDEX = "simanis-active";
const entry = "/lapangan";
self.addEventListener("install", (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
async function current() {
  const r = await caches.match("/__simanis_shell", { cacheName: INDEX });
  return r ? await r.text() : null;
}
self.addEventListener("message", (e) => {
  if (e.data?.type !== "prepare" || !e.ports[0]) return;
  e.waitUntil(
    (async () => {
      const name = PREFIX + crypto.randomUUID();
      try {
        const assets = e.data.assets;
        if (
          !Array.isArray(assets) ||
          !assets.length ||
          !assets.every(
            (x) =>
              typeof x === "string" &&
              new URL(x, self.location.origin).origin ===
                self.location.origin &&
              new URL(x, self.location.origin).pathname.startsWith(
                "/_next/static/",
              ),
          )
        )
          throw Error();
        const cache = await caches.open(name);
        const page = await fetch(entry, {
          cache: "reload",
          credentials: "omit",
        });
        if (
          !page.ok ||
          page.redirected ||
          !(await page.clone().text()).includes("simanis-field-shell")
        )
          throw Error();
        await cache.put(entry, page);
        const previous = await current();
        async function copy(asset) {
          const hit =
            previous && (await caches.match(asset, { cacheName: previous }));
          if (hit) await cache.put(asset, hit);
          else await cache.add(asset);
        }
        for (let i = 0; i < assets.length; i += 5)
          await Promise.all(assets.slice(i, i + 5).map(copy));
        await (
          await caches.open(INDEX)
        ).put("/__simanis_shell", new Response(name));
        e.ports[0].postMessage(true);
        if (previous?.startsWith(PREFIX) && previous !== name)
          await caches.delete(previous).catch(() => {});
      } catch {
        await caches.delete(name);
        e.ports[0].postMessage(false);
      }
    })(),
  );
});
self.addEventListener("fetch", (e) => {
  const r = e.request,
    u = new URL(r.url);
  if (r.method !== "GET" || u.origin !== location.origin) return;
  const nav =
    r.mode === "navigate" &&
    ["/", "/lapangan", "/user", "/dashboard", "/supervisor"].includes(
      u.pathname,
    );
  const asset = u.pathname.startsWith("/_next/static/");
  if (!nav && !asset) return;
  e.respondWith(
    (async () => {
      if (asset) {
        const name = await current();
        if (name) {
          const hit = await caches.match(r, { cacheName: name });
          if (hit) return hit;
        }
        return fetch(r);
      }
      try {
        const res = await fetch(r);
        if (res.status < 500) return res;
      } catch {}
      const name = await current();
      if (name) {
        if (u.pathname !== entry)
          return Response.redirect(new URL(entry, location.origin).href, 302);
        const cached = await caches.match(entry, { cacheName: name });
        if (cached) return cached;
      }
      return new Response("SIMANIS belum disiapkan untuk penggunaan offline.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    })(),
  );
});
