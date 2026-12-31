// Regenerates src/lib/emoji-data.json from the emoji-datasource package.
// Usage: npm install --no-save emoji-datasource && node scripts/generate-emoji-data.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const raw = JSON.parse(readFileSync(resolve(here, '../node_modules/emoji-datasource/emoji.json'), 'utf8'));

const ORDER = [
  ['Smileys & Emotion', 'smileys', 'Smileys & people'],
  ['People & Body', 'people', 'People & body'],
  ['Animals & Nature', 'nature', 'Animals & nature'],
  ['Food & Drink', 'food', 'Food & drink'],
  ['Travel & Places', 'travel', 'Travel & places'],
  ['Activities', 'activities', 'Activities'],
  ['Objects', 'objects', 'Objects'],
  ['Symbols', 'symbols', 'Symbols'],
  ['Flags', 'flags', 'Flags'],
];

const groups = new Map();
for (const e of raw) {
  if (e.category === 'Component') continue;
  const group = groups.get(e.category) || [];
  const cp = e.unified.split('-').map((h) => parseInt(h, 16));
  const char = String.fromCodePoint(...cp);
  const name = String(e.name || e.short_name).toLowerCase();
  const kw = new Set();
  for (const sn of e.short_names || []) kw.add(String(sn).replace(/_/g, ' '));
  if (e.subcategory) kw.add(String(e.subcategory).replace(/_/g, ' ').replace(/-/g, ' '));
  kw.delete(name);
  group.push({ e, char, name, kw: [...kw].join(' ') });
  groups.set(e.category, group);
}

const categories = [];
for (const [cat, id, label] of ORDER) {
  const list = (groups.get(cat) || []).sort((a, b) => a.e.sort_order - b.e.sort_order);
  categories.push({
    id,
    label,
    emojis: list.map((x) => [x.char, x.name, x.kw]),
  });
}

const out = { version: 1, categories };
const target = resolve(here, '../src/lib/emoji-data.json');
writeFileSync(target, JSON.stringify(out));
let total = 0;
for (const c of categories) { total += c.emojis.length; console.log(c.id.padEnd(12), c.emojis.length); }
console.log('total', total, 'bytes', JSON.stringify(out).length);
