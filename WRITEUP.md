# Write-up: Agora RTC + STT + AI meeting notes

Repository: https://github.com/JuanFerrxr/agora-stt-demo · Demo video: _https://youtu.be/9IsZwW61PsQ_

## Overall implementation approach

I built a small web app with a **React + Vite** client and a **Node + Express** server. I chose the web because it is the fastest platform to test (two browser windows, or a laptop and a phone) and the easiest to record.

1. **Video call:** the client uses `agora-rtc-sdk-ng`. It joins with a token that the server generates with `agora-token` (`buildTokenWithUid`), so the App Certificate never reaches the browser. The client renews the token on `token-privilege-will-expire`. A pre-join screen (camera preview, mic meter, device pickers) lets you start with the mic or camera off. In the call there are floating controls over the video, active-speaker highlighting, join and leave notifications, a timer, Meet's keyboard shortcuts, and a full-screen mode with a translucent live-transcript overlay. The call layout works like Meet: you fill the screen while you are alone, and when someone joins they take the main view and you move to a small picture-in-picture.
2. **Transcript:** the server starts an **Agora Real-Time STT 7.x** agent through the REST API (`/join`, with Basic auth, `pubBotUid` and `pubBotToken`) and stops it on leave. It also stops when the tab closes (`sendBeacon`), when the server shuts down, and after `maxIdleTime` of silence, because STT bills idle time. The bot pushes results into the channel as Protobuf data-stream messages. The client decodes them with `protobufjs` and shows interim and final text per speaker.
3. **Meeting notes:** the server sends the final transcript to an LLM with a strict JSON schema and validates the answer with Zod. The result has a summary, key points, decisions, action items (owner and due date) and open questions. Providers go in a chain: **Gemini → Groq → an offline extractive summarizer**, so the feature never fails outright.
4. **Failure handling, modeled on conventional meeting apps:** token renewal and clear token errors; permission and device problems caught on the pre-join screen (you still join with what works); device unplugged mid-call; autoplay blocked; a reconnecting overlay, offline detection and a poor-connection indicator; peer timeouts; Agora STT errors (the `reason` field) and agent status polling.
5. **Tests:** 22 automated tests. The API tests run against a fake Agora STT server and fake models, so they check the REST body, the provider fallbacks and the Protobuf decoding without spending free minutes.

## AI tools used

- **Claude (Anthropic, Claude desktop app):** read and cross-checked the Agora docs, planned the architecture, wrote most of the code and tests, and reviewed decisions. I drove it in short iterations: I ran each step for real, reported what I saw, and asked for fixes.
- **`CLAUDE.md`** in the repo holds the project rules I gave the agent: STT 7.x only, secrets only in `server/.env`, Protobuf with `keepCase`, stop STT on leave.
- **Gemini and Groq** are the models inside the app that write the notes.

## Representative prompts (translated from Spanish)

1. "Did you check every documentation link in the exercise? Which one explains how the transcript reaches the client?"
2. "I only have the Agora console project, the App ID and the primary certificate. You build it, I test it. Use Gemini's free tier for the summary."
3. "Audio, video and the live transcript work very well, but generating the notes fails with: Gemini 503, this model is experiencing high demand."
4. "What if I build my own LLM, or use LLM tools to write the summary logic?" (This led to the offline extractive fallback.)
5. "The offline notes didn't convince me and Gemini failed again. Isn't there another way?" (This led to Groq as a second provider.)
6. "Make it look like Meet: when I'm alone my camera is big; when someone joins, they get the big view and mine shrinks, like FaceTime. Let me choose mic and camera on or off before joining."
7. "Put the audio, video and hang-up controls floating over the video, and add a full-screen mode with a button to show or hide a small, semi-transparent transcript."
8. "Make the UI/UX and the failure cases as close as possible to a conventional calling platform." (This led to device pickers, a mic meter, join/leave notices, autoplay and device-unplug handling, offline and poor-network states.)

## Where AI helped

- **Learning Agora fast.** The STT quickstart does not say how results reach the client. The AI found the "Parse transcription data" page (Protobuf over the RTC data stream) and the 7.x `join` reference.
- **Speed.** A working server, client and test suite in one evening, then quick iterations on UI and failure cases.
- **Testing without spending minutes.** It wrote fakes for Agora STT and the models, so the request format was verified before the first real call.

## Where AI was wrong or incomplete, and how I corrected it

