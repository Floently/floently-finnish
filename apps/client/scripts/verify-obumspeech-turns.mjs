// Run from apps/client with Node and the project's existing TypeScript dev dependency.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

let token = 'test-session';
let enabled = '1';
const revoked = [], calls = [], plays = [];
let hold, respond, legacy = 0;
const session = {
  async stopManagedPlayback() {},
  async playManaged(source, handlers) {
    plays.push({ source, handlers });
    handlers.onStart?.();
    return true;
  },
};
const modules = {
  'react-native': { Platform: { OS: 'web' } },
  '@core/api/apiConfig': { resolveApiUrl: path => 'https://test.invalid' + path },
  '@core/api/apiClient': { getAuthToken: () => token },
  '@core/api/deviceIdentity': { getClientDeviceHeaders: async () => ({ 'X-Device': 'test' }) },
  '@core/api/voice': { requestVoiceTts: async () => { legacy++; return { url: 'legacy' }; } },
  '../../shared/services/audioSession': { audioSession: session },
};

function load(path) {
  const src = readFileSync(new URL('../features/' + path + '.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText;
  const exports = {};
  const run = new Function('exports', 'require', 'process', 'URL', 'fetch', js);
  run(exports, id => id.endsWith('.wav') ? 1 : modules[id],
    { env: { get EXPO_PUBLIC_OBUMSPEECH_ENABLED() { return enabled; } } },
    class extends URL { static createObjectURL() { return 'blob:' + calls.length; } static revokeObjectURL(u) { revoked.push(u); } },
    async (url, opts) => {
      assert.equal(url, 'https://test.invalid/api/v1/voice/obumspeech');
      assert.equal(opts.headers.get('Authorization'), 'Bearer test-session');
      assert.equal(opts.headers.get('X-Device'), 'test');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.cache, 'no-store');
      if (opts.method === 'GET') {
        return Response.json({ locale_names: { 'fi-FI': labels } });
      }
      calls.push({ ...JSON.parse(opts.body), signal: opts.signal });
      if (hold) await new Promise(resolve => { respond = resolve; });
      return new Response('fixture', { headers: { 'Content-Type': 'audio/wav' } });
    });
  return exports;
}

const labels = { F1: 'Kerttu', F2: 'Helmi', F3: 'Tuuli', F4: 'Saara', F5: 'Aino',
  M1: 'Eero', M2: 'Elias', M3: 'Onni', M4: 'Veikko', M5: 'Ilmari' };
modules['./obumSpeechWeb'] = load('shared/services/obumSpeechWeb');
modules['../../shared/services/obumSpeech'] = load('shared/services/obumSpeech');
const { speakRoleplayText, stopRoleplayAudioPlayback } = load('speaking/services/roleplayAudio');
const turn = { text: 'Hei!', voiceProfile: 'yki_standard_female' };
assert.equal(await speakRoleplayText(turn), true);
assert.equal(calls[0].style, 'female');
assert.equal(calls[0].locale, 'fi-FI');
assert.deepEqual(revoked, []);
plays[0].handlers.onEnd();
assert.deepEqual(revoked, ['blob:1']);

hold = true;
const late = speakRoleplayText(turn);
await new Promise(resolve => setImmediate(resolve));
await stopRoleplayAudioPlayback();
assert.equal(calls.at(-1).signal.aborted, true);
respond();
assert.equal(await late, false);
assert.equal(plays.length, 1);
hold = false;
token = null;
assert.equal(await speakRoleplayText(turn), false);
assert.equal(calls.length, 2);
assert.equal(legacy, 0);
token = 'test-session';
assert.equal(await speakRoleplayText({ ...turn, voiceProfile: 'male' }), true);
assert.equal(calls[2].style, 'male');
await stopRoleplayAudioPlayback();
assert.deepEqual(revoked, ['blob:1', 'blob:3']);
const { finnishVoices } = modules['../../shared/services/obumSpeech'];
const voices = await finnishVoices(new AbortController().signal);
assert.deepEqual(voices.map(v => v.name), Object.values(labels));
for (const { id } of voices) {
  for (const voiceProfile of ['yki_standard_female', 'male', 'default']) {
    assert.equal(await speakRoleplayText({ ...turn, voiceProfile, selectedStyle: id }), true);
    assert.equal(calls.at(-1).style, id);
    plays.at(-1).handlers.onEnd();
  }
}
assert.equal(legacy, 0);
const { listVoices } = modules['./obumSpeechWeb'];
assert.throws(() => listVoices({}, 'fi-FI'));
assert.deepEqual(listVoices({ locale_names: { 'fi-FI': { F1: 'Kerttu', X1: 'bad' } },
  identities: { F1: { portrait: 'https://test.invalid/pixel' } } }, 'fi-FI'),
  [{ id: 'F1', name: 'Kerttu', portrait: undefined }]);
enabled = '0';
assert.equal(await speakRoleplayText(turn), true);
assert.equal(legacy, 1);
assert.equal(plays.at(-1).source.uri, 'legacy');
console.log('PASS roleplay session, device, styles, cancellation, release and opt-out');
