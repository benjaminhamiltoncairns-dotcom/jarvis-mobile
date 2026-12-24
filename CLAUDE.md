# Rules for AI assistants working on this repo

- **Public repo:** code only. Never commit API keys, tokens, Ben's notes, persona text from his laptop, or any personal data.
- **No server:** the app is static (GitHub Pages). The only network destinations are `https://api.openai.com`, Microsoft sign-in and Graph (`https://login.microsoftonline.com`, `https://graph.microsoft.com`, for Ben's Outlook) and the Kinday address in js/kinday.js `KINDAY_ORIGINS`. Keep the CSP in index.html exactly that (tests/work.test.mjs checks).
- **The OpenAI key** lives only in the phone's storage, encrypted with the PIN (js/vault.js). Never log it, never send it anywhere but api.openai.com, never weaken the PIN lock. The Microsoft refresh token and the Kinday `kdy_` key are secrets too: sealed with the PIN (`vault.putSecret`), sent only to Microsoft / Kinday.
- **Laptop alerts** (js/alerts.js, sw.js `push`): Web Push from the laptop JARVIS through Apple. The phone makes no network call of its own for it (iOS does), so the CSP is unchanged. The pairing code is a secret: shown once, never stored or logged. Every push must show a notification.
- **Email sending:** only from a draft shown on screen, after Ben's own SEND tap, typed "send it", or a send_email call his own speech transcript confirms (js/work.js). Never let the AI send, delete or forward mail, or add attendees. Kinday is read and add only.
- Shared logic with the desktop JARVIS (Jarvis_2.0): js/calc.js, js/reminders.js, js/outlook.js and js/notes.js are copies of ui/js/calc.js, ui/js/reminders.js, ui/js/outlook.js and ui/js/notes.js (tests/notes.test.mjs compares notes.js when both repos sit side by side); js/graph.js and js/kinday.js are ports of app/outlook.js and app/kinday.js. Keep them in step.
- **Every release:** bump the version in package.json, js/app.js and sw.js together (tests/version.test.mjs checks), and add any new js file to the sw.js cache list.
- Before pushing: `npm test` and `node tests/browser-check.mjs` must pass.
- Work on a branch and open a pull request; don't push to `main`.
