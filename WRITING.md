# Writing a prompt pack

Write ONLY your own file, `data/prompts/<pack>.json`. Read SPEC.md (intro + Tiers), lib/match.js and tools/validate.mjs first.
`node tools/topics.mjs` lists prompts that already exist: yours must not overlap in subject (a different angle that yields mostly different answers is fine).

Format: {"pack":"...","prompts":[{"id":"xx-name","category":"...","text":"Name ...","note":"optional: what counts","finite":true (only if complete),"answers":{"10":["Shown name|alias|alias"],"15":[],"30":[],"60":[],"85":[],"100":[]}}]}

1. Prompts: instantly understandable, fun out loud, each with a clear yes/no test for whether an answer fits and a wide spread from obvious to delightful. Original wording; do not copy Krillion's prompts. Prefer subjects where a list of 120-250 answers covers nearly everything a room would say. Avoid opinion ("something annoying"), unbounded sets ("name an actor"), and facts that change.
2. Answers: 120-250 each unless finite (then complete; derive it by script or data package where you can). The worst experience is a right answer being refused, so be systematic. Include generic AND specific forms people type.
3. One row = one thing. Never lump different things together ("Nurse or midwife"), never write category labels ("Wild animal"). Aliases are only true synonyms, abbreviations, US/UK names or nicknames; never an alias that is a different valid answer.
4. Tiers = how likely a group of American friends in their 20s-30s is to say it FOR THIS PROMPT. 10 (4-10): everyone's first thought. 15 (3-6): feels clever, but common. 30: solid. 60: uncommon. 85: truly obscure; do not dump familiar things here. 100 (1-2): rare, delightful, gettable; the room should cheer.
5. Only include what you are sure is correct. Mixed company: nothing sexual, crude, hateful or tragic.
6. Before finishing, for each prompt simulate 10 different people typing 6 answers each, run them through the real matcher (loadBank() from lib/bank.js, match(p.index, text, bank.known)), and add valid ones that were refused.
7. Finish with `node tools/validate.mjs data/prompts/<pack>.json` at 0 errors. Keep scratch files in your own /tmp/<pack> folder. Never pkill node or chrome.

Reply only with: number of prompts and answers, and anything you are unsure about.
