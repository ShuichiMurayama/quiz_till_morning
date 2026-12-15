/* 朝までそれ正解 — Service Worker
   一度ページを開いたら、ページ本体・お題・ライブラリを端末に保存し、
   電波が弱い/ない場所でも起動できるようにします。
   - ページ本体とお題：まずネットから最新版を取りに行き、取れなければ保存分を使う
     （更新がすぐ反映され、古い版が残り続けない）
   - Firebase・QR・フォントのライブラリ：保存分を優先（版番号付きで中身が変わらないため）
   （リアルタイム通信そのものはキャッシュしません） */
const CACHE = "asamade-v6";
const FB = "10.12.2"; // index.html の FirebaseDB() と揃える
const NET_TIMEOUT = 3500; // 電波が弱いとき、これ以上待たずに保存分で起動する（ミリ秒）
const PRECACHE_LOCAL = ["./", "index.html", "questions.json"];
const PRECACHE_REMOTE = [
  `https://www.gstatic.com/firebasejs/${FB}/firebase-app-compat.js`,
  `https://www.gstatic.com/firebasejs/${FB}/firebase-auth-compat.js`,
  `https://www.gstatic.com/firebasejs/${FB}/firebase-database-compat.js`,
  "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js",
];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all([
      // cache: "reload" = ブラウザのHTTPキャッシュを通さず、必ずサーバーの最新版を保存する
      ...PRECACHE_LOCAL.map(u => fetch(new Request(u, { cache: "reload" })).then(r => r.ok && c.put(new URL(u, self.location).href.split("?")[0], r)).catch(() => {})),
      ...PRECACHE_REMOTE.map(u => fetch(new Request(u, { mode: "no-cors" })).then(r => c.put(u, r)).catch(() => {})),
    ]);
    self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const isLib = url =>
  url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com" ||
  (url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")) ||
  url.hostname === "cdn.jsdelivr.net";

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && !isLib(url)) return;

  if (same) {
    // network-first：?r=ABCD 付きでも同じページとして保存
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const key = url.origin + url.pathname;
      const net = fetch(url.href, { cache: "no-cache", credentials: "same-origin" }).then(r => {
        if (r && r.ok) c.put(key, r.clone());
        return r;
      });
      const cached = async () => (await c.match(key)) ||
        (req.mode === "navigate" ? (await c.match(new URL("index.html", self.location).href)) || (await c.match(new URL("./", self.location).href)) : undefined);
      try {
        const r = await Promise.race([net, new Promise((_, ng) => setTimeout(() => ng(new Error("slow")), NET_TIMEOUT))]);
        if (r && r.ok) return r;
        return (await cached()) || r;
      } catch {
        e.waitUntil(net.catch(() => {})); // 遅いだけなら裏で取り続けて次回に備える
        return (await cached()) || (await net.catch(() => new Response("offline", { status: 503 })));
      }
    })());
    return;
  }

  // ライブラリ：cache-first
  e.respondWith((async () => {
    const c = await caches.open(CACHE);
    const hit = await c.match(req);
    if (hit) return hit;
    try {
      const r = await fetch(req);
      if (r && (r.ok || r.type === "opaque")) c.put(req, r.clone());
      return r;
    } catch { return new Response("", { status: 503 }); }
  })());
});
