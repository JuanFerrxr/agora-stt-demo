import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeStt, encodeSttForTest } from '../src/sttProto.js';

test('interim transcription', () => {
  const m = decodeStt(encodeSttForTest({ uid: 1234, data_type: 'transcribe', words: [{ text: 'hello every', is_final: false }] }));
  assert.equal(m.speakerUid, '1234');
  assert.equal(m.text, 'hello every');
  assert.equal(m.isFinal, false);
});

test('final transcription keeps the sentence time', () => {
  const m = decodeStt(encodeSttForTest({ uid: 99, time: 1765000000000, data_type: 'transcribe', words: [{ text: 'Hello everyone.', is_final: true }] }));
  assert.equal(m.isFinal, true);
  assert.equal(m.time, 1765000000000);
});

test('translations and empty messages are ignored', () => {
  assert.equal(decodeStt(encodeSttForTest({ uid: 1, data_type: 'translate', trans: [{ lang: 'es-ES', texts: ['hola'], is_final: true }] })), null);
  assert.equal(decodeStt(encodeSttForTest({ uid: 1, data_type: 'transcribe', words: [] })), null);
});

test('multi-word final sentence and translation filter use the snake_case field names', () => {
  const m = decodeStt(encodeSttForTest({ uid: 5, data_type: 'transcribe', words: [{ text: 'Ship it ', is_final: true }, { text: 'on Tuesday.', is_final: true }] }));
  assert.equal(m.text, 'Ship it on Tuesday.');
  assert.equal(m.isFinal, true);
  assert.equal(decodeStt(encodeSttForTest({ uid: 1, data_type: 'translate', words: [{ text: 'hola', is_final: true }] })), null);
});
