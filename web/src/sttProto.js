import protobuf from 'protobufjs';

// Schema from https://docs.agora.io/en/realtime-media/speech-to-text/build/process-transcription-data/parse-data
const PROTO = `
syntax = "proto3";
package Agora.SpeechToText;
message Text {
  int64 uid = 4;
  int64 time = 6;
  repeated Word words = 10;
  int32 duration_ms = 12;
  string data_type = 13;
  repeated Translation trans = 14;
  string culture = 15;
  int64 text_ts = 16;
  OriginalTranscript original_transcript = 18;
  int64 sentence_id = 19;
}
message Word {
  string text = 1;
  bool is_final = 4;
}
message Translation {
  bool is_final = 1;
  string lang = 2;
  repeated string texts = 3;
}
message OriginalTranscript {
  string culture = 1;
  repeated Word words = 2;
}
`;

const TextMsg = protobuf.parse(PROTO, { keepCase: true }).root.lookupType('Agora.SpeechToText.Text');

export function decodeStt(payload) {
  const msg = TextMsg.toObject(TextMsg.decode(payload), { longs: String, defaults: true });
  if (msg.data_type && msg.data_type !== 'transcribe') return null;
  const words = msg.words ?? [];
  const text = words.map((w) => w.text).join('').trim();
  if (!text) return null;
  return {
    speakerUid: String(msg.uid),
    text,
    isFinal: words.length > 0 && words.every((w) => w.is_final),
    time: msg.time && msg.time !== '0' ? Number(msg.time) : Date.now(),
    sentenceId: String(msg.sentence_id ?? ''),
  };
}

export function encodeSttForTest(obj) {
  return TextMsg.encode(TextMsg.fromObject(obj)).finish();
}
