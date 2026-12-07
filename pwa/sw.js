'use strict';

const isDiaryPage = url => url.origin === self.location.origin &&
  (url.pathname === '/' || url.pathname === '/index.html');

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate' || !isDiaryPage(new URL(event.request.url))) return;
  // Preserve Netlify's visitor checks, including login redirects and denials.
  // Do not put the protected diary in a service-worker cache.
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><html lang="ko"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>하루결 · 연결 확인</title><main><h1>하루결에 연결할 수 없어요</h1>' +
    '<p>인터넷에 연결한 후 다시 열어 주세요.</p><a href="/">다시 열기</a></main></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
