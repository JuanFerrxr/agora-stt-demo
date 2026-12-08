# Agora RTC + STT + AI summary demo (take-home)

Stack: React + Vite in `web/`, Node + Express in `server/`, plain JavaScript (ESM). `npm run dev` starts both; `npm test` runs both test suites.

Rules:
- Video: `agora-rtc-sdk-ng` (not the old `agora-rtc-sdk`).
- Secrets (App Certificate, RESTful Customer ID/Secret, Gemini key) live only in `server/.env`. Never in `web/` or in git.
- Agora STT is **7.x**: `POST https://api.agora.io/api/speech-to-text/v1/projects/{appId}/join` with Basic auth, `rtcConfig.channelName`, `rtcConfig.pubBotUid` (string) and `rtcConfig.pubBotToken` (RTC token for that uid). `subBotUid`/`subBotToken` are deprecated. Do NOT use the v5/v6 `acquire`/`builderToken` flow or the `agora-rtt-server` sample.
- Transcripts arrive through `client.on("stream-message")` as Protobuf `Agora.SpeechToText.Text`; filter by the bot uid. Decode with protobufjs using `keepCase: true`.
- Stop STT on leave; keep `maxIdleTime` short: Agora bills idle time.
- Before using an Agora endpoint or field, check the official docs and say which page it comes from:
  - join: https://docs.agora.io/en/api-reference/api-ref/speech-to-text/join.md
  - parse data: https://docs.agora.io/en/realtime-media/speech-to-text/build/process-transcription-data/parse-data.md
- Small steps; after each one, say how to test it. Log notable prompts and AI mistakes in NOTES.md.
