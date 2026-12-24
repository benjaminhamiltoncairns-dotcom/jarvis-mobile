# J.A.R.V.I.S. Lite (iPhone)

Ben's assistant as an iPhone home-screen app. It runs entirely on the phone and talks only to OpenAI: no server,
no laptop, no extra accounts. Hosted free on GitHub Pages; every merge to `main` publishes a new version.

**Open it:** https://benjaminhamiltoncairns-dotcom.github.io/jarvis-mobile/

## Install on the iPhone (once)

1. Open the link above in **Safari**.
2. Tap **Share › Add to Home Screen**, then open JARVIS from the home screen (not from Safari).
3. Paste your OpenAI API key and choose a PIN. Allow the microphone when you first tap the round Talk button.

Updates arrive by themselves: JARVIS fetches every file fresh and reloads on the lock screen when a new version arrives (or says so if you are mid-way through something; then close and reopen it).

## What it does

- **The JARVIS core, like the laptop**: no chat transcript. Tap the core to talk, tap again to hang up (it also hangs up
  after 3 quiet minutes). It changes colour with its state (cyan ready, green listening, amber thinking) and pulses
  with your voice and its own. Cards, pictures, music and reminders open as panels over it ("close the panels").
- **Thinking depth**: say "think hard about …" or "take your time …" (or the live voice decides) for a deeper, slower
  answer (high effort); "quick, …" for a fast one. While it thinks, the label under the core shows the step it is on
  ("COMPARING TARIFFS") and its web searches.
- **Typing** is still there behind the keyboard button; answers are spoken, with a panel when there's something to see.
- **Web search**: answers search the web when needed (Settings › Search the web). "Search for …" also opens a panel of
  results to tap (the pages OpenAI's web search cited).
- **Pictures**: "show me a picture of …" makes an AI-generated picture (OpenAI image model, about a cent).
- **Offline and free**: maths and unit conversions, timers, reminders, "what do you remember about me".
- **Reminders** chime while JARVIS is open. Each one has **Add to iPhone Calendar** so it alerts even when JARVIS is closed.
- **Memory and persona** live on the phone (Settings › Memory / Character).
- **Same character as the laptop**: Settings › From your laptop › *Load files from the laptop* reads `persona.txt`,
  `voice.txt`, `memory.txt` and any other notes (such as a family file) picked in the Files app, e.g. from OneDrive.
  Memory notes are merged; other files become background JARVIS knows about you. *Save memory.txt for the laptop*
  gives back a file with the phone's notes to put in `Documents\Jarvis`. Files with key, password or token in their
  name, or holding a key, password or account number, are skipped.
- **Music**: "play Mr Brightside" or "put on some jazz" (typed or in live voice) shows a Play button that opens the
  exact video in the YouTube app (found with a quick web search, about a cent). iPhone web apps can't start playback
  in another app by themselves, so it's one tap. Offline or at the spend limit, the button opens YouTube's results.
- **Kinday (family calendar)**: "what's on my calendar", "what's on tomorrow", "what's on my calendar on Friday";
  live voice can add events (it reads them back and waits for your yes). Reads include calendars you've hidden in
  Kinday. Settings › KINDAY: the Kinday address and your Jarvis key (`kdy_…`, from Kinday › Settings › Jarvis assistant).
- **Questions about anyone's calendar**, typed or spoken: "when is Priya next working?", "is Sam free on Saturday?".
  JARVIS reads Kinday (or your work Outlook) itself, up to a month ahead, and answers. Read only.
- **Work Outlook**: "what's on my work calendar tomorrow", "what meetings do I have", "what's my next meeting", "check
  my email", "search my email for …", "emails from …", "read email 2", "what groups am I in"; live voice can also add
  calendar events and **draft emails**. A draft opens as a panel (outside addresses marked EXTERNAL) with SEND, SAVE TO
  DRAFTS and DISCARD. It is sent only when you tap SEND, type "send it", or say "send it" in live voice (JARVIS checks
  your own transcribed words, not the AI's). Your **signature** (Settings › OUTLOOK, plain text) is added to every draft:
  Microsoft never adds the Outlook signature to mail sent through Graph and can't read it.
- **Laptop alerts**: when the laptop JARVIS is asked to "watch the room", this iPhone gets a notification if something
  moves, even with JARVIS closed. Pair once: Settings › LAPTOP ALERTS › *Make a pairing code*, then paste it into the laptop's
  Model Lab › JARVIS NOTICES. Needs iOS 16.4 or later and JARVIS on the home screen. The alert goes from the laptop
  through Apple, encrypted so only this phone can read it; no server or account.
- **Spending limits** (daily and monthly, estimates): AI answers pause at 100%; local commands keep working.

## Privacy and security

- The OpenAI key is encrypted on the phone with your PIN (PBKDF2-SHA256 → AES-GCM) and only ever sent to
  `api.openai.com`. JARVIS locks after 15 minutes in the background; wrong PINs add a growing wait.
- The page's Content Security Policy only allows connections to OpenAI, Microsoft sign-in and Graph
  (`login.microsoftonline.com`, `graph.microsoft.com`) and the Kinday address in `js/kinday.js`. Nothing is sent to
  GitHub or anywhere else.
- The Microsoft sign-in (refresh token) and the Kinday key are sealed with the same PIN as the OpenAI key, sent only to
  Microsoft and Kinday, and never logged. Emails and calendar text are treated as untrusted by the AI.
- Memory, laptop files, reminders and spend history stay in the phone's storage for this app. **Settings › Erase everything** removes them.
- This repo is public and contains code only: never commit keys, notes or personal files.

## Limits (web app on iOS)

- No background listening ("Hey Jarvis"): open the app to talk.
- Reminders only ring while the app is open; use Add to iPhone Calendar for anything important.
- Web pages open in Safari instead of in panels.
- The phone and the laptop JARVIS keep separate memory and settings.
- Outlook: Microsoft keeps a phone web app signed in for 24 hours at most, so it needs renewing about
  once a day. When it is due, the PIN screen offers **Renew Outlook's daily sign-in first**: usually one tap, because
  Microsoft remembers you. Enter your PIN straight after (Microsoft allows about a minute). If it runs out while you are
  using JARVIS, a Sign in button opens on screen.
- Kinday: only the address in `js/kinday.js` (and Kinday's own allow-list) works; a new address needs an app update.

## Outlook setup (once, about 3 minutes; uses the laptop's Entra app)

1. https://entra.microsoft.com › App registrations › **JARVIS** › **Authentication** › **Add a platform** ›
   **Single-page application**. Redirect URI: `https://benjaminhamiltoncairns-dotcom.github.io/jarvis-mobile/`
   (Settings › OUTLOOK on the phone shows the exact address). **Configure**. Keep the laptop's `http://localhost` entry.
2. Nothing else changes in Entra: same permissions and admin consent as the laptop.
3. On the phone: Settings › OUTLOOK: the same **Application (client) ID** and **tenant** (e.g. `revobase.com`) as in the
   laptop's Model Lab, optional shared mailboxes and your signature, then **Sign in to Outlook**. Microsoft's sign-in
   opens; afterwards JARVIS asks for your PIN and says "Connected to Outlook".

## One-time GitHub setting

Repo **Settings › Pages › Build and deployment › Source: GitHub Actions**. After that, each merge to `main` runs the
tests and publishes the site.

## Development

```
npm test                      # unit tests (Node 22)
node tests/browser-check.mjs  # iPhone-sized end-to-end check with OpenAI mocked (needs Playwright)
npm run serve                 # http://localhost:8080
```
