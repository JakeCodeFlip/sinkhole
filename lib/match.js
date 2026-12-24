// Answer matching: forgiving about spelling, but a fuzzy hit always asks the player to confirm.
export const TIERS = [10, 15, 30, 60, 85, 100];

export function normalize(s) {
  return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/ß/g, 'ss').replace(/[øœ]/g, 'o').replace(/æ/g, 'ae').replace(/ł/g, 'l').replace(/đ/g, 'd')
    .replace(/&/g, ' and ').replace(/\+/g, ' plus ')
    .replace(/['’‘`´.]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^(?:the|an|a|some|my) (?=\S)/, '');
}
export const squash = s => normalize(s).replace(/ /g, '');

// The word itself plus everything it could be the plural of, used only as lookup keys on both sides.
// Several guesses, because the ending alone can't tell cookies/cookie from berries/berry, or shoes/shoe from potatoes/potato.
const IRREGULAR = [[/men$/, 'man'], [/teeth$/, 'tooth'], [/feet$/, 'foot'], [/geese$/, 'goose'], [/mice$/, 'mouse'], [/children$/, 'child'],
  [/(?<=kni|li|wi)ves$/, 'fe'], [/(?<=lea|shea|loa|hal|cal|scar|el|thie|wol|hoo|dwar)ves$/, 'f']];
export function forms(k) {
  if (/^[^aeiouy\d]{2}s$/.test(k)) return [k, k.slice(0, 2)]; // CDs, TVs, DJs
  if (k.length < 4 || k.endsWith('ss')) return [k];
  const out = [k];
  for (const [end, one] of IRREGULAR) if (end.test(k)) out.push(k.replace(end, one));
  if (k.endsWith('s')) out.push(k.slice(0, -1));
  if (k.length > 4 && k.endsWith('ies')) out.push(k.slice(0, -3) + 'y');
  if (/(?:ch|sh|x|s|z|o)es$/.test(k)) out.push(k.slice(0, -2));
  return out;
}

// Damerau-Levenshtein (adjacent swaps count as one edit), abandoning early past max.
export function distance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = [], p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const c = [i]; let low = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      c[j] = v; if (v < low) low = v;
    }
    if (low > max) return max + 1;
    p2 = p; p = c;
  }
  return p[b.length];
}
const allowed = n => (n <= 4 ? 0 : n <= 7 ? 1 : n <= 12 ? 2 : 3);

// Build a lookup from {"10": ["Display|alias|alias", ...], ...}
export function buildIndex(answers) {
  const list = [], exact = new Map(), plural = new Map(), clashes = [];
  for (const tier of TIERS) for (const row of answers[tier] || []) {
    const names = row.split('|').map(x => x.trim()).filter(Boolean);
    const id = list.length, keys = new Set(names.map(squash).filter(Boolean));
    list.push({ id, text: names[0], tier });
    for (const k of keys) {
      if (exact.has(k)) { if (exact.get(k) !== id) clashes.push([k, list[exact.get(k)].text, names[0]]); }
      else exact.set(k, id);
      for (const f of forms(k)) if (!plural.has(f)) plural.set(f, id);
    }
  }
  return { list, exact, plural, clashes };
}

// -> {status:'locked', answer} | {status:'confirm', answer} | {status:'reject'}
// `known` holds names from everywhere in the bank: "Australia" must never be "corrected" to Austria. It also holds
// "racoon>raccoon" for each alias, so a misspelling listed under one prompt can still be corrected in another.
export function match(index, input, known) {
  const k = squash(input);
  if (!k) return { status: 'reject' };
  const all = forms(k), id = index.exact.get(k) ?? index.plural.get(all.find(f => index.plural.has(f)));
  if (id !== undefined) return { status: 'locked', answer: index.list[id] };
  const max = allowed(k.length); if (!max) return { status: 'reject' };
  let best = max + 1, hit, tie = false;
  for (const [key, i] of index.exact) {
    if (allowed(key.length) === 0) continue;
    const d = distance(k, key, Math.min(max, best));
    if (d < best) { best = d; hit = i; tie = false; } else if (d === best && d <= max && i !== hit) tie = true;
  }
  if (hit === undefined || best > max || tie) return { status: 'reject' };
  const answer = index.list[hit], name = '>' + squash(answer.text);
  if (known && all.some(f => known.has(f)) && !all.some(f => known.has(f + name))) return { status: 'reject' };
  return { status: 'confirm', answer };
}
