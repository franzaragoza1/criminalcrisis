/**
 * Server-rendered release landings: /r/natural, /r/unfold, … one per release,
 * with every platform the record is on. Which release arrives as ?slug=, set
 * by the rewrite in vercel.json.
 *
 * Same reasoning as link-page.js: this URL is what goes into an Instagram bio
 * or a WhatsApp message on release day, and those scrapers do not run
 * JavaScript, so the share card has to be in the HTML itself.
 *
 * Nothing here is per-release code. The page is built from the release record
 * (GET /api/releases/:slug) — title, artwork, artists, date and the platform
 * links edited under Releases in the admin — so a Spotify link that goes live a
 * few hours after the others is one admin save away, not a deploy.
 */

const API_BASE = (
  process.env.VITE_API_URL || process.env.API_URL || 'https://criminalcrisis.onrender.com'
).replace(/\/+$/, '');
const SITE_URL = (process.env.SITE_URL || 'https://www.criminalcrisis.com').replace(/\/+$/, '');
const LABEL_NAME = 'Criminal Crisis';

/** Release slugs are generated from titles by the API: lowercase, digits, dashes. */
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$|^[a-z0-9]$/;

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

function isHttp(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

/**
 * The admin's links editor is free text on both sides, so the same platform
 * turns up as "Apple Music", "apple music" or "applemusic". Keys are folded to
 * letters and digits before lookup.
 *
 * Order is the order people actually listen in, not the order the editor
 * happened to type them; stores go last. `cta` is what the button says while
 * the record is out, `pre` before release day.
 */
const PLATFORMS = [
  { keys: ['spotify'], name: 'Spotify', cta: 'Play', pre: 'Pre-save' },
  { keys: ['applemusic', 'apple'], name: 'Apple Music', cta: 'Play', pre: 'Pre-add' },
  { keys: ['youtubemusic', 'ytmusic'], name: 'YouTube Music', cta: 'Play', pre: 'Pre-save' },
  { keys: ['youtube'], name: 'YouTube', cta: 'Watch', pre: 'Watch' },
  { keys: ['tidal'], name: 'TIDAL', cta: 'Play', pre: 'Pre-save' },
  { keys: ['deezer'], name: 'Deezer', cta: 'Play', pre: 'Pre-save' },
  { keys: ['amazonmusic', 'amazon'], name: 'Amazon Music', cta: 'Play', pre: 'Pre-save' },
  { keys: ['soundcloud'], name: 'SoundCloud', cta: 'Play', pre: 'Listen' },
  { keys: ['bandcamp'], name: 'Bandcamp', cta: 'Buy', pre: 'Pre-order' },
  { keys: ['beatport'], name: 'Beatport', cta: 'Buy', pre: 'Pre-order' },
  { keys: ['traxsource'], name: 'Traxsource', cta: 'Buy', pre: 'Pre-order' },
  { keys: ['itunes', 'itunesstore'], name: 'iTunes Store', cta: 'Buy', pre: 'Pre-order' },
  { keys: ['juno', 'junodownload'], name: 'Juno Download', cta: 'Buy', pre: 'Pre-order' },
];

function foldKey(key) {
  return String(key || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** The release's links map → ordered rows. Unknown platforms keep the name the editor typed. */
function platformRows(links, upcoming) {
  const rows = [];
  for (const [rawKey, rawUrl] of Object.entries(links || {})) {
    const url = String(rawUrl || '').trim();
    if (!isHttp(url) || !String(rawKey).trim()) continue;
    const folded = foldKey(rawKey);
    const index = PLATFORMS.findIndex(p => p.keys.includes(folded));
    const known = PLATFORMS[index];
    rows.push({
      order: known ? index : PLATFORMS.length,
      name: known ? known.name : String(rawKey).trim(),
      cta: known ? (upcoming ? known.pre : known.cta) : 'Go',
      url,
    });
  }
  return rows.sort((a, b) => a.order - b.order);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-18" → "18 Dec 2026". Fixed English months, as on the link pages. */
function longDate(iso) {
  const [y, m, d] = String(iso || '').split('-');
  return MONTHS[Number(m) - 1] ? Number(d) + ' ' + MONTHS[Number(m) - 1] + ' ' + y : '';
}

/**
 * Bandcamp sizes images by URL suffix. The cover is shown at about 22rem, so
 * the 700px "_5" is plenty on screen; share cards want 1200px, which is "_10".
 */
function bandcampSized(url, size) {
  return /^https:\/\/f4\.bcbits\.com\/img\/[a-z0-9]+_\d+\.jpg$/i.test(url)
    ? url.replace(/_\d+\.jpg$/i, '_' + size + '.jpg')
    : url;
}

/**
 * A 42px preview strip for the title track, built from the album id in the
 * release's Bandcamp embed. Only ever a bandcamp.com src assembled from digits,
 * never the stored iframe HTML itself.
 */
function previewPlayer(release) {
  const album = String(release.bandcamp_embed || '').match(/album=(\d+)/);
  if (!album) return null;
  const first = (release.tracklist || [])[0];
  const track = first && typeof first === 'object' && /^\d+$/.test(String(first.id)) ? String(first.id) : null;
  return (
    'https://bandcamp.com/EmbeddedPlayer/album=' + album[1] +
    '/size=small/bgcol=ffffff/linkcol=111111/' +
    (track ? 'track=' + track + '/' : '') +
    'transparent=true/'
  );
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

/* The cover, blurred, fills the top of the page behind the sharp copy: the
   record's own colours set the mood without a per-release design. */
.stage {
  position: relative;
  overflow: hidden;
  background: #111111;
  padding: 2.5rem 1.25rem 2.25rem;
}
.stage__bg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transform: scale(1.3);
  filter: blur(36px) saturate(1.2) brightness(0.7);
}
.cover {
  position: relative;
  display: block;
  width: 100%;
  max-width: 22rem;
  /* height:auto or the width/height attributes (kept so the slot is reserved
     before the image arrives) pin it at 700px tall on a phone. */
  height: auto;
  aspect-ratio: 1 / 1;
  margin: 0 auto;
  object-fit: cover;
  background: #222222;
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.45);
}
@media (min-width: 40em) { .stage { padding: 4rem 1.25rem 3rem; } }

.wrap {
  width: 100%;
  max-width: 30rem;
  margin: 0 auto;
  padding: 1.75rem 1.25rem 3rem;
}

.identity { text-align: center; margin-bottom: 1.75rem; }
.artist {
  margin: 0;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: #555555;
}
.identity h1 {
  margin: 0.5rem 0 0;
  font-size: 2.75rem;
  font-weight: 700;
  line-height: 1;
  letter-spacing: -0.02em;
  text-transform: uppercase;
  overflow-wrap: anywhere;
}
@media (min-width: 40em) { .identity h1 { font-size: 3.5rem; } }
.status {
  margin: 0.9rem 0 0;
  font-size: 0.625rem;
  font-weight: 600;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: #C8302B;
}

.preview { margin-bottom: 1.25rem; border: 1px solid #111111; }
.preview iframe { display: block; width: 100%; height: 42px; border: 0; }

.platforms { display: flex; flex-direction: column; gap: 0.5rem; }
/* min-height keeps every row a comfortable thumb target on a phone. */
.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  min-height: 3.75rem;
  padding: 0.6rem 0.75rem 0.6rem 1.1rem;
  border: 1px solid #111111;
  background: #FFFFFF;
  transition: background-color 0.15s ease, color 0.15s ease;
}
.row__name {
  font-size: 1.0625rem;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.row__cta {
  flex-shrink: 0;
  min-width: 6.5rem;
  padding: 0.6rem 0.9rem;
  border: 1px solid #111111;
  font-size: 0.6875rem;
  font-weight: 600;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  text-align: center;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.row:hover, .row:focus-visible { background: #111111; color: #FAFAFA; }
.row:hover .row__cta, .row:focus-visible .row__cta { background: #C8302B; border-color: #C8302B; }

.empty {
  margin: 0;
  padding: 1.25rem;
  border: 1px solid #E0E0E0;
  font-size: 0.9375rem;
  text-align: center;
  color: #555555;
}

.foot {
  margin-top: 2.5rem;
  padding-top: 1.5rem;
  border-top: 1px solid #E8E8E8;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  text-align: center;
}
.foot a, .foot p {
  margin: 0;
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

function renderPage(release, canonical, today = new Date().toISOString().slice(0, 10)) {
  const title = String(release.title || '');
  const artists = (release.artists || []).map(a => a && a.name).filter(Boolean);
  const byline = artists.join(' & ') || LABEL_NAME;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(release.release_date || '')) ? release.release_date : null;
  const upcoming = Boolean(date && date > today);
  const rows = platformRows(release.links, upcoming);

  const artwork = isHttp(release.artwork_url) ? release.artwork_url : '';
  const cover = artwork ? bandcampSized(artwork, 5) : '';
  const shareImage = artwork ? bandcampSized(artwork, 10) : '';
  const preview = previewPlayer(release);

  const status = upcoming
    ? 'Out ' + longDate(date) + ' · ' + LABEL_NAME
    : 'Out now · ' + LABEL_NAME;
  const pageTitle = byline + ' – ' + title;
  const description = upcoming
    ? title + ' by ' + byline + ', out ' + longDate(date) + ' on ' + LABEL_NAME + '. Pre-save it on your platform.'
    : title + ' by ' + byline + ', out now on ' + LABEL_NAME + '. Listen on Spotify, Apple Music, Bandcamp and more.';

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'MusicAlbum',
    name: title,
    url: canonical,
    byArtist: artists.map(name => ({ '@type': 'MusicGroup', name })),
    recordLabel: { '@type': 'Organization', name: LABEL_NAME, url: SITE_URL },
    ...(date ? { datePublished: date } : {}),
    ...(shareImage ? { image: shareImage } : {}),
    ...(rows.length ? { sameAs: rows.map(r => r.url) } : {}),
  };

  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + esc(pageTitle) + '</title>',
    '<meta name="description" content="' + esc(description) + '">',
    '<meta name="robots" content="index, follow, max-image-preview:large">',
    '<link rel="canonical" href="' + esc(canonical) + '">',
    '<link rel="icon" type="image/png" href="/img/logos/logotipo5_criminalCrisis@2x.png">',
    '<meta property="og:type" content="music.album">',
    '<meta property="og:site_name" content="' + LABEL_NAME + '">',
    '<meta property="og:url" content="' + esc(canonical) + '">',
    '<meta property="og:title" content="' + esc(pageTitle) + '">',
    '<meta property="og:description" content="' + esc(description) + '">',
    shareImage ? '<meta property="og:image" content="' + esc(shareImage) + '">' : null,
    shareImage ? '<meta property="og:image:alt" content="' + esc(title + ' cover art') + '">' : null,
    '<meta name="twitter:card" content="' + (shareImage ? 'summary_large_image' : 'summary') + '">',
    '<meta name="twitter:title" content="' + esc(pageTitle) + '">',
    '<meta name="twitter:description" content="' + esc(description) + '">',
    shareImage ? '<meta name="twitter:image" content="' + esc(shareImage) + '">' : null,
    // The cover is the largest thing above the fold.
    cover ? '<link rel="preload" as="image" href="' + esc(cover) + '">' : null,
    '<style>' + STYLES + '</style>',
    '<script type="application/ld+json">' + JSON.stringify(jsonLd).replace(/</g, '\\u003c') + '</script>',
  ].filter(Boolean).join('\n');

  const rowsHtml = rows.length
    ? rows.map(r => [
        '      <a class="row" href="' + esc(r.url) + '" target="_blank" rel="noopener noreferrer">',
        '        <span class="row__name">' + esc(r.name) + '</span>',
        '        <span class="row__cta">' + esc(r.cta) + '</span>',
        '      </a>',
      ].join('\n')).join('\n')
    : '      <p class="empty">Links are on their way.</p>';

  const body = [
    cover
      ? [
          '  <div class="stage">',
          '    <img class="stage__bg" src="' + esc(cover) + '" alt="" aria-hidden="true" decoding="async">',
          '    <img class="cover" src="' + esc(cover) + '" alt="' + esc(title + ' by ' + byline + ' – cover art') + '" width="700" height="700" decoding="async" fetchpriority="high">',
          '  </div>',
        ].join('\n')
      : null,
    '  <main class="wrap">',
    '    <header class="identity">',
    '      <p class="artist">' + esc(byline) + '</p>',
    '      <h1>' + esc(title) + '</h1>',
    '      <p class="status">' + esc(status) + '</p>',
    '    </header>',
    preview
      ? '    <div class="preview"><iframe src="' + esc(preview) + '" title="' + esc('Preview ' + title) + '" loading="lazy" seamless></iframe></div>'
      : null,
    '    <nav class="platforms" aria-label="' + esc('Listen to ' + title) + '">',
    rowsHtml,
    '    </nav>',
    '    <footer class="foot">',
    '      <a href="' + esc(SITE_URL) + '">' + LABEL_NAME + '</a>',
    '    </footer>',
    '  </main>',
  ].filter(v => v !== null).join('\n');

  return '<!doctype html>\n<html lang="en">\n<head>\n' + head + '\n</head>\n<body>\n' + body + '\n</body>\n</html>\n';
}

function renderUnavailable(message) {
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + LABEL_NAME + '</title>',
    '<meta name="robots" content="noindex">',
    '<style>' + STYLES + '</style>',
    '</head>',
    '<body>',
    '  <main class="wrap">',
    '    <header class="identity">',
    '      <h1>' + LABEL_NAME + '</h1>',
    '      <p class="artist" style="margin-top:1rem;letter-spacing:0">' + esc(message) + '</p>',
    '    </header>',
    '    <nav class="platforms">',
    '      <a class="row" href="' + esc(SITE_URL) + '"><span class="row__name">criminalcrisis.com</span><span class="row__cta">Go</span></a>',
    '    </nav>',
    '  </main>',
    '</body>',
    '</html>',
  ].join('\n');
}

export default async function handler(req, res) {
  const slug = String(req.query?.slug ?? '');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  if (!SLUG_PATTERN.test(slug)) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).send(renderUnavailable('This release does not exist.'));
    return;
  }

  const canonical = SITE_URL + '/r/' + slug;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const response = await fetch(API_BASE + '/api/releases/' + slug, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (response.status === 404) {
      // Cached briefly: a typo'd link should not hit the free-tier API on every
      // click, but a release created a minute ago must not stay "missing".
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60');
      res.status(404).send(renderUnavailable('This release does not exist.'));
      return;
    }
    if (!response.ok) throw new Error('API responded ' + response.status);
    const release = await response.json();

    // Same policy as the link pages: instant from the CDN, revalidated at most
    // once a minute, and the last good copy survives a sleeping API for a week.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=604800');
    res.status(200).send(renderPage(release, canonical));
  } catch (err) {
    console.error('[release-page] could not render ' + slug + ' from the API:', err.message);
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).send(renderUnavailable('This page is temporarily unavailable. Please try again in a moment.'));
  } finally {
    clearTimeout(timer);
  }
}

// Exported for the local render check.
export { renderPage, platformRows };
