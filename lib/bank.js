// Loads every prompt pack once at startup.
import fs from 'node:fs';
import { buildIndex, forms, squash } from './match.js';
export const CATEGORIES = [
  ['everyday', 'Everyday life'], ['geography', 'Geography'], ['entertainment', 'Entertainment'], ['nature', 'Nature'],
  ['food', 'Food and drink'], ['sports', 'Sports'], ['science', 'Science'], ['brands', 'Brands'],
].map(([id, name]) => ({ id, name }));

export function loadBank(dir = new URL('../data/prompts/', import.meta.url)) {
  const prompts = [];
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort())
    for (const p of JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')).prompts)
      prompts.push({ id: p.id, category: p.category, text: p.text, note: p.note || '', index: buildIndex(p.answers) });
  const extra = fs.readFileSync(new URL('../data/known.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
  return makeBank(prompts, extra);
}
export function makeBank(prompts, extra = []) {
  const known = new Set(extra.flatMap(x => forms(squash(x))));
  for (const p of prompts) for (const [k, i] of p.index.plural) known.add(k).add(k + '>' + squash(p.index.list[i].text));
  const categories = CATEGORIES.map(c => ({ ...c, count: prompts.filter(p => p.category === c.id).length })).filter(c => c.count);
  return { prompts, categories, known, ids: new Set(prompts.map(p => p.id)) };
}
