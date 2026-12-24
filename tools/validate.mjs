// node tools/validate.mjs [file...]   Checks prompt packs for structural mistakes.
import fs from 'node:fs'; import path from 'node:path';
import { TIERS, buildIndex, squash } from '../lib/match.js';
const dir = new URL('../data/prompts/', import.meta.url).pathname;
const files = process.argv.slice(2).length ? process.argv.slice(2) : fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => path.join(dir, f));
const cats = ['everyday', 'geography', 'entertainment', 'nature', 'food', 'sports', 'science', 'brands'];
let errors = 0, prompts = 0, answers = 0; const ids = new Set(), texts = new Set(), per = {};
const err = (...a) => { errors++; console.log('ERROR', ...a); };
for (const f of files) {
  let pack; try { pack = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { err(f, e.message); continue; }
  for (const p of pack.prompts) {
    prompts++; per[p.category] = (per[p.category] || 0) + 1;
    if (!/^[a-z0-9-]+$/.test(p.id || '') || ids.has(p.id)) err(p.id, 'bad or duplicate id'); ids.add(p.id);
    if (!cats.includes(p.category)) err(p.id, 'unknown category', p.category);
    if (!p.text?.startsWith('Name ')) err(p.id, 'text must start with "Name "');
    if (p.text.length > 90) err(p.id, 'text over 90 chars'); if ((p.note || '').length > 80) err(p.id, 'note over 80 chars');
    if (texts.has(squash(p.text))) err(p.id, 'duplicate text'); texts.add(squash(p.text));
    for (const k of Object.keys(p.answers)) if (!TIERS.includes(+k)) err(p.id, 'unknown tier', k);
    const ix = buildIndex(p.answers), n = t => (p.answers[t] || []).length; answers += ix.list.length;
    for (const c of ix.clashes) err(p.id, `"${c[0]}" is in both "${c[1]}" and "${c[2]}"`);
    if (ix.list.some(a => a.text.length > 40)) err(p.id, 'answer name over 40 chars:', ix.list.find(a => a.text.length > 40).text);
    if (ix.list.length < (p.finite ? 20 : 60)) err(p.id, `only ${ix.list.length} answers`);
    if (n(10) < 3 || n(10) > 12) err(p.id, `${n(10)} answers at 10 (want 3-12)`);
    if (n(15) < 2 || n(15) > 8) err(p.id, `${n(15)} answers at 15 (want 2-8)`);
    if (n(30) < 5 || n(60) < 5 || n(85) < 3) err(p.id, `thin tiers: 30=${n(30)} 60=${n(60)} 85=${n(85)}`);
    if (n(100) < 1 || n(100) > 2) err(p.id, `${n(100)} answers at 100 (want 1-2)`);
  }
}
console.log(`${prompts} prompts, ${answers} answers, ${errors} errors`, per); process.exit(errors ? 1 : 0);
