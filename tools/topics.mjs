// Lists every prompt already in the bank, so new ones don't overlap. node tools/topics.mjs [category]
import fs from 'node:fs'; const dir = new URL('../data/prompts/', import.meta.url);
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json'))) { let d; try { d = JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')); } catch { continue; } for (const p of d.prompts) if (!process.argv[2] || p.category === process.argv[2]) console.log(`${p.id} [${p.category}] ${p.text}${p.note ? ' (' + p.note + ')' : ''}`); }