1. **Deprecated STT fields.** The first plan used `subBotUid` and `subBotToken`. The 7.x reference marks them as deprecated; only `pubBotUid` and `pubBotToken` are needed. Fixed from the API reference, and a test now asserts that `subBotUid` is not sent.
2. **Outdated sample.** The official `agora-rtt-server` sample uses the old v5/v6 flow (`acquire` → `builderToken`). I ignored it and followed the 7.x REST reference.
3. **Protobuf field names.** protobufjs converts `is_final` to `isFinal` by default, so every result looked non-final. A unit test with an encoded final message caught it. Fix: `keepCase: true`.
4. **Undocumented API.** The first idea broadcast display names with `sendStreamMessage`, which the Web SDK typings do not document. I used a small server-side name registry instead.
5. **Wrong layout assumption.** The transcript auto-scroll used `scrollIntoView`, which scrolled the whole page on phones and hid the video. I found it while testing on mobile; now only the transcript panel scrolls.
6. **"The server restarts on its own."** The AI said the dev server would pick up my new `GROQ_API_KEY` automatically. `node --watch` only watches source files; `.env` is read once at startup. The symptom was the error message: it listed only "Gemini: …", which meant Groq was never tried. Restarting the server fixed it, and the README now says so.
7. **Retries are not a fix for a shared free tier.** The first fix for Gemini's 503 was retries plus other Gemini models. When it failed again, the logs showed every model failing for the same reason (capacity and quota on the same free tier). The real fix was a second, independent provider.
8. **Phones and HTTPS.** The first phone test could not use the camera: browsers only allow `getUserMedia` on HTTPS or `localhost`. The AI had not flagged it. I added an HTTPS dev mode (`npm run dev:https`, self-signed) and documented the Windows firewall step I needed.

## Main technical issue: unreliable LLM on the free tier

**Symptom.** On the first real run, video, audio and the live transcript worked, but "Generate notes" failed with Gemini `503 UNAVAILABLE: This model is currently experiencing high demand`.

**Investigation.**

- The error came from Google, not from my code: it was the same request shape that passed the tests, and it failed again minutes later.
- I added per-model logging. It showed two different failures: `503` (capacity) and `429 RESOURCE_EXHAUSTED` (free-tier quota). The messages were misleading too: every failure was called "overloaded", and one fallback model returned `404` because the key cannot use it.
- Google's developer forum has many reports of free-tier 429 and 503 errors even far below the published limits. So retrying the same provider can never be a full fix.

**Resolution, in layers:**

1. Retry once with backoff, then try other Gemini models. A `404` is skipped without retrying, and non-transient errors such as an invalid key are not retried at all.
2. An offline extractive summarizer as a guaranteed last resort. It works, but the notes are clearly worse, because it quotes sentences instead of writing new ones.
3. A second, independent provider: **Groq** (`openai/gpt-oss-120b`, strict JSON schema). A Gemini outage no longer degrades the notes. `SUMMARY_PROVIDER=groq` puts it first.
4. Clearer errors: the UI shows which provider wrote the notes and why a fallback happened, and the error says whether Gemini failed on quota (429) or capacity (503). Model output that is too long is clamped instead of rejected.

**Verification.** Tests cover a fake model that answers 503, 429, 404, invalid JSON and over-long output, plus the Gemini → Groq → offline order. Tested for real: while Gemini kept failing, the notes came from Groq.

**What I would do in production:** a paid tier or provisioned capacity on one provider, with a second provider for failover, plus metrics on fallback rates.

## Bonus points: what I built for each

### Clear UI/UX, modeled on Meet and FaceTime

- **Pre-join screen:** camera preview, a live mic level meter, microphone and camera pickers, and on/off toggles that are remembered for the next visit.
- **Call layout:** you fill the screen while you are alone. When someone joins, they take the main view and you move to a picture-in-picture. Three or four people show as a grid.
- **Floating controls over the video:** mic, camera, transcription (CC), full screen and hang up, with tooltips and Meet's shortcuts (Ctrl/⌘+D and Ctrl/⌘+E). Red means off, blue means active.
- **Full screen:** a translucent transcript overlay you can show or hide. The controls fade out after a few seconds without mouse movement. Meeting notes stay in the normal view so they never cover the call.
- **Awareness:** active-speaker highlight from audio levels, "Ana joined / left" notices, a call timer and participant count, a connection pill, and an **Invite** button that copies a link with the channel filled in.
- **Polish:** light and dark themes, a phone layout, and every state has text that explains it ("Waiting for others to join", "Listening…", "Transcription is off").

