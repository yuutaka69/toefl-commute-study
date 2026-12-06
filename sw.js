"use strict";

const pack = "toefl-commute-v1:" + self.registration.scope;
const scope = new URL(self.registration.scope);
const shell = new URL("./", scope);

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

function header(name, value) {
  return {[name]: value, "Accept-Ranges": "bytes"};
}

async function audioRange(request, response) {
  const range = request.headers.get("Range");
  if (!range) return response;
  const bytes = await response.arrayBuffer();
  const size = bytes.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  if (!match || (!match[1] && !match[2])) {
    return new Response(null, {status: 416, headers: header("Content-Range", "bytes */" + size)});
  }
  const [, first, last] = match;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(size - 1, Number(last)) : size - 1;
  if (start > end) return new Response(null, {status: 416, headers: header("Content-Range", "bytes */" + size)});
  return new Response(bytes.slice(start, end + 1), {
    status: 206,
    headers: {
      ...header("Content-Range", "bytes " + start + "-" + end + "/" + size),
      "Content-Type": response.headers.get("Content-Type") || "audio/mpeg",
      "Content-Length": String(end - start + 1),
    },
  });
}

async function audioResponse(request) {
  const saved = await caches.match(request.url, {cacheName: pack});
  return saved ? audioRange(request, saved) : fetch(request);
}

async function applicationResponse(request, cachedKey) {
  const cached = await caches.match(cachedKey, {cacheName: pack});
  if (!cached) return fetch(request);
  if (!self.navigator.onLine) return cached;
  try {
    const online = await fetch(request, {signal: AbortSignal.timeout(1250)});
    return online.ok ? online : cached;
  } catch {
    return cached;
  }
}

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET" || !request.url.startsWith(scope.href)) return;
  const url = new URL(request.url);
  const path = url.pathname.slice(scope.pathname.length);
  if (path.startsWith("audio/") && path.endsWith(".mp3")) {
    event.respondWith(audioResponse(request));
  } else if (request.mode === "navigate" && (path === "" || path === "index.html")) {
    event.respondWith(applicationResponse(request, shell.href));
  } else if (["app.js", "exam.js", "style.css"].includes(path) || path.endsWith(".json")) {
    event.respondWith(applicationResponse(request, url.href));
  }
});
