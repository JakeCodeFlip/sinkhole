# SINKHOLE

A rare-answer party game. One TV, everybody's phones. Name something that fits the prompt. The rarer your answer, the deeper you fall.

## Put it online for free (about 10 minutes, once)

You need a free GitHub account and a free Render account.

1. **Unzip** the download. You should see a folder with `server.js`, `package.json` and more inside.
2. **Put it on GitHub.** Sign in at github.com, press **+** then **New repository**, name it `sinkhole`, and press **Create repository**.
   On the next page choose **uploading an existing file**. Open the unzipped folder, select everything *inside* it, drag it in, wait for the upload, then press **Commit changes**.
   `server.js` must be at the top level of the repository, not inside another folder.
3. **Host it on Render.** Sign up at render.com with your GitHub account. Press **New**, then **Web Service**, and pick your `sinkhole` repository.
   - Language: **Node**
   - Build command: `npm install --omit=dev`
   - Start command: `npm start`
   - Instance type: **Free**

   Press **Deploy** and wait for "Live". Your address looks like `https://sinkhole-xxxx.onrender.com`.

## Play

1. On the Xbox, open **Microsoft Edge** and go to `https://YOUR-ADDRESS.onrender.com/tv`. Add it to favourites.
2. Press the big button. A room code and QR code appear.
3. Everyone scans the QR code (or opens your address and types the code).
4. The first person to join is the host. They, or the Xbox controller, can change settings and start.

Free hosting falls asleep after 15 quiet minutes, so the first visit of the night can take about a minute to load. It stays awake while you play.
If the server restarts, open rooms are lost; just make a new one.

## Try it on your own computer first

Install Node.js 20 or newer, open a terminal in this folder, then:

    npm install
    npm start

TV: http://localhost:3000/tv. Phones on the same Wi-Fi: use your computer's network address instead of `localhost`.

## Rules

- 7 prompts, 25 seconds each. Wrong answers don't cost you anything; keep trying until time runs out.
- Spelling is forgiving. If the game corrects you, submit again to confirm.
- Every point is 10 metres: Topsoil 10, Fool's Gold 15 (feels clever, but isn't), Limestone 30, Crystal 60, Deep Vein 85, Motherlode 100.
- Same answer as someone else? By default the fastest gets full points and the rest get nothing. In the lobby you can switch to half each, everyone cancels out, or no penalty.
- Rejected answer that should count? Press the challenge button on your phone and the room votes. Win and it's worth 30.

## Change the questions

They live in `data/prompts/`. Each answer is `"Shown name|other spelling|nickname"`, listed under its points. Run `npm run check` after editing.

## Tests

    npm install && npm test
