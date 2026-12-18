/**
 * Drops the query string from the server-rendered pages before the CDN looks
 * them up, so every visitor shares one cached copy.
 *
 * Vercel caches per full URL. Instagram appends a different ?fbclid= to every
 * click and the link in bio carries utm_* tags, so without this each visit from
 * Instagram was a cache miss that went straight to the API on Render's free
 * tier, which sleeps when idle and takes ~50s to wake, longer than the
 * renderer's 9s timeout. Those visitors got "temporarily unavailable" while the
 * cached page sat one URL away.
 *
 * None of these pages read the query: which one to render comes from the path.
 * The rewrite happens inside Vercel, so the visitor's address bar keeps the
 * original URL, tracking tags included.
 */
export const config = {
  matcher: ['/frankydrama', '/frankydrama/', '/links', '/links/', '/r/:slug', '/r/:slug/'],
};

export default function middleware(request) {
  const url = new URL(request.url);
  if (!url.search) return;
  url.search = '';
  return new Response(null, { headers: { 'x-middleware-rewrite': url.toString() } });
}
