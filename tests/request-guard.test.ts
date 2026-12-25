// The rules guarding Halcyon's own server endpoints (vite.config.ts).
//
//   node --experimental-strip-types --test tests/request-guard.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkProxyTarget,
  inlineScripts,
  isCrossSiteRequest,
  isPrivilegedPath,
  mayForwardCredentials,
  securityHeaders,
  staticCacheControl,
} from '../src/server/request-guard.ts';

const LAN = '192.168.1.5:1420';

test('a page on another site cannot drive a LAN address', () => {
  // No Sec-Fetch-Site: browsers omit it for plain-http, non-localhost targets.
  assert.equal(isCrossSiteRequest({ host: LAN, origin: 'https://evil.example' }), true);
  assert.equal(isCrossSiteRequest({ host: LAN, origin: 'null' }), true);
  // Another service on the same box is still another origin.
  assert.equal(isCrossSiteRequest({ host: LAN, origin: 'http://192.168.1.5:8096' }), true);
  assert.equal(isCrossSiteRequest({ host: 'localhost:1420', origin: 'http://localhost:1420', 'sec-fetch-site': 'cross-site' }), true);
  assert.equal(isCrossSiteRequest({ host: 'h.lan', 'sec-fetch-site': 'same-site' }), true);
});

test("the store's own requests pass", () => {
  assert.equal(isCrossSiteRequest({ host: LAN, origin: `http://${LAN}` }), false);
  assert.equal(isCrossSiteRequest({ host: '[::1]:1420', origin: 'http://[::1]:1420' }), false);
  assert.equal(isCrossSiteRequest({ host: 'NAS.local:1420', origin: 'http://nas.local:1420' }), false);
  assert.equal(isCrossSiteRequest({ host: LAN }), false, 'curl / same-origin GET');
  assert.equal(isCrossSiteRequest({ host: 'nas', origin: 'http://nas' }), false, 'default port');
});

test('reverse proxies keep working', () => {
  // https front, Host rewritten to the upstream address (nginx default).
  assert.equal(isCrossSiteRequest({ host: '127.0.0.1:1420', origin: 'https://store.example.com', 'sec-fetch-site': 'same-origin' }), false);
  // Host kept but its port dropped ($host).
  assert.equal(isCrossSiteRequest({ host: 'nas', origin: 'http://nas:8080' }), false);
  assert.equal(isCrossSiteRequest({ host: '10.0.0.2:1420', 'x-forwarded-host': 'store.lan', origin: 'http://store.lan' }), false);
  // http front, Host rewritten, nothing forwarded: the operator's own list decides.
  const h = { host: '10.0.0.2:1420', origin: 'http://store.lan' };
  assert.equal(isCrossSiteRequest(h), true);
  assert.equal(isCrossSiteRequest(h, (n) => n === 'store.lan'), false);
});

test('only the endpoints that act are guarded, never static files', () => {
  for (const p of ['/__feedback', '/__play?id=1', '/__remote/seed', '/dev-proxy', '/dev-proxy?art=x']) {
    assert.equal(isPrivilegedPath(p), true, p);
  }
  for (const p of ['/', '/remote.html', '/assets/main-abcdefgh.js']) assert.equal(isPrivilegedPath(p), false, p);
});

test('proxy targets: LAN services pass, cloud metadata in any spelling does not', () => {
  assert.equal(checkProxyTarget('http://192.168.1.50:8080/api/roms?limit=5').ok, true);
  assert.equal(checkProxyTarget('http://localhost:5055/api/v1/auth/me').ok, true);
  for (const bad of ['', 'file:///etc/passwd', 'ftp://x/y', '/relative']) {
    const r = checkProxyTarget(bad);
    assert.equal(r.ok, false, bad);
  }
  for (const meta of [
    'http://169.254.169.254/latest/meta-data/',
    'http://2852039166/',
    'http://0xa9.0xfe.0xa9.0xfe/',
    'http://[::ffff:169.254.169.254]/',
    'http://metadata.google.internal/',
  ]) {
    const r = checkProxyTarget(meta);
    assert.ok(!r.ok && r.status === 403, meta);
  }
});

