// Names and colours for each theme. Shared by the phone, the TV and the server; the TV's artwork is in scenery.js.
// tiers: what the six point levels are called. ground: four bands on the phone, top to bottom.
export const THEMES = {
  cave: { name: 'Cave', tiers: ['Topsoil', "Fool's Gold", 'Limestone', 'Crystal', 'Deep Vein', 'Motherlode'],
    void: '#140F14', panel: '#241B20', panel2: '#33272B', line: '#57454A', dim: '#B8A998', rope: '#B8A998', rail: '#6E5648', rail2: '#4A3832', beam: '255,214,110', ground: null },
  space: { name: 'Space', tiers: ['Launchpad', 'Space Junk', 'Moon Rock', 'Saturn', 'Nebula', 'Supernova'],
    void: '#0B0D1E', panel: '#171A36', panel2: '#252A52', line: '#454C82', dim: '#AEB4DA', rope: '#C5CBE8', rail: '#7F87B4', rail2: '#4C5383', beam: '160,205,255', ground: ['#4A4F7C', '#373C6A', '#272B54', '#191C3C'] },
  sea: { name: 'Under the Sea', tiers: ['Tide Pool', 'Fish Hook', 'Coral Reef', 'Shipwreck', 'The Abyss', 'Treasure'],
    void: '#04141F', panel: '#0A2636', panel2: '#12384C', line: '#2C6078', dim: '#A3C6D2', rope: '#D9C79A', rail: '#8A6A44', rail2: '#5B4329', beam: '190,240,230', ground: ['#1C6C80', '#155569', '#0F4053', '#0A2C3D'] },
  christmas: { name: 'Christmas', tiers: ['Coal', 'Regift', 'Stocking', 'Snow Globe', 'North Pole', 'Miracle'],
    void: '#0E1A1A', panel: '#17302B', panel2: '#24463D', line: '#4B7566', dim: '#B9CFC2', rope: '#E9DCC0', rail: '#B23A3A', rail2: '#7C2427', beam: '255,222,140', ground: ['#E8EEF0', '#A83238', '#7C2329', '#1F4A3B'] },
  haunted: { name: 'Haunted House', tiers: ['Cobweb', 'Fake Blood', 'Pumpkin', 'Poltergeist', 'The Crypt', 'Full Moon'],
    void: '#130E1C', panel: '#221931', panel2: '#332647', line: '#5A4678', dim: '#BDAED2', rope: '#A79BB8', rail: '#59476F', rail2: '#372A49', beam: '190,255,150', ground: ['#4B3A63', '#3A2C50', '#2B203D', '#1D152B'] },
  candy: { name: 'Candy', tiers: ['Crumbs', 'Sugar Rush', 'Frosting', 'Jawbreaker', 'Dark Truffle', 'The Cherry'],
    void: '#23101E', panel: '#3A1B31', panel2: '#532845', line: '#8A4B74', dim: '#E3BDD3', rope: '#F6D9E6', rail: '#E58AB0', rail2: '#A84F78', beam: '255,205,225', ground: ['#E58AB0', '#B5527A', '#7A3F28', '#55291B'] },
  code: { name: 'Code Rain', tiers: ['Hello World', 'Copy Paste', 'Source Code', 'Encrypted', 'Root Access', 'Zero Day'],
    void: '#030805', panel: '#08170E', panel2: '#0F2819', line: '#24603C', dim: '#8FCFA6', rope: '#3E9B62', rail: '#1F5C38', rail2: '#103820', beam: '90,255,150', ground: ['#0F3A20', '#0B2C18', '#082012', '#05160C'] },
};
export const THEME_IDS = Object.keys(THEMES);
export const THEME_LABEL = id => id === 'shuffle' ? 'Shuffle every round' : THEMES[id]?.name ?? '';
export const tierName = (theme, tier) => (THEMES[theme] || THEMES.cave).tiers[[10, 15, 30, 60, 85, 100].indexOf(+tier)] ?? '';
export function wear(id) { // recolour the page
  const t = THEMES[id] || THEMES.cave, s = document.documentElement.style; document.documentElement.dataset.theme = THEMES[id] ? id : 'cave';
  for (const k of ['void', 'panel', 'panel2', 'line', 'dim', 'rope', 'rail', 'rail2', 'beam']) s.setProperty('--' + k, t[k]);
  for (let i = 0; i < 4; i++) t.ground ? s.setProperty('--g' + i, t.ground[i]) : s.removeProperty('--g' + i);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.void);
}
