# Rules for AI assistants working on this repo

- **Public repo:** code only. Never commit API keys, tokens, Ben's notes, persona text from his laptop, or any personal data.
- **No server:** the app is static (GitHub Pages). The only network destination is `https://api.openai.com` (keep the CSP in index.html).
- **The OpenAI key** lives only in the phone's storage, encrypted with the PIN (js/vault.js). Never log it, never send it anywhere but api.openai.com, never weaken the PIN lock.
- Shared logic with the desktop JARVIS (Jarvis_2.0): js/calc.js and js/reminders.js are copies of ui/js/calc.js and ui/js/reminders.js; keep them in step.
- **Every release:** bump the version in package.json, js/app.js and sw.js together (tests/version.test.mjs checks), and add any new js file to the sw.js cache list.
- Before pushing: `npm test` and `node tests/browser-check.mjs` must pass.
- Work on a branch and open a pull request; don't push to `main`.
