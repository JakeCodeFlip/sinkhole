# SINKHOLE: build blueprint

A rare-answer party game for 5-8 friends (max 12) in one room. An Xbox running Microsoft Edge shows the TV screen.
Everyone types on their own phone. Each round shows one prompt ("Name something you squeeze"). You have 25 seconds to
lock in ONE valid answer. Rarer valid answers score more; each point drops you 10 m down the sinkhole. Deepest after 7 rounds wins.
Inspired by daily rare-answer games, but with its own name, art, writing and questions. Do NOT copy Krillion's name,
ocean/fish/krill/pixel-art look, tier names, taglines, or question wording.

## Tiers (points)
10 Topsoil (what everybody says) · 15 Fool's Gold (feels clever, but lots of people think of it) · 30 Limestone (solid) ·
60 Crystal (uncommon) · 85 Deep Vein (obscure) · 100 Motherlode (1-2 per prompt: rare AND delightful, gettable by a sharp player)
Tier colors: 10 #A87B52 · 15 #E3A72B · 30 #D3CAB6 · 60 #4FD0C0 · 85 #FF6240 · 100 #FFF0A3 (glows)

## Themes
public/themes.js holds each theme's name, six tier names and colours (server, phone and TV all read it); public/scenery.js holds its TV artwork.
settings.theme is a theme id or 'shuffle'; state.theme is always the theme to show right now. The names and colours below describe the default, Cave.

## Look
A geological cross-section, lit by headlamps. Warm earth at the surface, colder and darker further down, glowing minerals.
Mine-sign typography: Barlow Condensed 800/600 (display), Barlow 500/700 (body), self-hosted in /fonts:
barlow-condensed-latin-{600,800}-normal.woff2, barlow-latin-{500,700}-normal.woff2. No CDN or external requests at all.
Base: --void #140F14, --panel #241B20, --panel2 #33272B, --ink #F6EEDF, --dim #B8A998, --lamp #FFC93C (primary action), --bad #FF6240.
Flat shapes, chunky angular rock edges. No emoji, no gradient-blob/glassmorphism look, no scanlines, no pixel art.
Text contrast at least 4.5:1. Honor prefers-reduced-motion. Copy is short, plain and a little dry-witted; buttons say what they do.

## Pages (vanilla HTML/CSS/JS, no build step, no frameworks)
`/` phone page = public/index.html + phone.js + phone.css (`/?r=ABCD` prefills the code)
`/tv` TV page = public/tv.html + tv.js + tv.css
`/qr.svg?r=ABCD` server-made QR code SVG linking to the join page. `/healthz` returns ok.
Shared: public/net.js (reconnecting socket; already written, use it), public/base.css (tokens + fonts; already written, use it).
Never use innerHTML with names or answers. Use textContent.

## Protocol: JSON over WebSocket at /ws
Client to server:
- {t:'create', seen:[promptIds]} TV makes a room -> {t:'created', room, tvToken}
- {t:'tv', room, tvToken} TV reattaches after refresh/drop
- {t:'report', was, gfx} TV came back after its page died mid-game (logged only)
- {t:'join', room, name, token?, seen?:[promptIds]} phone joins or rejoins -> {t:'joined', room, id, token}
- {t:'answer', text} -> {t:'result', status:'locked'|'reject'|'confirm', text, suggestion?}
  'confirm' means a spelling correction: put `suggestion` in the input and ask them to submit again. Submitting it again locks it.
  A reject does not end the turn; keep trying until time runs out. Locking is final.
- {t:'challenge'} during reveal, if you.canChallenge: "my rejected answer should count"
- {t:'vote', id, ok:true|false} during vote
- Host phone or TV: {t:'settings', patch:{...}} (lobby only), {t:'start'}, {t:'next'} (skip ahead from intro/answer/reveal/vote), {t:'pause'} (toggles),
  {t:'kick', id}, {t:'lobby'} (back to lobby; scores cleared), {t:'again'} (new game straight away from final)
- {t:'leave'} phone leaves for good
- {t:'ping'} -> {t:'pong'}
Server to client: {t:'state', state} full snapshot on every change (render idempotently from it), {t:'error', code, msg}.
Error codes: noroom, full, badname, kicked, badtv, busy, toofew, notallowed.

State snapshot:
{ room, phase:'lobby'|'intro'|'answer'|'reveal'|'vote'|'final', paused, remainingMs, durationMs, round (1-based), rounds, gameNo,
  settings:{clash:'fastest'|'half'|'zero'|'none', rounds:5|7|10, seconds:20|25|35|45, cats:[ids], votes:true|false, order:'low'|'high'|'random'},
  categories:[{id,name,count}],
  prompt:{id,text,note,category,categoryName} | null   (null in lobby/final),
  players:[{id,name,color(0-11 index),connected,isHost,score,locked,active}],   (join order; active=false means joined mid-round, plays from next round)
  reveal: null | {results:[{id,answer,tier,points,status,ms,taker}], examples:[{text,tier}], perfect:{text,tier}}   (present in reveal and vote),
     status: 'ok' | 'clash' (same answer; points already reduced; taker = id of the player who got it first, in 'fastest' mode) | 'none' (no answer).
     results come in the order to reveal them (settings.order: lowest first, winner first or random; same answers stay together). tier is the answer's own value, points is what was awarded.
     During reveal, players[].score ALREADY includes this round, so animate from score-points to score.
     examples = up to 5 answers nobody gave, across tiers.
  challenges:[{id,playerId,text,yes,no,result:null|true|false}],  (vote phase, and results shown in next phase's `lastVote`)
  lastVote: null | [{playerId,text,result,points}],   (present during the intro/final right after a vote, for a brief notice)
  final: null | {standings:[{id,place,score}], awards:[{id,title,detail}], best:{id,answer,tier,prompt}|null},
  you: (phones only) {id,isHost,locked:null|{text,ms},rejected:null|lastRejectedText,canChallenge,challenged,votes:{challengeId:true|false},active} }
score*10 = depth in metres.

Phase lengths: intro 4.5 s · answer = settings.seconds (ends early once every connected active player has locked) · reveal 5 s + 1.6 s per result (max 24 s) ·
vote 15 s (only if someone challenged; ends when all eligible have voted) · final stays until host acts.
A successful challenge awards 30 points.
Clash settings: fastest = "Fastest gets it all" (others 0) DEFAULT · half = "Split: half each" · zero = "Everyone cancels out" · none = "No penalty".