### Failure handling

| Failure | How it is detected | What the user sees |
|---|---|---|
| Invalid token or wrong App ID/Certificate | Agora join error | "Agora rejected the token. Check AGORA_APP_ID and AGORA_APP_CERTIFICATE…" |
| Token about to expire | `token-privilege-will-expire` | Nothing: the token renews silently |
| Token expired | `token-privilege-did-expire` | "Your session token expired. Leave and join again." |
| Camera or mic permission denied | Track creation error `PERMISSION_DENIED` | Shown on the pre-join screen; you can still join with what works |
| Device missing or used by another app | `DEVICE_NOT_FOUND`, `NOT_READABLE` | "Camera is being used by another app. You joined with audio only." |
| Device unplugged mid-call | `AgoraRTC.onMicrophoneChanged` / `onCameraChanged` | "Your microphone (…) was disconnected." |
| Browser blocks autoplay | `AgoraRTC.onAutoplayFailed` | A "Click to hear the others" button |
| Connection lost | `connection-state-change` → `RECONNECTING` | A "Reconnecting…" overlay on the video; the controls still work |
| Browser offline | `offline` / `online` events | "Offline" pill and overlay, "Back online" notice |
| Poor network | `network-quality` ≥ 4 | "Poor connection" pill |
| A peer drops | `user-left` with `ServerTimeOut` | "Ana lost their connection." |
| Agora unreachable when joining | 20 s timeout | "Network problem while joining…" |
| App server not running | `fetch` fails | "Cannot reach the app server. Make sure npm run dev is running." |
| STT agent fails or idles out | Status polling every 8 s, Agora `reason` | The CC button and the transcript status update, with the reason |
| LLM down, quota or bad output | Error per provider | Next provider in the chain; the UI says which one wrote the notes and why |

### Well-structured meeting notes

The notes always have the same shape, enforced twice: by the LLM's JSON schema (strict mode on Groq) and by Zod on the server, so the UI never receives malformed notes.

```json
{
  "title": "Demo release plan",
  "summary": "Juan and Ana agreed to ship the demo on Friday...",
  "key_points": ["The live transcript works on laptop and phone"],
  "decisions": ["Ship the demo on Friday"],
  "action_items": [{ "owner": "Juan", "task": "Record the demo video", "due": "tonight" }],
  "open_questions": ["Should we add Spanish transcription later?"]
}
```

(Illustrative example of the shape.) Owners must be speaker names from the transcript or `null`, so the model cannot invent people. Due dates are filled only when someone said one. The notes are written in the language of the call, and they can be copied or downloaded as Markdown. The UI shows which provider wrote them.

## Engineering tradeoffs

- **Web + Node** instead of native mobile: faster to build and test. A phone can still join through an HTTPS dev mode (`npm run dev:https`).
- **Protobuf** instead of the STT JSON option: JSON arrives gzip-compressed, while Protobuf is the default and needs one small library.
- **Explicit "Start transcription" button** instead of auto-start: STT bills per minute, including idle time.
- **Transcript kept in the browser:** simplest for a demo, but it is lost on refresh. Production would store it.
- **Two LLM providers + offline fallback:** one more optional key to configure, but the notes keep LLM quality when one provider is down.
- **In-memory state** (agents, names): fine for a demo, but it does not survive restarts or scale to several servers.
- **STT started from the server**, not the browser: the REST API needs the Customer Secret, which must never reach a client. The cost is one more hop.
- **Polling the STT agent status every 8 s** instead of webhooks: no public URL is needed to run the demo locally, at the cost of a few seconds of delay in noticing a failed agent.
- **Active speaker from track volume, polled every 300 ms**, instead of Agora's `volume-indicator` event, which fires every 2 s: the highlight follows the conversation closely enough to feel live.
- **Name registry on the server** instead of Agora RTM: one small endpoint instead of a second Agora product. It is in memory, so it resets with the server.
- **Groq's `openai/gpt-oss-120b` in strict JSON-schema mode** as the second provider: it guarantees the notes' shape, but strict mode needs every field to be required, so optional fields are nullable.
- **Self-signed HTTPS for the phone:** zero setup and works offline on the LAN, but the phone shows a certificate warning once. A tunnel or a real certificate would remove it.
- **CSS full-screen fallback:** iPhone Safari does not allow element full screen, so the app falls back to a fixed full-window layout that looks almost the same.

Agora usage while building and testing: _(fill in from the Agora console: RTC minutes and STT minutes)_.
