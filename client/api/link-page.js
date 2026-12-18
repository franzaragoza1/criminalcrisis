/**
 * Server-rendered link pages: /frankydrama, /links, and any other row added to
 * link_pages. Which one to render arrives as ?slug=, set by the rewrite in
 * vercel.json.
 *
 * The rest of the site is a client-rendered SPA behind a single static
 * index.html, which is fine for pages nobody needs to find on Google. This one
 * These are the opposite: their job is to rank for a name and to produce a
 * correct share card when the link is pasted into Instagram, WhatsApp or X.
 * Those scrapers do not run JavaScript, so a React route would hand them an
 * empty document carrying the site's generic title. Hence a real HTML response.
 *
 * Content comes from the admin (GET /api/link-page/:slug) on every cache
 * revalidation, so editing a button never needs a deploy. Nothing on these
 * pages is hardcoded except the error fallback at the bottom.
 *
 * Caching is what makes that affordable. The API lives on Render's free tier,
 * so responses are cached at Vercel's edge with a short s-maxage and a long
 * stale-while-revalidate: visitors always get HTML instantly from the CDN, the
 * origin is hit at most once a minute in the background, and if the API is
 * briefly unreachable the last good copy keeps being served for up to a week.
 */

const API_BASE = (
  process.env.VITE_API_URL || process.env.API_URL || 'https://criminalcrisis.onrender.com'
).replace(/\/+$/, '');
// The apex domain 308-redirects to www, so www is the host that actually answers
// 200 and therefore the only correct canonical. Pointing canonical, og:url and
// the JSON-LD url at a redirecting host is a self-inflicted handicap on the one
// page whose entire purpose is ranking.
const SITE_URL = (process.env.SITE_URL || 'https://www.criminalcrisis.com').replace(/\/+$/, '');

/**
 * Which page to render arrives as ?slug=, set by the rewrite in vercel.json —
 * never by the visitor typing one. It still gets validated, because the value
 * ends up inside the canonical and og:url of the response.
 */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,58}[a-z0-9]$/;

/** Vercel's Hobby functions cap out around 10s, so fail before the platform does. */
const API_TIMEOUT_MS = 9000;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only http(s) and mailto reach an href. The API validates too; this is the last gate. */
function safeUrl(url) {
  return /^(https?:\/\/|mailto:)/i.test(String(url || '')) ? String(url) : null;
}

/** Our own host, apex and www treated as one site. */
const SITE_HOST = SITE_URL.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];

/** True for an http(s) URL that points somewhere other than this site. */
function isExternalProfile(url) {
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    return new URL(url).hostname.replace(/^www\./, '') !== SITE_HOST;
  } catch {
    return false;
  }
}

