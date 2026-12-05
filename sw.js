/* 오프라인 보기용: 같은 주소의 파일은 네트워크 우선, 끊기면 저장해 둔 것 사용 */
const CACHE = "trip-v13";
const SHELL = ["./", "index.html", "style.css?v=13", "config.js?v=13", "app.js?v=13", "trip.json", "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // 지도·GitHub 등 외부는 건드리지 않음
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: url.pathname.endsWith("trip.json") }).then((r) => r || (req.mode === "navigate" ? caches.match("index.html") : undefined)))
  );
});