test('HALCYON_PROXY_ALLOWED_HOSTS narrows the proxy when set', () => {
  const allow = ['romm.lan', 'seerr.lan:5055', '.example.com'];
  assert.equal(checkProxyTarget('http://romm.lan:8080/x', allow).ok, true);
  assert.equal(checkProxyTarget('http://seerr.lan:5055/x', allow).ok, true);
  assert.equal(checkProxyTarget('http://seerr.lan:22/x', allow).ok, false);
  assert.equal(checkProxyTarget('https://a.example.com/x', allow).ok, true);
  assert.equal(checkProxyTarget('https://notexample.com/x', allow).ok, false);
});

test('API keys follow a redirect only within the same service', () => {
  const u = (s: string) => new URL(s);
  assert.equal(mayForwardCredentials(u('http://r.lan/a'), u('http://r.lan/b')), true);
  assert.equal(mayForwardCredentials(u('http://r.lan/a'), u('https://r.lan/a')), true);
  assert.equal(mayForwardCredentials(u('https://r.lan/a'), u('http://r.lan/a')), false);
  assert.equal(mayForwardCredentials(u('http://r.lan/a'), u('http://evil.example/a')), false);
});

test('security headers keep WebXR and embedding alive', () => {
  const h = securityHeaders();
  assert.match(h['Permissions-Policy'], /xr-spatial-tracking=\(self\)/);
  assert.notEqual(h['Referrer-Policy'], 'no-referrer');
  assert.ok(!h['Content-Security-Policy'].includes('frame-ancestors'));
  assert.match(securityHeaders({ frameAncestors: "'self' https://dash.lan" })['Content-Security-Policy'], /frame-ancestors 'self' https:\/\/dash\.lan$/);
  // The value comes from the environment: it must not smuggle in a directive.
  const smuggled = securityHeaders({ frameAncestors: "'self'; script-src x\r\nSet-Cookie: a" })['Content-Security-Policy'];
  assert.ok(!/[\r\n]/.test(smuggled) && !smuggled.includes('; script-src'));
});

test('script-src is opt-in and names only what the bundle needs', () => {
  assert.ok(!securityHeaders()['Content-Security-Policy'].includes('script-src'));
  const csp = securityHeaders({ scriptHashes: ['sha256-abc='] })['Content-Security-Policy'];
  assert.match(csp, /script-src 'self' blob: 'unsafe-eval' 'sha256-abc='/);
  assert.ok(!csp.includes("'unsafe-inline'"));
  // Arbitrary media servers: nothing may fall back to a default.
  assert.ok(!/default-src|connect-src|img-src|media-src/.test(csp));
});

test('inline script bodies are extracted the way the browser hashes them', () => {
  const html = '<script>\r\n a()\r\n</script><script type="module" src="/x.js"></script><script></script>';
  assert.deepEqual(inlineScripts(html), ['\n a()\n']);
});

test('only genuinely hashed files are cached forever', () => {
  const js = 'text/javascript';
  assert.match(staticCacheControl('/assets/main-0LDU5ep2.js', 200, js)!, /immutable/);
  // A 304 may be revalidating the fallback page stored under a removed chunk.
  assert.equal(staticCacheControl('/assets/main-0LDU5ep2.js', 304, ''), null);
  assert.equal(staticCacheControl('/basis/basis_transcoder.wasm', 200, 'application/wasm'), null);
  assert.match(staticCacheControl('/sub/assets/a-DJrRwVn1.js?v=1', 200, js)!, /immutable/);
  // SPA fallback: index.html answering for a chunk the last rebuild removed.
  assert.equal(staticCacheControl('/assets/main-0LDU5ep2.js', 200, 'text/html;charset=utf-8'), null);
  assert.equal(staticCacheControl('/assets/main-0LDU5ep2.js', 404, js), null);
  assert.equal(staticCacheControl('/', 200, 'text/html'), null);
  assert.match(staticCacheControl('/textures/surfaces/store-brick/color.ktx2', 200, 'image/ktx2')!, /max-age=3600/);
  assert.equal(staticCacheControl('/user-assets/brand/logo.svg', 200, 'image/svg+xml'), null);
});

test('a proxy allow-list entry may spell out the default port', () => {
  assert.equal(checkProxyTarget('http://romm.lan/api', ['romm.lan:80']).ok, true);
  assert.equal(checkProxyTarget('https://j.lan/api', ['j.lan:443']).ok, true);
  assert.equal(checkProxyTarget('https://j.lan/api', ['j.lan:80']).ok, false);
});
