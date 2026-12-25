// Request-level rules for Halcyon's own HTTP server (the vite dev/preview
// middleware in vite.config.ts). Pure functions, no node imports, so they run
// under `node --test` type-stripping — see tests/request-guard.test.ts.
//
// Lives under src/ rather than tools/ because the Docker build context is a
// whitelist (.dockerignore) that names each tools/ file individually; src/ is
// already in it. Nothing in the browser bundle imports this.

/** Every path answered by a middleware that does something, not just a file. */
export function isPrivilegedPath(url: string): boolean {
  return /^\/(?:__feedback|__play|__remote\/|dev-proxy)/.test(url);
}

type HeaderBag = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string {
  return String((Array.isArray(v) ? v[0] : v) ?? '').trim();
}

/** "host[:port]" -> its two halves, lower-cased. Handles "[::1]:1420". */
function splitHost(host: string): { name: string; port: string } {
  const m = /^(\[[^\]]*\]|[^:]*)(?::(\d+))?$/.exec(host.trim().toLowerCase());
  return m ? { name: m[1], port: m[2] ?? '' } : { name: '', port: '' };
}

/**
 * Did ANOTHER site's page send this request?
 *
 * The host guard stops DNS rebinding, but it says nothing about a page on
 * evil.example simply posting to http://192.168.1.5:1420 — the Host header is a
 * raw IP, which is always allowed. A text/plain POST needs no CORS preflight,
 * and every endpoint here parses its body as JSON whatever the declared type,
 * so such a page could replace the donated Jellyfin login, spawn headless
 * browsers or start a film. It could not READ the replies, but it doesn't need to.
 *
 * Order matters:
 *  1. Sec-Fetch-Site is computed by the browser, cannot be set by a page, and
 *     survives a reverse proxy that rewrites Host. Browsers send it only to
 *     https/localhost origins, so a plain-http LAN address never carries it.
 *  2. Otherwise compare Origin with the Host the request came in on.
 *  3. No Origin at all: not a cross-origin browser write (curl, a health
 *     check, a same-origin GET). Browsers always attach Origin to POST.
 */
export function isCrossSiteRequest(
  headers: HeaderBag,
  isTrustedHostname: (hostname: string) => boolean = () => false,
): boolean {
  const site = one(headers['sec-fetch-site']).toLowerCase();
  if (site) return site !== 'same-origin' && site !== 'none';

  const origin = one(headers.origin);
  if (!origin) return false;
  let from: URL;
  try {
    from = new URL(origin);
  } catch {
    return true; // "null": a sandboxed frame or a file:// page
  }
  const claimed = [one(headers.host), one(headers['x-forwarded-host']).split(',')[0]];
  for (const candidate of claimed) {
    const { name, port } = splitHost(candidate);
    if (!name || name !== from.hostname.toLowerCase()) continue;
    // A proxy that forwards nginx's $host drops the public port, so a portless
    // Host is matched on the name alone.
    if (!port || port === (from.port || (from.protocol === 'https:' ? '443' : '80'))) return false;
  }
  // Behind a proxy that rewrites Host to its upstream address the two never
  // match; a name the operator listed in HALCYON_ALLOWED_HOSTS is good enough.
  return !isTrustedHostname(from.hostname.toLowerCase());
}

// ─── /dev-proxy ──────────────────────────────────────────────────────────────

export type ProxyTarget = { ok: true; url: URL } | { ok: false; status: number; reason: string };

/**
 * Hosts nobody runs a Romm or Jellyseerr on, but which hand out cloud
 * credentials to any process that can make an HTTP request from this machine.
 * Checked on the PARSED url: WHATWG parsing has already folded "2852039166" and
 * "0xa9.254.169.254" into dotted-quad form.
 */
function isMetadataHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  return /^169\.254\./.test(h)
    || /^::ffff:a9fe:/.test(h)        // the same range, IPv4-mapped
    || h === 'fd00:ec2::254'
    || h === 'metadata.google.internal';
}

/**
 * Validate an X-Proxy-Target. `allowedHosts` is HALCYON_PROXY_ALLOWED_HOSTS:
 * empty means "any host", which is the behaviour every existing install relies
 * on (the client, not the server, knows where Romm and Jellyseerr live).
 */
export function checkProxyTarget(raw: string, allowedHosts: readonly string[] = []): ProxyTarget {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, status: 400, reason: 'bad or missing X-Proxy-Target' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, status: 400, reason: 'bad or missing X-Proxy-Target' };
  }
  if (isMetadataHost(url.hostname)) {
    return { ok: false, status: 403, reason: 'X-Proxy-Target host is not allowed' };
  }
  if (allowedHosts.length) {
    const hostname = url.hostname.toLowerCase();
    // URL drops a default port; an entry may still spell it out.
    const port = url.port || (url.protocol === 'https:' ? '443' : '80');
    const hit = allowedHosts.some((entry) => {
      const a = entry.toLowerCase();
      if (a[0] === '.') return hostname === a.slice(1) || hostname.endsWith(a);
      return a === hostname || a === `${hostname}:${port}`;
    });
    if (!hit) return { ok: false, status: 403, reason: 'X-Proxy-Target host is not in HALCYON_PROXY_ALLOWED_HOSTS' };
  }
  return { ok: true, url };
}

