// Live two-listener browser test for the YouTube -> MP3 room music player.
//
// Bridges the app's hardcoded API origin (https://nebula.sepanta.space) to a local
// nebula-api harness (API_URL), then:
//   1. Listener A searches YouTube, clicks Play now, waits for server-side MP3
//      conversion and verifies <audio> is playing the streamed MP3.
//   2. Listener B opens the app fresh, joins the same room and verifies their
//      <audio> plays the same track in sync with Listener A.
//
// Usage:
//   API_URL=http://127.0.0.1:18080 SMOKE_URL=http://localhost:5173 node scripts/smoke-music-live.mjs
import { chromium } from 'playwright';

const APP_URL = process.env.SMOKE_URL || 'http://localhost:5173';
const API_URL = process.env.API_URL || 'http://127.0.0.1:18080';
const executablePath = process.env.PW_CHROMIUM
  || 'C:/Users/Aminr/AppData/Local/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe';

const log = (...a) => console.log('[music-live]', ...a);
const fail = (msg) => { throw new Error(msg); };

async function bridgeLiveOrigin(context) {
  await context.route('https://nebula.sepanta.space/**', async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const origin = req.headers()['origin'] || APP_URL;
    if (req.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': origin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
          'access-control-allow-headers': req.headers()['access-control-request-headers'] || 'authorization,content-type',
          'access-control-max-age': '600',
        },
      });
    }
    const headers = { ...req.headers() };
    delete headers.host;
    headers.origin = origin;
    try {
      const resp = await route.fetch({ url: API_URL + u.pathname + u.search, headers });
      const outHeaders = { ...resp.headers(), 'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true' };
      await route.fulfill({ response: resp, headers: outHeaders });
    } catch (e) {
      log('bridge error', req.method(), u.pathname, String(e));
      await route.fulfill({ status: 502, contentType: 'application/json', body: '{"title":"BRIDGE","detail":"harness unreachable"}' });
    }
  });
}

async function openApp(browser, label) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await bridgeLiveOrigin(context);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    if (/Failed to load resource|WebSocket|websocket/i.test(t)) return;
    errors.push(`${label} console: ${t}`);
  });
  await page.goto(APP_URL, { waitUntil: 'domcontentloaded' });
  // App boots as a guest and enters the initial room automatically; the room tools
  // panel (with its Music tab) only appears once a room is active.
  await page.getByRole('tab', { name: /music/i }).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  return { context, page, errors };
}

const audioPlaying = (page) => page.waitForFunction(() => {
  const el = document.querySelector('audio[data-testid="audio-only-element"]');
  return Boolean(el && el.src && !el.paused && el.readyState >= 3 && el.currentTime > 0.4);
}, null, { timeout: 150000 });

const browser = await chromium.launch({
  executablePath,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});

try {
  // ---------- Listener A: search + play now ----------
  const A = await openApp(browser, 'A');
  const musicTab = A.page.getByRole('tab', { name: /music/i }).first();
  if (await musicTab.count()) await musicTab.click();
  await A.page.locator('[data-testid="mp3-music-panel"]').waitFor({ timeout: 15000 });
  log('A: music panel open');

  await A.page.locator('[data-testid="music-search-input"]').fill('alan walker faded');
  await A.page.locator('[data-testid="music-search-input"]').press('Enter');
  await A.page.locator('[data-testid="music-results"]').waitFor({ timeout: 30000 });
  const firstResult = A.page.locator('[data-testid^="play-now-"]').first();
  const firstId = (await firstResult.getAttribute('data-testid'))?.replace('play-now-', '');
  log('A: search results ready, first =', firstId);
  await firstResult.click();

  // Converting indicator should show while the server runs yt-dlp + ffmpeg.
  await A.page.locator('[data-testid="mp3-converting-banner"]').waitFor({ timeout: 8000 }).then(() => log('A: converting banner shown')).catch(() => log('A: converting banner not observed (conversion was fast or already cached)'));
  await audioPlaying(A.page);
  log('A: audio playing');

  await A.page.locator('[data-testid="now-playing-widget"]').waitFor({ timeout: 5000 });
  if (await A.page.locator('[data-testid="music-error-box"]').count()) fail('A: music error box shown');
  if (await A.page.locator('[data-testid="player-error-box"]').count()) fail('A: player error box shown');
  const aInfo = await A.page.evaluate(() => {
    const el = document.querySelector('audio[data-testid="audio-only-element"]');
    const widget = document.querySelector('[data-testid="now-playing-widget"]');
    return { t: el?.currentTime, paused: el?.paused, src: el?.src, title: widget?.innerText?.split('\n').slice(0, 4).join(' | '), iframes: document.querySelectorAll('iframe').length };
  });
  log('A: state', JSON.stringify(aInfo));
  if (!/\/bot\/audio-stream\?/.test(aInfo.src || '')) fail('A: audio src is not the signed MP3 stream URL: ' + aInfo.src);
  if (aInfo.iframes !== 0) fail('A: expected 0 iframes');
  if (/YouTube · /.test(aInfo.title || '')) fail('A: track title is still the fallback id: ' + aInfo.title);

  // ---------- Listener B: joins the same room, hears the same MP3 ----------
  const B = await openApp(browser, 'B');
  await audioPlaying(B.page);
  log('B: audio playing');
  // Let both players settle (seek/buffer catch-up) and take the best of a few samples.
  let drift = Infinity;
  let pair = [0, 0];
  for (let i = 0; i < 5; i++) {
    await A.page.waitForTimeout(900);
    pair = await Promise.all([
      A.page.evaluate(() => document.querySelector('audio[data-testid="audio-only-element"]')?.currentTime || 0),
      B.page.evaluate(() => document.querySelector('audio[data-testid="audio-only-element"]')?.currentTime || 0),
    ]);
    drift = Math.min(drift, Math.abs(pair[0] - pair[1]));
  }
  log(`sync: A=${pair[0].toFixed(2)}s B=${pair[1].toFixed(2)}s bestDrift=${drift.toFixed(2)}s`);
  if (drift > 3.5) fail(`listeners are out of sync by ${drift.toFixed(2)}s`);
  const bTitle = await B.page.locator('[data-testid="now-playing-widget"]').innerText();
  if (!/Faded|Alan Walker/i.test(bTitle)) fail('B: now playing widget does not show the track: ' + bTitle.slice(0, 120));

  if (A.errors.length) fail('A errors: ' + A.errors.join(' | '));
  if (B.errors.length) fail('B errors: ' + B.errors.join(' | '));
  log('LIVE MUSIC E2E OK');
} finally {
  await browser.close();
}
