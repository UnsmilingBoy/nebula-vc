// Smoke test for the music player flow in demo (mock) mode.
// Verifies: search -> Play now -> server-status gate -> <audio> plays -> pause/resume,
// with zero YouTube iframes and no page errors.
// Usage: serve client/dist on http://localhost:4174, then `node scripts/smoke-music.mjs`.
import { chromium } from 'playwright';

const BASE = process.env.SMOKE_URL || 'http://localhost:4174';
const executablePath = process.env.PW_CHROMIUM
  || 'C:/Users/Aminr/AppData/Local/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe';

const browser = await chromium.launch({
  executablePath,
  args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  // The live-origin health probes are intentionally answered with 503 in demo mode.
  if (/Failed to load resource/.test(m.text())) return;
  errors.push(`console: ${m.text()}`);
});
await page.route('**/*', (route) => {
  const u = new URL(route.request().url());
  // Demo mode never needs the live server; answer its health/ping probes cleanly.
  if (u.hostname.endsWith('sepanta.space')) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"status":"unavailable"}' });
  return route.continue();
});

const log = (...a) => console.log('[music-smoke]', ...a);
const fail = (msg) => { throw new Error(msg); };

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.getByRole('button', { name: /try demo mode/i }).click({ timeout: 25000 });
await page.waitForTimeout(1800);

// Open the Music panel.
const musicTab = page.getByRole('tab', { name: /music/i }).first();
if (await musicTab.count()) await musicTab.click();
await page.locator('[data-testid="mp3-music-panel"]').waitFor({ timeout: 10000 });
log('music panel open');

// Search and play the first result.
await page.locator('[data-testid="music-search-input"]').fill('lofi');
await page.locator('[data-testid="music-search-input"]').press('Enter');
await page.locator('[data-testid="music-results"]').waitFor({ timeout: 10000 });
const playNow = page.locator('[data-testid^="play-now-"]').first();
await playNow.click();
log('clicked play now');

// Wait for the audio element to receive a stream URL and start playing.
const audio = page.locator('audio[data-testid="audio-only-element"]');
await page.waitForFunction(() => {
  const el = document.querySelector('audio[data-testid="audio-only-element"]');
  return el && el.src && el.readyState >= 2;
}, { timeout: 15000 });
await page.waitForFunction(() => {
  const el = document.querySelector('audio[data-testid="audio-only-element"]');
  return el && !el.paused && el.currentTime > 0.25;
}, { timeout: 15000 });
log('audio playing');

// Now playing widget visible and no error box.
await page.locator('[data-testid="now-playing-widget"]').waitFor({ timeout: 5000 });
if (await page.locator('[data-testid="music-error-box"]').count()) fail('music error box shown in demo flow');
if (await page.locator('[data-testid="player-error-box"]').count()) fail('player error box shown in demo flow');

// Pause and resume from the floating player.
const playPause = page.locator('[data-testid="now-playing-play-pause"]').first();
await playPause.click();
await page.waitForFunction(() => {
  const el = document.querySelector('audio[data-testid="audio-only-element"]');
  return el && el.paused;
}, { timeout: 5000 });
log('paused via widget');
await playPause.click();
await page.waitForFunction(() => {
  const el = document.querySelector('audio[data-testid="audio-only-element"]');
  return el && !el.paused && el.currentTime > 0.25;
}, { timeout: 8000 });
log('resumed via widget');

const iframes = await page.locator('iframe').count();
if (iframes !== 0) fail(`expected 0 iframes, found ${iframes}`);
const state = await page.evaluate(() => {
  const el = document.querySelector('audio[data-testid="audio-only-element"]');
  return { src: el?.src?.slice(0, 60), currentTime: el?.currentTime, paused: el?.paused, readyState: el?.readyState };
});
log('audio state', JSON.stringify(state));
if (errors.length) fail('page errors: ' + errors.join(' | '));
log('MUSIC SMOKE OK');
await browser.close();