/**
 * May the caller's credentials follow a redirect? fetch() drops Authorization
 * on a cross-origin hop but knows nothing about X-Api-Key, so an open redirect
 * on the integration would hand the key to whoever it points at. An http ->
 * https upgrade on the same hostname is the one legitimate case.
 */
export function mayForwardCredentials(from: URL, to: URL): boolean {
  if (from.origin === to.origin) return true;
  return from.hostname === to.hostname && from.protocol === 'http:' && to.protocol === 'https:';
}

// ─── Response headers ────────────────────────────────────────────────────────

/**
 * Bodies of the inline classic scripts in an HTML page, as the browser hashes
 * them for CSP (the parser has turned CRLF into LF by then).
 */
export function inlineScripts(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (!/\bsrc\s*=/i.test(m[1]) && m[2]) out.push(m[2].replace(/\r\n?/g, '\n'));
  }
  return out;
}

export interface SecurityHeaderOptions {
  /** HALCYON_FRAME_ANCESTORS. Unset = anyone may embed the page. */
  frameAncestors?: string;
  /**
   * 'sha256-…' sources for the page's own inline scripts. Passing the list, even
   * empty, turns script-src on; the dev server leaves it off because vite
   * injects inline module scripts of its own.
   */
  scriptHashes?: readonly string[];
}

/**
 * Sent on every response.
 *
 * script-src is worth having because some DOM views still build markup out of
 * server-supplied titles, and the media-server token sits in localStorage: with
 * it, an `<img onerror=…>` or `<script>` smuggled into an overview does not run.
 * blob: is for the workers three's KTX2 loader and hls.js assemble at run time.
 * 'unsafe-eval' cannot be narrowed to 'wasm-unsafe-eval': blob workers inherit
 * this policy, and the basis transcoder's embind glue builds its bindings with
 * `new Function`, so without it every compressed texture fails to load.
 *
 * connect/img/media/style/font are deliberately NOT restricted (no
 * default-src). The browser talks straight to whatever media server the user
 * typed in, on any scheme, host and port, so an allow-list could only be `*`.
 *
 * Framing is not restricted by default either: dashboards (Organizr, Homarr,
 * Home Assistant) embed this page.
 *
 * Referrer-Policy must not be `no-referrer`: that makes browsers send
 * `Origin: null` on the no-cors beacon remote.html fires at /__remote/send,
 * which isCrossSiteRequest would then refuse.
 */
export function securityHeaders(opts: SecurityHeaderOptions = {}): Record<string, string> {
  const csp = ["object-src 'none'", "base-uri 'self'"];
  if (opts.scriptHashes) {
    csp.push(["script-src 'self' blob: 'unsafe-eval'", ...opts.scriptHashes.map((h) => `'${h}'`)].join(' '));
  }
  const ancestors = (opts.frameAncestors ?? '').replace(/[;,\r\n]/g, ' ').trim();
  if (ancestors) csp.push(`frame-ancestors ${ancestors}`);
  return {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    // xr-spatial-tracking must stay (self): without it navigator.xr refuses
    // immersive sessions and the Quest loses its ENTER VR button.
    'Permissions-Policy':
      'xr-spatial-tracking=(self), camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=()',
    'Content-Security-Policy': csp.join('; '),
  };
}

/**
 * Cache-Control for a file served out of dist/ (preview only), or null to keep
 * what vite chose, which is `no-cache` — a round trip per file on every visit.
 *
 * `contentType` guards the SPA fallback: a hashed chunk that a rebuild removed
 * answers 200 with index.html, and that must never be stored for a year under a
 * script's URL.
 */
export function staticCacheControl(url: string, status: number, contentType: string): string | null {
  if (status !== 200 && status !== 206 && status !== 304) return null;
  if (/^text\/html/i.test(contentType)) return null;
  const path = url.split(/[?#]/, 1)[0];
  if (/\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/.test(path)) {
    // A 304 names no type, so it may be revalidating that same fallback page.
    if (status === 304 && !contentType) return null;
    return 'public, max-age=31536000, immutable';
  }
  // Drop-in art is edited in place and reloaded to look at it.
  if (/\/user-assets\//.test(path)) return null;
  // Art and sound copied from public/: unhashed, changes only with a release.
  // Code and data (js, wasm, json) must match the bundle, so they revalidate.
  if (/\.(?:ktx2|glb|png|jpe?g|webp|svg|mp3|hdr|woff2?)$/i.test(path)) {
    return 'public, max-age=3600, stale-while-revalidate=86400';
  }
  return null;
}