const STYLES = `
@font-face {
  font-family: 'ABCCamera';
  src: url('/fonts/ABCCameraPlain-Bold-Trial.otf') format('opentype');
  font-weight: 400 900;
  font-style: normal;
  font-display: swap;
}
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0;
  min-height: 100vh;
  background: #FAFAFA;
  color: #111111;
  font-family: 'ABCCamera', 'Helvetica Neue', Helvetica, Arial, sans-serif;
  letter-spacing: -0.04em;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}
a { color: inherit; text-decoration: none; }

.wrap {
  width: 100%;
  max-width: 30rem;
  margin: 0 auto;
  padding: 3.5rem 1.25rem 3rem;
}
@media (min-width: 40em) { .wrap { padding-top: 5rem; } }

.identity { text-align: center; margin-bottom: 2.5rem; }
.identity h1 {
  margin: 0;
  font-size: 2.75rem;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
  text-transform: uppercase;
}
@media (min-width: 40em) { .identity h1 { font-size: 3.5rem; } }
/* aspect-ratio rather than width/height attributes: the portrait is editable
   from the admin, so the slot has to reserve its space without knowing the
   dimensions of whatever gets uploaded next. cover crops a stray portrait-
   orientation upload instead of blowing the layout apart. */
.portrait {
  display: block;
  width: 100%;
  margin: 1.75rem 0 0;
  aspect-ratio: 1.91 / 1;
  object-fit: cover;
  background: #F0F0F0;
}

.tagline {
  margin: 1rem 0 0;
  font-size: 0.9375rem;
  line-height: 1.5;
  color: #555555;
}
.city {
  margin: 0.75rem 0 0;
  font-size: 0.625rem;
  font-weight: 600;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: #C0BABC;
}

.links { display: flex; flex-direction: column; gap: 0.625rem; }

/* min-height keeps every row a comfortable thumb target on a phone. */
.btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  min-height: 3.5rem;
  padding: 0.9rem 1.25rem;
  border: 1px solid #111111;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  text-align: center;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.btn:hover, .btn:focus-visible { background: #111111; color: #FAFAFA; }

/* The first link is whatever the admin put first — normally the new record. */
.btn--lead { background: #111111; color: #FAFAFA; }
.btn--lead:hover, .btn--lead:focus-visible { background: #C8302B; border-color: #C8302B; color: #FAFAFA; }

.btn__note {
  font-size: 0.5625rem;
  font-weight: 600;
  letter-spacing: 0.3em;
  opacity: 0.6;
}

/* Featured — Linktree's own finding is that a link with a picture on it gets
   roughly twice the clicks of a bare text button. Same border language as .btn
   so the two read as one family rather than two designs. */
.card {
  display: block;
  border: 1px solid #111111;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.card:hover, .card:focus-visible { background: #111111; color: #FAFAFA; }
.card__img {
  display: block;
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  background: #F0F0F0;
  border-bottom: 1px solid #111111;
}
.card__body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  padding: 0.9rem 1.25rem;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  text-align: center;
}

/* ── Publications ──
   Content, not navigation, so titles are set in sentence case: an interview
   headline in spaced capitals reads as shouting. The uppercase stays with the
   links below, which keeps the two groups visibly different things. */
.posts { display: flex; flex-direction: column; gap: 0.625rem; margin-bottom: 2rem; }
.post__meta {
  display: block;
  font-size: 0.5625rem;
  font-weight: 600;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  opacity: 0.6;
}
.post__title {
  display: block;
  font-size: 1.0625rem;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.01em;
  text-transform: none;
}
.card__body .post__title, .embed__title .post__title, .btn .post__title { margin-top: 0.3rem; }

/* Featured: the image fitted inside a blurred copy of itself. */
.card__media {
  position: relative;
  display: block;
  aspect-ratio: 16 / 9;
  padding: 6% 0;
  overflow: hidden;
  background: #111111;
  border-bottom: 1px solid #111111;
}
.card__bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scale(1.25);
  filter: blur(28px) saturate(1.15) brightness(0.75);
}
.card__fg {
  position: relative;
  display: block;
  height: 100%;
  width: auto;
  max-width: 100%;
  margin: 0 auto;
  object-fit: contain;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
}

/* Normal: a compact row with a square thumbnail. */
.post {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  padding: 0.6rem;
  border: 1px solid #111111;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.post:hover, .post:focus-visible { background: #111111; color: #FAFAFA; }
.post__thumb {
  display: block;
  flex-shrink: 0;
  width: 4.5rem;
  height: 4.5rem;
  object-fit: cover;
  background: #E8E8E8;
}
.post__body { display: flex; flex-direction: column; gap: 0.3rem; min-width: 0; text-align: left; }
.post .post__title { font-size: 0.9375rem; margin: 0; }
.post__date { font-size: 0.75rem; opacity: 0.55; }

/* Inline players. Heights are reserved per provider so nothing below shifts
   when the iframe finally loads. */
.embed { border: 1px solid #111111; }
.embed__title {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25rem;
  padding: 0.9rem 1.25rem;
  font-size: 0.8125rem;
  font-weight: 600;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  text-align: center;
  border-bottom: 1px solid #111111;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.embed__title:hover, .embed__title:focus-visible { background: #111111; color: #FAFAFA; }
.embed iframe {
  display: block;
  width: 100%;
  border: 0;
}
.embed--bandcamp iframe { height: 470px; }
.embed--bandcamp-compact iframe { height: 130px; }
.embed--bandcamp-slim iframe { height: 42px; }
.embed--soundcloud iframe { height: 166px; }
.embed--spotify iframe { height: 352px; }
.embed--spotify-track iframe { height: 152px; }
.embed--youtube iframe { aspect-ratio: 16 / 9; height: auto; }

.foot {
  margin-top: 3rem;
  padding-top: 1.5rem;
  border-top: 1px solid #E8E8E8;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  text-align: center;
}
.foot a {
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: #888888;
  transition: color 0.15s ease;
}
.foot a:hover, .foot a:focus-visible { color: #C8302B; }

:focus-visible { outline: 2px solid #C8302B; outline-offset: 3px; }
`.trim();

