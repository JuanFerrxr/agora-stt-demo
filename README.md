# Meeting Notes: Agora RTC + Real-Time STT + AI summary

**Demo video:** _(https://youtu.be/9IsZwW61PsQ)_ · **Write-up:** [WRITEUP.md](WRITEUP.md)

A small web app that runs a video call with the **Agora Web SDK**, transcribes it live with **Agora Real-Time Speech-to-Text (7.x)**, and turns the transcript into structured **meeting notes** (summary, key points, decisions, action items, open questions) with an LLM: **Gemini**, with **Groq** as a second provider. If both are unavailable, an offline extractive summarizer still produces the notes.

```
Browser (React + Vite)                         Server (Node + Express)
├─ agora-rtc-sdk-ng: join / publish / leave    ├─ GET  /api/token          RTC token (agora-token, App Certificate)
├─ "stream-message" ← STT bot (Protobuf)       ├─ POST /api/stt/start      Agora STT REST: /join (Basic auth)
├─ live transcript (interim + final)           ├─ GET  /api/stt/status     Agora STT REST: /agents/{id}
└─ "Generate notes" ───────────────────────────├─ POST /api/stt/stop       Agora STT REST: /agents/{id}/leave
                                               └─ POST /api/summary        Gemini → Groq → offline (JSON schema + Zod)
```

All secrets (App Certificate, RESTful Customer ID/Secret, Gemini and Groq keys) stay on the server. The browser only receives the App ID, which is public by design, and short-lived tokens.

## Exercise checklist

| Requirement | Where |
|---|---|
| Join and leave a video call (Agora RTC SDK) | `web/src/useCall.js` (`agora-rtc-sdk-ng`), tokens from `server/src/token.js` |
| Display the call transcript (Agora STT) | `server/src/stt.js` (STT 7.x REST), `web/src/sttProto.js` (Protobuf decoding), transcript panel and full-screen overlay |
| Generate a meeting summary from the transcript | `server/src/summary.js` (Gemini → Groq → offline), notes panel |
| Clear UI/UX | Pre-join screen, Meet-style call layout, floating controls, full screen, light/dark, phone layout |
| Failure handling (token, permission, device, network) | See "What works → Failure handling" below and the table in [WRITEUP.md](WRITEUP.md) |
| Structured notes | Summary, key points, decisions, action items (owner, due), open questions |
| Tradeoffs | [WRITEUP.md](WRITEUP.md#engineering-tradeoffs) |

## Run it

Requirements: Node 20+, an Agora project with **App Certificate** enabled and **Real-Time STT** activated, Agora **RESTful API** credentials, and a **Gemini API key** and/or a **Groq API key** (both have free tiers; with neither, the notes use the offline summarizer).

```bash
npm run setup                       # installs root, server and web
cp server/.env.example server/.env  # then fill it in (Windows: copy server\.env.example server\.env)
npm run dev                         # server on :3001, web on :5173
```

1. Open http://localhost:5173, enter your name and a channel (default `demo`) and **Join call**.
2. Join the same channel from a second browser, an incognito window or a phone (see below). **Invite**, above the video, copies a URL with the channel already filled in.
3. Press the **CC** button in the floating controls to start transcription, and talk. Grey italic text is interim; it turns into a final line with the speaker and a timestamp. The full-screen button shows the call with a translucent transcript overlay.
4. Press **Generate notes**, during the call or after leaving. Then copy them or download them as Markdown.

Tests (22, no credentials needed; Agora STT and the LLMs are faked): `npm test`.

### Join from a phone

Browsers only allow the camera and microphone on HTTPS (or `localhost`), so a phone needs the HTTPS dev mode:

```bash
npm run dev:https                   # same as dev, with a self-signed certificate
```

Open the `Network:` URL that Vite prints (for example `https://192.168.1.20:5173`) on a phone connected to the same Wi-Fi and accept the certificate warning. The layout adapts to small screens. On Windows, allow Node through the firewall the first time it asks.

## Project structure

```
server/
  src/config.js     env vars (secrets only here)
  src/token.js      RTC tokens with agora-token (buildTokenWithUid)
  src/stt.js        Agora STT 7.x REST client: start / query / stop, one agent per channel
  src/summary.js    provider chain: Gemini (retries, model fallback) → Groq → offline; JSON schema + Zod
  src/extractive.js offline extractive summarizer (no model, English and Spanish)
  src/app.js        Express routes and error handling
  test/api.test.js  fake Agora STT server + fake model
web/
  src/useCall.js    Agora client, devices, remote users, connection state, STT agent, transcript
  src/sttProto.js   Protobuf schema of the STT messages + decoder (protobufjs)
  src/App.jsx       UI: pre-join screen, call view, controls, transcript, notes
  src/icons.jsx     inline SVG icons
  src/api.js        calls to the server (+ sendBeacon to stop STT when the tab closes)
  src/notes.js      notes → Markdown
  test/stt.test.js  decoding tests
WRITEUP.md          write-up: approach, AI usage, main technical issue, tradeoffs
CLAUDE.md           rules given to the AI coding agent
```

## How the notes are generated

1. **Gemini** (`GEMINI_MODEL`, default `gemini-3.8-flash`) gets the transcript and a JSON schema and returns structured notes. The result is validated with Zod before it reaches the browser.
2. On `503`/`429` the server retries once, then tries `GEMINI_FALLBACK_MODELS` in order. A model that does not exist on the key is skipped.
3. If Gemini still fails, **Groq** (`GROQ_MODEL`, default `openai/gpt-oss-120b`, strict JSON schema) writes the notes. It is a different provider, so a Gemini outage or free-tier limit does not affect it. `SUMMARY_PROVIDER=groq` puts Groq first.
4. If every model fails, or the output is invalid, an **offline extractive summarizer** (`server/src/extractive.js`) builds the same notes shape: it scores sentences by word frequency and finds decisions ("we decided", "acordamos"), action items ("I will…", "we need to…", with owner and due date) and questions with patterns. It is less fluent than an LLM, but instant, free and always available. The UI shows which one wrote the notes.

Set `SUMMARY_PROVIDER=extractive` to skip the LLMs entirely (useful for testing the fallback or running without a key).

## How the transcript works

- The server starts an STT agent with `POST /api/speech-to-text/v1/projects/{appId}/join`. It sends `languages`, `maxIdleTime`, `rtcConfig.channelName`, `rtcConfig.pubBotUid` and `rtcConfig.pubBotToken`. The bot needs its own RTC token because the project uses an App Certificate.
- The bot joins the channel, listens to every publisher and pushes results as **data-stream messages** in **Protobuf** (`Agora.SpeechToText.Text`). Each message carries the speaker's `uid`, `words[].text` and `words[].is_final`.
- The browser listens to `client.on("stream-message")`, keeps only messages from the bot uid, and decodes them with `protobufjs`. Interim text is shown per speaker until a final result replaces it.
- Display names: the transcript only has uids, so each client registers its name with the server when it gets its token, and the UI maps uid → name.

## What works

- A pre-join screen like Meet's: camera preview, a mic level meter, microphone and camera pickers, and mic/camera on or off before you join.
- Call UI like a conventional meeting app: active-speaker highlight (from audio levels), "Ana joined / left" notifications, a call timer, floating icon controls over the video with Meet's shortcuts (Ctrl/⌘+D mic, Ctrl/⌘+E camera), an **Invite** link, and a **full-screen** mode with a translucent transcript overlay you can show or hide (meeting notes stay in the normal view).
- Join and leave a call; mute and unmute the mic and camera; see and hear remote participants. Like Meet or FaceTime, you fill the screen while you are alone; when someone joins they take the main view and you move to a small picture-in-picture. The STT bot is hidden.
- Start and stop Agora STT from the UI. A live transcript shows the speaker, interim and final text, and timestamps.
- Meeting notes from the transcript: summary, key points, decisions, action items with owner and due date, and open questions. Copy or download them as Markdown.
- Responsive layout for phones, and light and dark themes (follows the system setting, with a toggle in the top bar).
- Failure handling:
  - **Tokens:** an invalid token gets a clear message; the token renews automatically on `token-privilege-will-expire`; an expired session tells you to rejoin.
  - **Permissions and devices:** a denied, missing or busy mic or camera is detected on the pre-join screen; you still join with what works and see why. Unplugging the mic or camera mid-call shows a notice. If the browser blocks autoplay, a "Click to hear the others" button appears.
  - **Network:** a "Reconnecting…" overlay on the video, an "Offline" state when the browser loses internet, a "Poor connection" pill from Agora's network-quality events, "X lost their connection" when a peer times out, joining gives up after 20 s, and a clear message if the app server is not running.
  - **STT:** Agora's error `reason` is shown; the agent status is polled, so an idle timeout or `FAILED` is visible; a double click never starts two agents.
  - **Summary:** a transcript that is too short is rejected without calling the model. If Gemini answers 503/429 it retries and tries fallback models, then Groq; if every LLM fails, the server builds the notes with the offline summarizer. The UI says which provider wrote the notes and why.
- Cost safety: STT stops on **Leave**, when the tab closes (`sendBeacon`), when the server stops (Ctrl+C), and after `maxIdleTime` seconds of silence.

## Not done yet / next steps

- Transcripts and agents live in memory. A real app would store them, for example in Postgres, and survive restarts.
- Names come from a small in-memory registry. Agora RTM or a user database would be the proper way.
- Only one transcription language at a time (`AGORA_STT_LANGUAGE`). Agora STT supports up to 4, plus translation.
- No authentication: anyone with the URL can join a channel. Production needs users, and channel tokens tied to them.
- A rolling summary during long calls, and a summary per speaker.
- Deploying with a real certificate so phones can join from outside the local network (today: self-signed HTTPS on the LAN).
- Device switching during the call (today the pickers are on the pre-join screen).
- Screen sharing, chat and a participant list, which conventional meeting apps have.
- Agora STT webhooks or RTM instead of polling the agent status every 8 s.
- Persisted notes and a history of past calls.