/** mailto opens in the mail client; every external profile opens in a new tab. */
function linkAttrs(url) {
  return url.toLowerCase().startsWith('mailto:') ? '' : ' target="_blank" rel="noopener noreferrer"';
}

/**
 * Players are only ever built from a src the API already normalised and
 * allowlisted. This is the second gate: a host that is not one of these never
 * reaches an iframe, whatever ends up in the database.
 *
 * The height each provider needs is fixed and known, so it is reserved in CSS.
 * An iframe that sizes itself after loading would shove every link below it
 * down the page while someone is reaching for one.
 */
const EMBED_PROVIDERS = {
  'bandcamp.com': 'embed--bandcamp',
  'w.soundcloud.com': 'embed--soundcloud',
  'open.spotify.com': 'embed--spotify',
  'www.youtube-nocookie.com': 'embed--youtube',
};

/**
 * Bandcamp has no single height: the same player is a 42px strip, a 130px bar
 * or a 470px panel depending on flags in its own URL. Reserving one figure for
 * all three left a 340px hole under the album player, so the height is read
 * back out of the parameters that caused it.
 */
function bandcampClass(src) {
  if (/\/size=small\//.test(src)) return 'embed--bandcamp-slim';
  const tracklistHidden = /\/tracklist=false\//.test(src) || /\/notracklist=true\//.test(src);
  if (/\/artwork=small\//.test(src) && tracklistHidden) return 'embed--bandcamp-compact';
  // Big artwork, or a tracklist of unknown length: keep the tall reservation.
  return 'embed--bandcamp';
}

function embedClass(src) {
  try {
    const host = new URL(src).hostname;
    const cls = EMBED_PROVIDERS[host];
    if (!cls) return null;
    if (cls === 'embed--bandcamp') return bandcampClass(src);
    // Spotify's single-track player is less than half the height of the others.
    if (cls === 'embed--spotify' && /\/embed\/track\//.test(src)) return 'embed--spotify-track';
    return cls;
  } catch {
    return null;
  }
}

// ── Publications ───────────────────────────────────────────────────────────

const KIND_LABEL = {
  release: 'Release',
  interview: 'Interview',
  video: 'Video',
  mix: 'Mix',
  press: 'Press',
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-10-06" → "Oct 2026". Fixed English months: the page is in English and
 *  a locale-dependent formatter would print whatever the server's locale is. */
function monthYear(iso) {
  const [y, m] = String(iso).split('-');
  return MONTHS[Number(m) - 1] ? MONTHS[Number(m) - 1] + ' ' + y : '';
}

/** "2026-10-24" → "24 Oct", for a release that is not out yet. */
function dayMonth(iso) {
  const [, m, d] = String(iso).split('-');
  return MONTHS[Number(m) - 1] ? Number(d) + ' ' + MONTHS[Number(m) - 1] : '';
}

/**
 * The order is decided here, not by the editor. The newest release that is
 * already out goes first and is the one labelled "Latest release"; everything
 * else follows newest-first. So adding a record with its date is the whole job:
 * it takes the top slot and the label, and the previous one steps down on its
 * own — the label no longer stays behind on an old record because nobody
 * remembered to move it.
 *
 * A release dated in the future is never called "latest"; it gets its release
 * day instead, so a pre-order link cannot claim to be out.
 */
function orderPosts(posts) {
  const today = new Date().toISOString().slice(0, 10);
  const valid = (posts || []).filter(p => p && p.title && safeUrl(p.url) && /^\d{4}-\d{2}-\d{2}$/.test(p.date));
  const sorted = [...valid].sort((a, b) => b.date.localeCompare(a.date));
  const latest = sorted.find(p => p.kind === 'release' && p.date <= today);
  const rest = sorted.filter(p => p !== latest);
  return (latest ? [{ ...latest, isLatest: true }, ...rest] : rest).map(p => ({
    ...p,
    upcoming: p.kind === 'release' && p.date > today,
  }));
}

/**
 * The small line above a publication: what it is, where, and when.
 *
 * withDate is off for the compact rows: next to a thumbnail a phone has about
 * 230px for this line, and "Interview · Beatportal · Oct 2026" broke between
 * "Oct" and "2026". Those rows show the date under the title instead.
 */
function postMeta(p, withDate = true) {
  if (p.isLatest) return ['Latest release', p.source].filter(Boolean).join(' · ');
  if (p.upcoming) return ['Out ' + dayMonth(p.date), p.source].filter(Boolean).join(' · ');
  return [KIND_LABEL[p.kind] || 'Release', p.source, withDate ? monthYear(p.date) : null]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A thumbnail is shown at 72px; sending the 700–1200px original for it would
 * make the list the heaviest thing on the page. Bandcamp and Cloudinary both
 * size images by URL, so ask them for a small one. Anything else is left as is.
 */
function thumbUrl(url) {
  if (/^https:\/\/f4\.bcbits\.com\/img\/[a-z0-9]+_\d+\.jpg$/i.test(url)) {
    return url.replace(/_\d+\.jpg$/i, '_9.jpg');
  }
  if (/^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//.test(url)) {
    return /\/upload\/[^/]*\bw_\d+/.test(url)
      ? url.replace(/\bw_\d+/, 'w_240')
      : url.replace('/upload/', '/upload/f_auto,q_auto,c_fill,w_240,h_240/');
  }
  return url;
}

function isHttp(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

function renderPost(p) {
  const meta = '<span class="post__meta">' + esc(postMeta(p)) + '</span>';
  const title = '<span class="post__title">' + esc(p.title) + '</span>';
  const cls = p.layout === 'embed' && p.embed ? embedClass(p.embed) : null;

  if (cls) {
    return [
      '      <div class="embed ' + cls + '">',
      // As with links: the outbound anchor stays above the player, because a
      // crawler does not read an iframe as a link.
      '        <a class="embed__title" href="' + esc(p.url) + '"' + linkAttrs(p.url) + '>' + meta + title + '</a>',
      '        <iframe src="' + esc(p.embed) + '" title="' + esc(p.title) + '" loading="lazy"' +
        ' allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"' +
        ' referrerpolicy="strict-origin-when-cross-origin"></iframe>',
      '      </div>',
    ].join('\n');
  }

  if (p.layout === 'featured' && isHttp(p.image)) {
    // Two copies of the same image (one request — the browser reuses it): a
    // blurred one filling the frame and a sharp one fitted inside it. A square
    // sleeve then shows whole, centred on its own colours, instead of being
    // cropped to 16:9 — and a 16:9 photo simply fills the frame.
    return [
      '      <a class="card" href="' + esc(p.url) + '"' + linkAttrs(p.url) + '>',
      '        <span class="card__media">',
      '          <img class="card__bg" src="' + esc(p.image) + '" alt="" aria-hidden="true" loading="lazy" decoding="async">',
      '          <img class="card__fg" src="' + esc(p.image) + '" alt="" loading="lazy" decoding="async">',
      '        </span>',
      '        <span class="card__body">' + meta + title + '</span>',
      '      </a>',
    ].join('\n');
  }

  if (p.layout === 'featured') {
    return '      <a class="btn btn--lead" href="' + esc(p.url) + '"' + linkAttrs(p.url) + '>' + meta + title + '</a>';
  }

  const thumb = isHttp(p.image)
    ? '<img class="post__thumb" src="' + esc(thumbUrl(p.image)) + '" alt="" loading="lazy" decoding="async">'
    : '<span class="post__thumb" aria-hidden="true"></span>';
  const rowMeta = '<span class="post__meta">' + esc(postMeta(p, false)) + '</span>';
  const date = p.isLatest || p.upcoming ? '' : '<span class="post__date">' + esc(monthYear(p.date)) + '</span>';
  return [
    '      <a class="post" href="' + esc(p.url) + '"' + linkAttrs(p.url) + '>',
    '        ' + thumb,
    '        <span class="post__body">' + rowMeta + title + date + '</span>',
    '      </a>',
  ].join('\n');
}

/**
 * One link, in whichever of the three shapes it was given.
 *
 * 'featured' without an image falls back to the solid treatment rather than
 * rendering an empty picture frame, which also means the pages keep the look
 * they had when the lead button was decided by position alone.
 */
function renderLink(b) {
  const cls = b.embed ? embedClass(b.embed) : null;

  if (b.layout === 'embed' && cls) {
    return [
      '      <div class="embed ' + cls + '">',
      // The anchor stays. A player is not a link as far as a crawler is
      // concerned, and turning a button into one must not quietly delete the
      // outbound link — it is also the fallback when the iframe is blocked.
      '        <a class="embed__title" href="' + esc(b.url) + '"' + linkAttrs(b.url) + '>',
      b.note ? '          <span class="btn__note">' + esc(b.note) + '</span>' : null,
      '          <span class="btn__label">' + esc(b.label) + '</span>',
      '        </a>',
      '        <iframe src="' + esc(b.embed) + '" title="' + esc(b.label) + '" loading="lazy"' +
        ' allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"' +
        ' referrerpolicy="strict-origin-when-cross-origin"></iframe>',
      '      </div>',
    ].filter(Boolean).join('\n');
  }

  if (b.layout === 'featured' && b.image) {
    return [
      '      <a class="card" href="' + esc(b.url) + '"' + linkAttrs(b.url) + '>',
      '        <img class="card__img" src="' + esc(b.image) + '" alt="" loading="lazy" decoding="async">',
      '        <span class="card__body">',
      b.note ? '          <span class="btn__note">' + esc(b.note) + '</span>' : null,
      '          <span class="btn__label">' + esc(b.label) + '</span>',
      '        </span>',
      '      </a>',
    ].filter(Boolean).join('\n');
  }

  const lead = b.layout === 'featured' ? ' btn--lead' : '';
  return [
    '      <a class="btn' + lead + '" href="' + esc(b.url) + '"' + linkAttrs(b.url) + '>',
    b.note ? '        <span class="btn__note">' + esc(b.note) + '</span>' : null,
    '        <span class="btn__label">' + esc(b.label) + '</span>',
    '      </a>',
  ].filter(Boolean).join('\n');
}

function renderPage(page, canonical) {
  const CANONICAL = canonical;
  const name = page.display_name || page.slug || '';
  const title = page.seo_title || name;
  const description = page.seo_description || '';
  const image = page.og_image_url || '';
  const photo = page.photo_url || '';
  // Naming both aliases gives Google Images something to match either query
  // against, which is the whole point of the page.
  const portraitAlt = page.alternate_name ? name + ' (' + page.alternate_name + ')' : name;

  const buttons = (page.buttons || [])
    .map(b => ({ ...b, url: safeUrl(b.url) }))
    .filter(b => b.url);
  const footer = (page.footer_links || [])
    .map(b => ({ ...b, url: safeUrl(b.url) }))
    .filter(b => b.url);

  // sameAs is derived rather than a field of its own: every profile the page
  // already links to is a profile Google should associate with the entity, and
  // one less list to maintain is one less way for it to go stale.
  //
  // Links back into this site are excluded. sameAs means "the same entity,
  // elsewhere" — our own pages are not elsewhere, and the label's page links to
  // several of them, which would otherwise fill its sameAs with internal URLs
  // and tell a search engine nothing.
  const posts = orderPosts(page.posts);

  const sameAs = [...new Set(
    [...buttons, ...footer].map(b => b.url).filter(isExternalProfile)
  )];

  // An artist page describes an artist; the label's page describes the label.
  const schemaType = page.schema_type === 'Organization' ? 'Organization' : 'MusicGroup';

  // For the label, the entity's canonical URL is the home page — which already
  // carries its own Organization block. Pointing both at the same url makes the
  // two describe one entity that search engines can consolidate, instead of two
  // rival organisations that happen to share a name.
  const entityUrl = schemaType === 'Organization' ? SITE_URL : CANONICAL;

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': schemaType,
    name,
    ...(page.alternate_name ? { alternateName: page.alternate_name } : {}),
    ...(description ? { description } : {}),
    url: entityUrl,
    ...(image ? { image } : {}),
    ...(page.city ? { foundingLocation: { '@type': 'Place', name: page.city } } : {}),
    ...(sameAs.length ? { sameAs } : {}),
  };

  // Releases and press coverage, described to search engines as what they are.
  // Everything here comes from the publication's own fields; nothing is added.
  // MusicAlbum is the type schema.org uses for singles and EPs as well, and
  // "album" is only defined on MusicGroup, so the label's page skips it.
  const releases = posts.filter(p => p.kind === 'release' && !p.upcoming);
  if (schemaType === 'MusicGroup' && releases.length) {
    jsonLd.album = releases.map(p => ({
      '@type': 'MusicAlbum',
      name: p.title,
      url: p.url,
      datePublished: p.date,
      ...(isHttp(p.image) ? { image: p.image } : {}),
      ...(p.source ? { recordLabel: { '@type': 'Organization', name: p.source } } : {}),
    }));
  }
  const coverage = posts.filter(p => p.kind === 'interview' || p.kind === 'press');
  if (coverage.length) {
    jsonLd.subjectOf = coverage.map(p => ({
      '@type': 'Article',
      headline: p.title,
      url: p.url,
      datePublished: p.date,
      ...(isHttp(p.image) ? { image: p.image } : {}),
      ...(p.source ? { publisher: { '@type': 'Organization', name: p.source } } : {}),
    }));
  }

  const buttonsHtml = buttons.map(renderLink).join('\n');
  const postsHtml = posts.map(renderPost).join('\n');

  const footerHtml = footer
    .map(b => '      <a href="' + esc(b.url) + '"' + linkAttrs(b.url) + '>' + esc(b.label) + '</a>')
    .join('\n');

  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + esc(title) + '</title>',
    '<meta name="description" content="' + esc(description) + '">',
    '<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">',
    '<link rel="canonical" href="' + esc(CANONICAL) + '">',
    '<link rel="icon" type="image/png" href="/img/logos/logotipo5_criminalCrisis@2x.png">',
    '<meta property="og:type" content="profile">',
    '<meta property="og:site_name" content="Criminal Crisis">',
    '<meta property="og:url" content="' + esc(CANONICAL) + '">',
    '<meta property="og:title" content="' + esc(title) + '">',
    '<meta property="og:description" content="' + esc(description) + '">',
    image ? '<meta property="og:image" content="' + esc(image) + '">' : null,
    image ? '<meta property="og:image:alt" content="' + esc(name) + '">' : null,
    '<meta name="twitter:card" content="' + (image ? 'summary_large_image' : 'summary') + '">',
    '<meta name="twitter:title" content="' + esc(title) + '">',
    '<meta name="twitter:description" content="' + esc(description) + '">',
    image ? '<meta name="twitter:image" content="' + esc(image) + '">' : null,
    '<style>' + STYLES + '</style>',
    // Escaping "<" keeps a stray tag in admin-entered text from closing the script.
    '<script type="application/ld+json">' + JSON.stringify(jsonLd).replace(/</g, '\\u003c') + '</script>',
  ].filter(Boolean).join('\n');

  const body = [
    '  <main class="wrap">',
    '    <header class="identity">',
    '      <h1>' + esc(name) + '</h1>',
    // Eager, not lazy: this is the largest thing above the fold, so deferring it
    // would only push out LCP on the phone screen this page is built for.
    photo
      ? '      <img class="portrait" src="' + esc(photo) + '" alt="' + esc(portraitAlt) + '" decoding="async" fetchpriority="high">'
      : null,
    page.tagline ? '      <p class="tagline">' + esc(page.tagline) + '</p>' : null,
    page.city ? '      <p class="city">' + esc(page.city) + '</p>' : null,
    '    </header>',
    '',
    posts.length ? '    <section class="posts" aria-label="Latest from ' + esc(name) + '">' : null,
    posts.length ? postsHtml : null,
    posts.length ? '    </section>' : null,
    '    <nav class="links" aria-label="Listen to ' + esc(name) + '">',
    buttonsHtml,
    '    </nav>',
    footer.length ? '' : null,
    footer.length ? '    <footer class="foot">' : null,
    footer.length ? footerHtml : null,
    footer.length ? '    </footer>' : null,
    '  </main>',
  ].filter(v => v !== null).join('\n');

  return '<!doctype html>\n<html lang="en">\n<head>\n' + head + '\n</head>\n<body>\n' + body + '\n</body>\n</html>\n';
}

/**
 * Served only when the API is unreachable and the CDN has nothing cached.
 * Deliberately empty of content: a hardcoded copy of the real page would drift
 * from the admin, and a 503 tells a crawler to come back later rather than
 * letting it index a stub.
 */
function renderUnavailable() {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>Criminal Crisis</title>',
    '<meta name="robots" content="noindex">',
    '<style>' + STYLES + '</style>',
    '</head>',
    '<body>',
    '  <main class="wrap">',
    '    <header class="identity">',
    '      <h1>Criminal Crisis</h1>',
    '      <p class="tagline">This page is temporarily unavailable. Please try again in a moment.</p>',
    '    </header>',
    '    <nav class="links">',
    '      <a class="btn" href="' + esc(SITE_URL) + '">criminalcrisis.com</a>',
    '    </nav>',
    '  </main>',
    '</body>',
    '</html>',
  ].join('\n');
}

export default async function handler(req, res) {
  const slug = String(req.query?.slug ?? '');
  if (!SLUG_PATTERN.test(slug)) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).send(renderUnavailable());
    return;
  }

  const canonical = SITE_URL + '/' + slug;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const response = await fetch(API_BASE + '/api/link-page/' + slug, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error('API responded ' + response.status);
    const page = await response.json();

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=604800');
    res.status(200).send(renderPage(page, canonical));
  } catch (err) {
    console.error('[link-page] could not render ' + slug + ' from the API:', err.message);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).send(renderUnavailable());
  } finally {
    clearTimeout(timer);
  }
}

// Exported for the local render check in scripts and tests.
export { renderPage };
