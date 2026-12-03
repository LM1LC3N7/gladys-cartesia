// -----------------------------------------------------------------------------
// The provider end to end through the SDK's fake Gladys, with a scripted
// Cartesia and the virtual clock: voices, text bound, cache, daily limit, pauses,
// refusals, queue, configuration and /data failures, status, secrets.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { billableCredits, cleanText, prints } from '../src/app.js';
import { SpeechError } from '../src/cartesia.js';
import { FileStore, createMemoryStore } from '../src/store.js';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { testClock } from './helpers/clock.js';
import {
  CONFIG,
  HOUR,
  KEY,
  KEY_2,
  MINUTE,
  MP3,
  SECOND,
  SELECTOR,
  START,
  VOICE_DE,
  VOICE_EN,
  VOICE_FR,
  fakeSpeech,
  hangUntilAbort,
  lastStatus,
  makeApp,
  settle,
} from './helpers/app.js';

const AUDIO = `audio/mpeg;base64,${MP3.toString('base64')}`;
const refused = () => {
  throw new SpeechError('refused', { status: 401, code: 'HTTP 401' });
};
const throttled = (retryAfterMs) => () => {
  throw new SpeechError('throttled', { status: 429, code: 'HTTP 429', retryAfterMs });
};
const LIMITED = { ...CONFIG, daily_credit_limit: 1000 };
/** The credits /data holds. */
const stored = (store) => (store.data.usage ?? []).reduce((sum, [, c]) => sum + c, 0);

test('a text becomes an MP3 clip in the voice of the language, model and speed sent', async () => {
  const { gladys, api } = await makeApp({ config: { ...CONFIG, speed: '1.1', model: 'sonic-3' } });
  const fr = await gladys.fake.ttsSynthesize('Bonjour', 'fr');
  assert.deepEqual(fr, { success: true, data: { audio: AUDIO } });
  await gladys.fake.ttsSynthesize('Hello', 'en-GB');
  await gladys.fake.ttsSynthesize('Hallo', 'DE');
  await gladys.fake.ttsSynthesize('Hola', 'es');
  await gladys.fake.ttsSynthesize('Unknown', null);
  assert.deepEqual(
    api.calls.map((c) => [c.voice, c.language, c.model, c.speed, c.text]),
    [
      [VOICE_FR, 'fr', 'sonic-3', '1.1', 'Bonjour'],
      [VOICE_EN, 'en', 'sonic-3', '1.1', 'Hello'],
      [VOICE_DE, 'de', 'sonic-3', '1.1', 'Hallo'],
      [VOICE_EN, 'en', 'sonic-3', '1.1', 'Hola'],
      [VOICE_EN, 'en', 'sonic-3', '1.1', 'Unknown'],
    ],
  );
  // One client for the same key, with the user agent of the module.
  assert.equal(api.clients.length, 1);
  assert.deepEqual(api.clients[0].options, { key: KEY, userAgent: 'gladys-cartesia/test' });
  // 7, 5, 5, 4 and 7 characters at 1.25 credit, each rounded up: 9 + 7 + 7 + 5 + 9.
  assert.deepEqual(lastStatus(gladys), [
    true,
    'Cartesia answered (model sonic-3); 37 credits counted over the last 24 hours.',
  ]);
});

test('a missing voice: the one of the default language; none for it: nothing sent', async () => {
  const { gladys, api } = await makeApp({
    config: { api_key: KEY, voice_fr: VOICE_FR, default_language: 'fr' },
  });
  await gladys.fake.ttsSynthesize('Hallo', 'de');
  assert.equal(api.calls[0].voice, VOICE_FR);
  assert.equal(api.calls[0].language, 'de');
  assert.equal(api.calls[0].model, 'sonic-3.6');
  assert.equal(api.calls[0].speed, '1');
  const tested = await gladys.fake.action('test_voice', { language: 'en' });
  assert.match(tested.data.message.en, new RegExp(`voice ${VOICE_FR}`));
  // No voice for the default language (English): Cartesia needs one.
  const none = await makeApp({ config: { api_key: KEY, voice_fr: VOICE_FR } });
  const ack = await none.gladys.fake.ttsSynthesize('Hi', 'fr');
  assert.match(ack.error, /Cartesia exige une voix/);
  assert.match(lastStatus(none.gladys)[1], /Enter the voice of the default language/);
  assert.equal(none.api.calls.length, 0);
});

test('a voice given as the address of its page is read as its identifier', async () => {
  for (const url of [
    `https://play.cartesia.ai/voices/${VOICE_EN}/`,
    `https://play.cartesia.ai/voices/${VOICE_EN}`,
    ` ${VOICE_EN.toUpperCase()} `,
  ]) {
    const { gladys, api } = await makeApp({ config: { api_key: KEY, voice_en: url } });
    assert.equal((await gladys.fake.ttsSynthesize('Hi', 'en')).success, true, url);
    assert.equal(api.calls[0].voice, VOICE_EN, url);
  }
});

test('control characters become spaces; the text is cut to its character bound; empty sends nothing', async () => {
  const { gladys, api, logger } = await makeApp({ config: { ...CONFIG, max_text_chars: 100 } });
  await gladys.fake.ttsSynthesize(`a\u0000b\u001bc\nd ${'mot '.repeat(40)}`, 'en');
  const sent = api.calls[0].text;
  assert.equal(sent.slice(0, 7), 'a b c\nd');
  assert.ok(sent.length <= 100);
  assert.ok(sent.endsWith('mot'), 'cut at a space');
  assert.ok(logger.lines.some((l) => /text cut to \d+ characters \(limit 100\)/.test(l)));
  // An accented letter is one character.
  await gladys.fake.ttsSynthesize('é'.repeat(150), 'fr');
  assert.equal(api.calls[1].text, 'é'.repeat(100));
  const empty = await gladys.fake.ttsSynthesize(' \u0000 ', 'fr');
  assert.deepEqual(empty, { success: false, error: 'Rien à dire : le texte est vide.' });
  assert.equal(api.calls.length, 2);
});

test('cleanText: forbidden code points become spaces; a cut never splits a character', () => {
  assert.equal(cleanText('a￾b￿c\uD800d', 1000).text, 'a b c d');
  assert.deepEqual(cleanText('ok 😀', 1000), { text: 'ok 😀', cut: false });
  const cut = cleanText(`${'x'.repeat(1999)}😀`, 2000).text;
  assert.equal(cut.length, 1999);
  // 😀 is 2 UTF-16 units: never half of it.
  assert.equal(cleanText('ab😀😀', 5).text, 'ab😀');
  // Counted 1.25 credit per unit, rounded up: never below the characters.
  assert.equal(billableCredits('ab😀'), 5);
  assert.equal(billableCredits('a'), 2);
  assert.equal(billableCredits('x'.repeat(400)), 500);
  // A space in the second half: cut there, never inside a word.
  assert.deepEqual(cleanText('aaaa bbbbbbbb', 8), { text: 'aaaa', cut: true });
  // A long word with no space in its second half is cut on the bound.
  assert.equal(cleanText('a ' + 'x'.repeat(200), 100).text.length, 100);
});

test('the same text in the same voice is served from memory, not billed twice', async () => {
  const { gladys, api, app, clock } = await makeApp();
  await gladys.fake.ttsSynthesize('Door open', 'en');
  const again = await gladys.fake.ttsSynthesize('Door open', 'en');
  assert.deepEqual(again.data, { audio: AUDIO });
  assert.equal(api.calls.length, 1);
  assert.equal(app.used(), 12);
  await gladys.fake.ttsSynthesize('Door open', 'fr'); // another voice
  assert.equal(api.calls.length, 2);
  // 51 other texts: the first one is evicted (50 clips at most).
  for (let i = 0; i < 51; i += 1) await gladys.fake.ttsSynthesize(`Text ${i}`, 'en');
  await gladys.fake.ttsSynthesize('Door open', 'en');
  assert.equal(api.calls.length, 54);
  // Seven days later the clip is asked again.
  await gladys.fake.ttsSynthesize('Text 50', 'en');
  assert.equal(api.calls.length, 54);
  await clock.advance(7 * 24 * HOUR + SECOND);
  await gladys.fake.ttsSynthesize('Text 50', 'en');
  assert.equal(api.calls.length, 55);
});

test('another model or speed is another clip', async () => {
  const { gladys, api } = await makeApp();
  await gladys.fake.ttsSynthesize('Door open', 'en');
  await gladys.fake.configUpdated({ ...CONFIG, model: 'sonic-3.5' });
  await gladys.fake.ttsSynthesize('Door open', 'en');
  await gladys.fake.configUpdated({ ...CONFIG, model: 'sonic-3.5', speed: '0.9' });
  await gladys.fake.ttsSynthesize('Door open', 'en');
  assert.equal(api.calls.length, 3);
});

test('invalid configuration: nothing sent, the reason in the status, the value never shown', async () => {
  const cases = [
    [{ api_key: 'short0123' }, 'not valid'],
    [{ api_key: `${KEY}\r\nX-Evil: 1` }, 'not valid'],
    [{ api_key: `${KEY.slice(0, 16)} ${KEY.slice(16)}x` }, 'not valid'],
    [{ api_key: 'é'.repeat(32) }, 'not valid'],
    [{ ...CONFIG, model: 's1' }, 'Unknown Cartesia model.'],
    [{ ...CONFIG, model: 'drama-3' }, 'Unknown Cartesia model.'],
    [{ ...CONFIG, model: ['sonic-3.6'] }, 'Unknown Cartesia model.'],
    [{ ...CONFIG, voice_fr: 'not-a-voice' }, 'A voice is not valid'],
    [{ ...CONFIG, voice_fr: `https://evil.example/m/${VOICE_FR}` }, 'A voice is not valid'],
    [{ ...CONFIG, voice_fr: `https://evil.example/voices/${VOICE_FR}` }, 'A voice is not valid'],
    [
      { ...CONFIG, voice_fr: `https://play.cartesia.ai.evil.example/voices/${VOICE_FR}` },
      'A voice is not valid',
    ],
    [{ ...CONFIG, voice_fr: `${VOICE_FR}\r\n` + 'x' }, 'A voice is not valid'],
    [{ ...CONFIG, voice_fr: 12 }, 'A voice is not valid'],
    [{ ...CONFIG, speed: '3' }, 'Unknown speaking speed.'],
    [{ ...CONFIG, daily_credit_limit: '12.5' }, 'whole number'],
    [{ ...CONFIG, daily_credit_limit: 499 }, 'whole number'],
    [{ ...CONFIG, daily_credit_limit: '1000.0' }, 'whole number'],
    [{ ...CONFIG, daily_credit_limit: '1e3' }, 'whole number'],
    [{ ...CONFIG, max_text_chars: 2001 }, 'maximum length'],
    // An admin key (built here: never a real-looking key in the sources).
    [{ ...CONFIG, api_key: ['sk', 'car', 'admin', 'x'.repeat(24)].join('_') }, 'admin API key'],
    [{ ...CONFIG, voice_en: '' }, 'Enter the voice of the default language'],
    [{ ...CONFIG, default_language: 'de', voice_de: ' ' }, 'Enter the voice'],
    [{ ...CONFIG, voice_fr: VOICE_FR.slice(0, 35) }, 'A voice is not valid'],
    [
      { ...CONFIG, voice_fr: `https://play.cartesia.ai/voices/${VOICE_FR}?x=1` },
      'A voice is not valid',
    ],
    [{ ...CONFIG, max_text_chars: '' }, null],
    [{}, 'Enter the API key of your Cartesia account'],
  ];
  for (const [config, reason] of cases) {
    const { gladys, api } = await makeApp({ config });
    const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
    if (reason === null) {
      assert.equal(ack.success, true, 'empty means the default');
      continue;
    }
    assert.equal(ack.success, false);
    assert.equal(api.calls.length, 0);
    const [connected, message] = lastStatus(gladys);
    assert.equal(connected, false);
    assert.ok(message.includes(reason), message);
    for (const value of Object.values(config)) {
      if ([KEY, VOICE_FR, VOICE_EN, VOICE_DE, 'de', ' ', ''].includes(value)) continue;
      assert.ok(!message.includes(String(value)) && !ack.error.includes(String(value)));
    }
  }
});

test('a key refused by Cartesia (401): kept refused across a restart, a new key is tried, Test lifts it', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech(refused);
  const first = await makeApp({ store, api });
  const ack = await first.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(ack.success, false);
  assert.match(ack.error, /Cartesia refused this API key/);
  await first.gladys.fake.ttsSynthesize('Hello again', 'en');
  assert.equal(api.calls.length, 1, 'never sent again by itself');
  assert.equal(lastStatus(first.gladys)[0], false);
  // /data keeps two 8-bit prints of a salted hash, never a key.
  const saved = JSON.stringify(store.data);
  assert.ok(!saved.includes(KEY));
  assert.match(store.data.refused.salt, /^[0-9a-f]{32}$/);
  assert.equal(store.data.refused.fp.length, 2);
  assert.ok(store.data.refused.fp.every((n) => Number.isInteger(n) && n >= 0 && n <= 255));
  // Saving the same key again changes nothing.
  await first.gladys.fake.configUpdated({ ...CONFIG });
  await first.gladys.fake.ttsSynthesize('Hello 3', 'en');
  assert.equal(api.calls.length, 1);
  await first.app.stop();

  // Restart with the same key: still refused, nothing sent.
  const second = await makeApp({ store, api });
  assert.match(lastStatus(second.gladys)[1], /Cartesia refused this API key/);
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.length, 1);
  // The Test button sends anyway; its success lifts the refusal.
  api.answer = () => ({ audio: MP3 });
  const tested = await second.gladys.fake.action('test_voice', {});
  assert.equal(tested.success, true);
  assert.match(tested.data.message.en, new RegExp(`model sonic-3.6, voice ${VOICE_EN}, 1 KB`));
  assert.equal(api.calls.length, 2);
  assert.equal(store.data.refused, null);
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.length, 3);
  await second.app.stop();
});

test('a new key after a refusal is always tried; the old client is closed', async () => {
  const api = fakeSpeech(refused);
  const { gladys } = await makeApp({ api });
  await gladys.fake.ttsSynthesize('Hello', 'en');
  api.answer = () => ({ audio: MP3 });
  await gladys.fake.configUpdated({ ...CONFIG, api_key: KEY_2 });
  const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(ack.success, true);
  assert.equal(api.calls.length, 2);
  assert.equal(api.destroyed, 1);
  assert.equal(api.calls[1].options.key, KEY_2);
});

/** Keys that differ from KEY only in their last 3 characters. */
function* candidates() {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const a of abc)
    for (const b of abc) for (const c of abc) yield `${KEY.slice(0, 29)}${a}${b}${c}`;
}

test('a new key sharing both prints of a refused one is still tried in the same process', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  // Two prints coincide for about 1 key in 65,536: search a wider set.
  let twin;
  for (const key of candidates()) {
    for (const d of '0123456789') {
      const k = `${key}${d}`;
      const p = prints(salt, { key: k });
      if (p[0] === target[0] && p[1] === target[1]) {
        twin = k;
        break;
      }
    }
    if (twin) break;
  }
  assert.ok(twin, 'a double collision exists among 175,760 candidates');
  const store = createMemoryStore();
  const api = fakeSpeech(refused);
  const { gladys, app } = await makeApp({ store, api });
  await gladys.fake.ttsSynthesize('Hello', 'en');
  // The salt of /data fixed to the one searched (a test only).
  app.refused = { salt, fp: target };
  api.answer = () => ({ audio: MP3 });
  await gladys.fake.configUpdated({ ...CONFIG, api_key: twin });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(api.calls.length, 2);
});

test('after a restart, a new key sharing one print only is tried; sharing both, it waits for Test', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  let one;
  for (const key of candidates()) {
    const p = prints(salt, { key });
    if (key !== KEY && p[0] === target[0] && p[1] !== target[1]) {
      one = key;
      break;
    }
  }
  assert.ok(one);
  const store = createMemoryStore({ refused: { salt, fp: target } });
  const { gladys, api } = await makeApp({ store, config: { ...CONFIG, api_key: one } });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(api.calls.length, 1);
  // The refused key itself stays refused after the restart.
  const again = await makeApp({ store: createMemoryStore({ refused: { salt, fp: target } }) });
  assert.equal((await again.gladys.fake.ttsSynthesize('Hello', 'en')).success, false);
  assert.equal(again.api.calls.length, 0);
  // A print in the old one-number shape is not ours: ignored.
  const old = await makeApp({ store: createMemoryStore({ refused: { salt, fp: target[0] } }) });
  assert.equal((await old.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
});

test('after a restart, the refused key replaced by one sharing both prints: the new key is tried', async () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  let twin;
  for (const key of candidates()) {
    for (const d of '0123456789') {
      const k = `${key}${d}`;
      const p = prints(salt, { key: k });
      if (p[0] === target[0] && p[1] === target[1]) {
        twin = k;
        break;
      }
    }
    if (twin) break;
  }
  assert.ok(twin, 'a double collision exists among 1,757,600 candidates');
  // Restarted with the refused key in the configuration: still refused.
  const store = createMemoryStore({ refused: { salt, fp: target } });
  const { gladys, api } = await makeApp({ store });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, false);
  assert.equal(api.calls.length, 0);
  // Changed to a new key whose two prints coincide: tried (compared in full).
  await gladys.fake.configUpdated({ ...CONFIG, api_key: twin });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(api.calls.length, 1);
});

test('brute force: the two prints point at about 1 key in 65,536, never at one key', () => {
  const salt = '0123456789abcdef0123456789abcdef';
  const target = prints(salt, { key: KEY });
  let n = 0;
  let first = 0;
  for (const key of candidates()) {
    n += 1;
    if (prints(salt, { key })[0] === target[0]) first += 1;
  }
  // About n / 256 = 69 keys fit one print: it tells nothing of the key.
  assert.ok(first > n / 256 / 2 && first < (n / 256) * 2, `${first} of ${n}`);
});

test('each refusal draws a new salt', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech(refused);
  const { gladys } = await makeApp({ store, api });
  await gladys.fake.ttsSynthesize('Hello', 'en');
  const first = store.data.refused.salt;
  await gladys.fake.action('test_voice', {});
  assert.equal(api.calls.length, 2);
  assert.notEqual(store.data.refused.salt, first);
});

test('a 403 is not a refusal of the key and does not pause', async () => {
  const api = fakeSpeech(() => {
    throw new SpeechError('denied', { status: 403, code: 'HTTP 403' });
  });
  const { gladys } = await makeApp({ api });
  const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /Cartesia denied the synthesis \(HTTP 403\)/);
  assert.match(lastStatus(gladys)[1], /not taken as refused/);
  const again = await gladys.fake.ttsSynthesize('Hello 2', 'en');
  assert.match(again.error, /HTTP 403/);
  api.answer = () => ({ audio: MP3 });
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(api.calls.length, 3);
  assert.equal(lastStatus(gladys)[0], true);
});

test('no credit (402): a pause on every path, said as such, kept across a restart', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech(() => {
    throw new SpeechError('no_credit', { status: 402, code: 'HTTP 402' });
  });
  const clock = testClock({ start: START });
  const first = await makeApp({ store, api, clock });
  const ack = await first.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /no credit left \(quota exceeded\).*before 10:01 \(UTC\)/);
  assert.match(lastStatus(first.gladys)[1], /no credit left/);
  assert.equal(first.app.used(), 7, 'a 402 is not documented as not processed: kept');
  const tested = await first.gladys.fake.action('test_voice', {});
  assert.equal(tested.success, false);
  assert.equal(api.calls.length, 1);
  assert.equal(store.data.pause.credit, true);
  await first.app.stop();
  const second = await makeApp({ store, api, clock });
  assert.match(lastStatus(second.gladys)[1], /no credit left/);
  await clock.advance(MINUTE + SECOND);
  api.answer = () => ({ audio: MP3 });
  assert.equal((await second.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(store.data.pause, null);
});

test('throttled: a pause of 60 s doubled up to 1 h on every path, Retry-After up to 6 h', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech(throttled());
  const { gladys, clock, app } = await makeApp({ store, api });
  let ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /no request before 10:01 \(UTC\)/);
  assert.equal(lastStatus(gladys)[0], false);
  // During the pause: nothing sent, the Test button included.
  await clock.advance(59 * SECOND);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal((await gladys.fake.action('test_voice', {})).success, false);
  assert.equal(api.calls.length, 1);
  await clock.advance(2 * SECOND);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.length, 2);
  assert.equal(app.pauseStep, 2 * MINUTE);
  // Doubling stops at 1 h.
  for (let i = 0; i < 8; i += 1) {
    await clock.advance(HOUR + SECOND);
    await gladys.fake.ttsSynthesize('Hello', 'en');
  }
  assert.equal(app.pauseStep, HOUR);
  // A Retry-After longer than the step is honored, never beyond 6 h.
  api.answer = throttled(30 * HOUR);
  await clock.advance(HOUR + SECOND);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  const calls = api.calls.length;
  await clock.advance(6 * HOUR - MINUTE);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.length, calls);
  // Kept in /data (wall time and step).
  assert.ok(store.data.pause.until > clock.now());
  assert.equal(store.data.pause.step, HOUR);
  assert.equal(store.data.pause.credit, false);
  await clock.advance(2 * MINUTE);
  api.answer = () => ({ audio: MP3 });
  ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(ack.success, true);
  assert.equal(app.pauseStep, 0, 'a success resets the step');
  assert.equal(store.data.pause, null);
});

test('a server error pauses too; the pause survives a restart; a far future date is invalid', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech(() => {
    throw new SpeechError('unavailable', { status: 503, code: 'HTTP 503' });
  });
  const clock = testClock({ start: START });
  const first = await makeApp({ store, api, clock });
  await first.gladys.fake.ttsSynthesize('Hello', 'en');
  await first.app.stop();
  await clock.advance(30 * SECOND);
  const second = await makeApp({ store, api, clock });
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.length, 1, 'still paused after the restart');
  await clock.advance(31 * SECOND);
  await second.gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.length, 2);
  await second.app.stop();

  const far = createMemoryStore({ pause: { until: clock.now() + 7 * HOUR, step: 60_000 } });
  const third = await makeApp({ store: far, api: fakeSpeech(), clock });
  assert.equal((await third.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
});

test('the daily limit: counted before sending, refunded on a documented refusal, kept on a timeout', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech();
  const { gladys, clock, app } = await makeApp({ store, api, config: LIMITED });
  let seenBefore;
  api.answer = () => {
    seenBefore = stored(store);
    return { audio: MP3 };
  };
  await gladys.fake.ttsSynthesize('x'.repeat(400), 'en');
  assert.equal(seenBefore, 500, 'saved before the request left');
  api.answer = () => ({ audio: MP3 });
  await gladys.fake.ttsSynthesize('y'.repeat(200), 'en');
  assert.equal(app.used(), 750);
  // A 422 (documented as not processed) is not billed: refunded.
  api.answer = () => {
    throw new SpeechError('invalid', {
      status: 422,
      code: 'HTTP 422',
      detail: 'HTTP 422',
      processed: false,
    });
  };
  const invalid = await gladys.fake.ttsSynthesize('z'.repeat(80), 'en');
  assert.match(invalid.error, /Cartesia refused the request \(HTTP 422\)/);
  assert.equal(app.used(), 750);
  // A timeout may have been billed: kept.
  api.answer = hangUntilAbort;
  const pending = gladys.fake.ttsSynthesize('w'.repeat(80), 'en');
  await settle();
  assert.equal(api.calls.length, 4);
  await clock.advance(26 * SECOND);
  assert.match((await pending).error, /did not answer in time/);
  assert.equal(app.used(), 850);
  // Over the limit: refused before sending.
  api.answer = () => ({ audio: MP3 });
  const calls = api.calls.length;
  const over = await gladys.fake.ttsSynthesize('v'.repeat(121), 'fr');
  assert.match(over.error, /limite quotidienne de 1000 crédits est atteinte \(850 comptés/);
  assert.equal(api.calls.length, calls);
  assert.equal((await gladys.fake.ttsSynthesize('v'.repeat(120), 'en')).success, true);
  assert.match(lastStatus(gladys)[1], /daily limit/);
  assert.equal(stored(store), 1000);
});

test('the limit applies to any 24 hours (a sliding window, never a calendar day)', async () => {
  const store = createMemoryStore();
  const { gladys, clock, app } = await makeApp({ store, config: LIMITED });
  assert.equal((await gladys.fake.ttsSynthesize('a'.repeat(400), 'en')).success, true); // 500
  await clock.advance(12 * HOUR);
  assert.equal((await gladys.fake.ttsSynthesize('b'.repeat(320), 'en')).success, true); // 400
  assert.equal(app.used(), 900);
  // Midnight UTC passed (10:00 + 14 h): nothing resets.
  await clock.advance(2 * HOUR);
  assert.match((await gladys.fake.ttsSynthesize('c'.repeat(320), 'en')).error, /daily limit/);
  // 24 hours after the first request, it no longer counts.
  await clock.advance(10 * HOUR + SECOND);
  assert.equal(app.used(), 400);
  assert.equal((await gladys.fake.ttsSynthesize('c'.repeat(320), 'en')).success, true);
  assert.equal(stored(store), 800);
  // Requests of the same minute share a bucket that expires 24 h after the last one.
  await clock.advance(24 * HOUR + SECOND);
  assert.equal(app.used(), 0);
  await gladys.fake.ttsSynthesize('d'.repeat(80), 'en'); // 100
  await clock.advance(50 * SECOND);
  await gladys.fake.ttsSynthesize('e'.repeat(80), 'en'); // 100
  assert.equal(app.buckets.length, 1);
  await clock.advance(24 * HOUR - 40 * SECOND);
  assert.equal(app.used(), 200, 'the second request is not 24 hours old yet');
  await clock.advance(41 * SECOND);
  assert.equal(app.used(), 0);
});

test('the credits counted are never below the characters sent', async () => {
  const { gladys, app, api } = await makeApp({ config: LIMITED });
  await gladys.fake.ttsSynthesize('Lumière allumée', 'fr'); // 15 characters
  assert.equal(app.used(), 19);
  await gladys.fake.ttsSynthesize('客厅灯已打开', 'en');
  assert.equal(app.used(), 27);
  for (let i = 0; i < 100; i += 1) await gladys.fake.ttsSynthesize(`Été ${i} élevé`, 'fr');
  const counted = api.calls.reduce((sum, c) => sum + billableCredits(c.text), 0);
  const chars = api.calls.reduce((sum, c) => sum + [...c.text].length, 0);
  assert.equal(app.used(), counted);
  assert.ok(counted >= chars * 1.25, `${counted} counted for ${chars} characters`);
  assert.ok(counted <= 1000, `${counted} counted`);
});

test('the count survives a restart; a connection never made is refunded', async () => {
  const store = createMemoryStore({ usage: [[START - HOUR, 950]] });
  const api = fakeSpeech(() => {
    throw new SpeechError('network', { code: 'ECONNREFUSED', sent: false, processed: false });
  });
  const { gladys, app } = await makeApp({
    store,
    api,
    config: { ...CONFIG, daily_credit_limit: '1000' },
  });
  assert.equal(app.used(), 950);
  const ack = await gladys.fake.ttsSynthesize('x'.repeat(40), 'en'); // 50
  assert.match(ack.error, /could not be reached/);
  assert.equal(app.used(), 950);
  assert.equal((await gladys.fake.ttsSynthesize('x'.repeat(41), 'en')).success, false); // 52
  assert.equal(api.calls.length, 1);
});

test('/data counts: older than 24 h dropped, ahead of the clock counted from now, junk skipped', async () => {
  const store = createMemoryStore({
    usage: [
      [START - 25 * HOUR, 900],
      [START - 23 * HOUR, 300],
      [START + 5 * HOUR, 200],
      [START + 400 * 24 * HOUR, 7],
      ['x', 5],
      [START, -1],
      [START, 1.5],
      [START],
      'junk',
    ],
  });
  const { app, clock } = await makeApp({ store });
  assert.equal(app.used(), 507);
  assert.deepEqual(
    store.data.usage.map(([, c]) => c),
    [300, 200, 7],
  );
  await clock.advance(HOUR + SECOND);
  assert.equal(app.used(), 207);
  await clock.advance(23 * HOUR);
  assert.equal(app.used(), 0, 'a time ahead expires 24 h after the start, never later');
  // Written back by wall time.
  await app.save();
  assert.deepEqual(store.data.usage, []);
});

test('a /data with more buckets than a day of minutes: kept as one, never lost', async () => {
  const usage = Array.from({ length: 4000 }, (_, i) => [START - HOUR + i, 1]);
  const store = createMemoryStore({ usage });
  const { app } = await makeApp({ store });
  assert.equal(app.used(), 4000);
  assert.equal(app.buckets.length, 1);
});

test('/data: entries older than 24 h dropped before a day of minutes is collapsed (3,000 at 40 h + 1 at 1 h)', async () => {
  const usage = Array.from({ length: 3000 }, (_, i) => [START - 40 * HOUR + i, 5]);
  usage.push([START - HOUR, 100]);
  const { app } = await makeApp({ store: createMemoryStore({ usage }) });
  assert.equal(app.used(), 100);
});

test('2 requests in flight, 8 waiting, the next refused; a waiter gives up at the deadline', async () => {
  const releases = [];
  const api = fakeSpeech((call) => {
    const aborted = hangUntilAbort(call);
    return Promise.race([
      aborted,
      new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
    ]);
  });
  const { gladys, clock } = await makeApp({ api });
  const acks = [];
  for (let i = 0; i < 11; i += 1) acks.push(gladys.fake.ttsSynthesize(`Text ${i}`, 'en'));
  await settle();
  assert.equal(api.calls.length, 2);
  const busy = await acks[10];
  assert.match(busy.error, /Too many announcements at once/);
  releases[0]();
  await settle();
  assert.equal(api.calls.length, 3);
  await clock.advance(25 * SECOND);
  const results = await Promise.all(acks.slice(0, 10));
  assert.equal(results.filter((r) => r.success).length, 1);
  assert.ok(results.slice(3).every((r) => /did not answer in time/.test(r.error)));
  assert.equal(api.calls.length, 3);
});

test('a request that hangs is aborted at 25 s, inside the 30 s of Gladys; never retried', async () => {
  const api = fakeSpeech(hangUntilAbort);
  const { gladys, clock } = await makeApp({ api });
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await clock.advance(24 * SECOND);
  assert.equal(api.calls[0].signal.aborted, false);
  await clock.advance(1 * SECOND + 1);
  assert.equal(api.calls[0].signal.aborted, true);
  assert.equal((await pending).success, false);
  await clock.advance(HOUR);
  assert.equal(api.calls.length, 1, 'a request that may have left is never sent again');
});

test('getConfig failing in connected: retried 5 s, 10 s, 20 s... without end, then ready', async () => {
  const gladys = createFakeGladys({ selector: SELECTOR, config: CONFIG });
  const real = gladys.getConfig.bind(gladys);
  let calls = 0;
  const tries = [];
  const clock = testClock({ start: START });
  gladys.getConfig = async () => {
    calls += 1;
    if (calls === 1) return real();
    tries.push(clock.monotonic());
    if (calls <= 4) throw new Error('503');
    return real();
  };
  const { api } = await makeApp({ gladys, clock, connect: true });
  assert.equal(tries.length, 1);
  assert.match(lastStatus(gladys)[1], /could not be read from Gladys yet/);
  const early = gladys.fake.ttsSynthesize('Hello', 'en');
  await clock.advance(3 * SECOND + 1);
  assert.match((await early).error, /configuration could not be read/);
  await clock.advance(2 * SECOND);
  assert.equal(tries.length, 2);
  await clock.advance(10 * SECOND);
  assert.equal(tries.length, 3);
  await clock.advance(20 * SECOND);
  assert.equal(tries.length, 4);
  assert.deepEqual(
    tries.slice(1).map((at, i) => Math.round((at - tries[i]) / 1000)),
    [5, 10, 20],
  );
  assert.deepEqual(lastStatus(gladys), [
    true,
    'Ready. The key is checked by Cartesia at the first announcement or with the Test button.',
  ]);
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.equal(api.calls.length, 1);
});

test('a reconnection reads the configuration again and republishes the status', async () => {
  const { gladys, api } = await makeApp();
  await gladys.fake.ttsSynthesize('Hello', 'en');
  const statuses = gladys.fake.connectionStatuses.length;
  gladys.fake.config = { ...CONFIG, voice_en: VOICE_DE };
  await gladys.disconnect();
  await gladys.connect();
  await settle();
  assert.ok(gladys.fake.connectionStatuses.length > statuses);
  await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.equal(api.calls.at(-1).voice, VOICE_DE);
});

test('/data unreadable: never overwritten, read again every 10 s, one read at a time, merged', async () => {
  const store = createMemoryStore({ usage: [[START - HOUR, 100]] });
  store.unreadable = true;
  const { gladys, clock, app } = await makeApp({ store });
  assert.equal(store.loads, 1);
  assert.match(lastStatus(gladys)[1], /counter of credits is not saved/);
  assert.equal((await gladys.fake.ttsSynthesize('Hello', 'en')).success, true); // 7
  assert.equal(store.saves, 0);
  await clock.advance(10 * SECOND);
  assert.equal(store.loads, 2);
  store.unreadable = false;
  store.hang = true;
  await clock.advance(10 * SECOND);
  assert.equal(store.loads, 3);
  await clock.advance(30 * SECOND);
  assert.equal(store.loads, 3);
  assert.equal(app.storeReady, false);
  app.loadStore();
  assert.equal(store.loads, 3);
  store.hang = false;
  app.loading = null; // the hung read is abandoned (test only)
  await app.loadStore();
  assert.equal(app.used(), 107);
  assert.equal(stored(store), 107);
});

test('a slow /data delays the first synthesis 2 s at most; a failing save blocks nothing', async () => {
  const store = createMemoryStore();
  store.hang = true;
  const { gladys, clock } = await makeApp({ store });
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await clock.advance(2 * SECOND + 1);
  assert.equal((await pending).success, true);

  const failing = createMemoryStore();
  failing.failSave = true;
  const second = await makeApp({ store: failing });
  assert.match(lastStatus(second.gladys)[1], /counter of credits is not saved/);
  assert.equal((await second.gladys.fake.ttsSynthesize('Hello', 'en')).success, true);
  assert.ok(second.logger.lines.some((l) => l.includes('/data not saved')));
});

test('/data failing never blocks the first synthesis; the limit holds in memory; the status says it', async () => {
  const clock = testClock({ start: START });
  const store = createMemoryStore();
  store.failSave = true;
  const { gladys, api, app } = await makeApp({ store, clock, config: LIMITED });
  assert.equal((await gladys.fake.ttsSynthesize('x'.repeat(480), 'en')).success, true); // 600
  assert.match(
    lastStatus(gladys)[1],
    /counter of credits is not saved.*only 2 announcements are sent in 24 hours/,
  );
  const over = await gladys.fake.ttsSynthesize('y'.repeat(480), 'en');
  assert.match(over.error, /daily limit/);
  assert.equal(api.calls.length, 1);
  assert.equal(app.used(), 600);
  store.failSave = false;
  await gladys.fake.ttsSynthesize('z'.repeat(10), 'en');
  assert.equal(lastStatus(gladys)[0], true);
  assert.doesNotMatch(lastStatus(gladys)[1], /not saved/);
  // A write that hangs: the request leaves after 1 s (one of the reserve budget), the status says it.
  const save = store.save;
  store.save = () => new Promise(() => {});
  const pending = gladys.fake.ttsSynthesize('w'.repeat(10), 'en');
  await settle();
  await clock.advance(SECOND + 1);
  assert.equal((await pending).success, true);
  assert.match(lastStatus(gladys)[1], /counter of credits is not saved/);
  assert.equal(app.fallback.length, 1);
  store.save = save;
});

test('the count reaches /data before the request leaves (1 s at most for a stuck volume)', async () => {
  const clock = testClock({ start: START });
  const store = createMemoryStore();
  const save = store.save;
  let delay = 500;
  store.save = (next) =>
    new Promise((resolve) => clock.timers.setTimeout(() => resolve(save(next)), delay));
  const { gladys, api } = await makeApp({ store, clock });
  const first = gladys.fake.ttsSynthesize('Hello', 'en');
  await settle();
  assert.equal(api.calls.length, 0, 'waits for the write');
  await clock.advance(500);
  assert.equal(api.calls.length, 1);
  assert.equal(stored(store), 7);
  assert.equal((await first).success, true);
  delay = 3_600_000;
  const second = gladys.fake.ttsSynthesize('Hello again', 'en');
  await settle();
  await clock.advance(999);
  assert.equal(api.calls.length, 1);
  await clock.advance(2);
  assert.equal(api.calls.length, 2);
  assert.equal((await second).success, true);
});

test('stop while the count is being written: nothing sent, no client made, not counted', async () => {
  const store = createMemoryStore();
  const { gladys, api, app, clock } = await makeApp({ store });
  store.save = () => new Promise(() => {});
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await settle();
  await app.stop();
  await clock.advance(SECOND + 1);
  const ack = await pending;
  assert.equal(ack.success, false);
  assert.equal(api.calls.length, 0);
  assert.equal(api.clients.length, 0);
  assert.equal(app.used(), 0);
});

test('one status per change; secrets never in logs, statuses, /data or errors', async () => {
  const store = createMemoryStore();
  const api = fakeSpeech(() => {
    throw new SpeechError('invalid', { status: 400, code: 'HTTP 400', detail: 'HTTP 400' });
  });
  const { gladys, logger } = await makeApp({ store, api });
  const started = gladys.fake.connectionStatuses.length;
  const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
  assert.match(ack.error, /refused the request \(HTTP 400\): check the voice/);
  await gladys.fake.ttsSynthesize('Hello 2', 'en');
  api.answer = refused;
  await gladys.fake.ttsSynthesize('Hello 3', 'en');
  api.answer = () => ({ audio: MP3 });
  await gladys.fake.configUpdated({ ...CONFIG, api_key: KEY_2 });
  await gladys.fake.ttsSynthesize('Hello 4', 'en');
  const statuses = gladys.fake.connectionStatuses.slice(started).map((s) => JSON.stringify(s));
  for (let i = 1; i < statuses.length; i += 1) assert.notEqual(statuses[i], statuses[i - 1]);
  const everything = [...logger.lines, ...statuses, JSON.stringify(store.data), ack.error].join(
    '\n',
  );
  for (const secret of [KEY, KEY_2, 'Hello']) {
    assert.ok(!everything.includes(secret), `${secret} leaked`);
  }
});

test('the Test button: a short sentence in the chosen voice, never cached', async () => {
  const { gladys, api } = await makeApp();
  const ack = await gladys.fake.action('test_voice', { language: 'de' });
  assert.equal(ack.success, true);
  assert.equal(api.calls[0].voice, VOICE_DE);
  assert.equal(api.calls[0].text, 'Hallo, hier spricht Cartesia für Gladys.');
  assert.match(ack.data.message.fr, new RegExp(`voix ${VOICE_DE}, 1 Ko de MP3`));
  await gladys.fake.action('test_voice', { language: 'fr' });
  assert.equal(api.calls[1].voice, VOICE_FR);
  assert.equal(api.calls[1].text, 'Bonjour, ici Cartesia qui parle pour Gladys.');
  await gladys.fake.action('test_voice', { language: 'fr' });
  assert.equal(api.calls.length, 3);
});

test('the Test button respects the daily limit: refused, nothing sent', async () => {
  const store = createMemoryStore({ usage: [[START - HOUR, 990]] });
  const { gladys, api } = await makeApp({ store, config: LIMITED });
  const ack = await gladys.fake.action('test_voice', {});
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack), /daily limit of 1000 credits is reached/);
  assert.equal(api.calls.length, 0);
});

test('stop: waiters rejected, requests aborted, no timer left', async () => {
  const api = fakeSpeech(hangUntilAbort);
  const store = createMemoryStore();
  store.unreadable = true;
  const { gladys, app, clock } = await makeApp({ api, store });
  const acks = [0, 1, 2].map((i) => gladys.fake.ttsSynthesize(`T${i}`, 'en'));
  await settle();
  await app.stop();
  const results = await Promise.all(acks);
  assert.ok(results.every((r) => r.success === false));
  assert.ok(api.calls.every((c) => c.signal.aborted));
  assert.equal(clock.pending, 0);
  const loads = store.loads;
  await clock.advance(HOUR);
  assert.equal(store.loads, loads);
});

test('a pause in a slow /data still holds the first synthesis (read awaited 2 s at most)', async () => {
  const clock = testClock({ start: START });
  const store = createMemoryStore({ pause: { until: START + 5 * MINUTE, step: MINUTE } });
  const load = store.load;
  store.load = () =>
    new Promise((resolve) => clock.timers.setTimeout(() => resolve(load()), SECOND));
  const { gladys, api } = await makeApp({ store, clock });
  const pending = gladys.fake.ttsSynthesize('Hello', 'en');
  await settle();
  await clock.advance(SECOND + 1);
  const ack = await pending;
  assert.match(ack.error, /no request before 10:05/);
  assert.equal(api.calls.length, 0);
});

test('one client per key: a change of key makes a new one, a change of model does not', async () => {
  const { app, api } = await makeApp();
  const base = { ok: true, model: 'sonic-3.6', key: KEY };
  const a = app.clientFor(base);
  assert.equal(app.clientFor({ ...base, model: 'sonic-3' }), a);
  const b = app.clientFor({ ...base, key: KEY_2 });
  assert.notEqual(b, a);
  assert.equal(b.options.key, KEY_2);
  assert.equal(api.destroyed, 1);
});

test('identical requests at the same time share one Cartesia request (a scene on 5 speakers)', async () => {
  const releases = [];
  const api = fakeSpeech(
    () => new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
  );
  const { gladys, app } = await makeApp({ api });
  const text = 'The door is open now';
  const acks = [0, 1, 2, 3, 4].map(() => gladys.fake.ttsSynthesize(text, 'en'));
  await settle();
  assert.equal(api.calls.length, 1);
  releases[0]();
  const results = await Promise.all(acks);
  assert.ok(results.every((r) => r.success && r.data.audio === AUDIO));
  assert.equal(app.used(), 25);
  assert.equal(app.shared.size, 0);
  api.answer = () => {
    throw new SpeechError('invalid', { status: 400, code: 'HTTP 400', detail: 'HTTP 400' });
  };
  const failed = await Promise.all([1, 2, 3].map(() => gladys.fake.ttsSynthesize('Other', 'en')));
  assert.ok(failed.every((r) => r.success === false && /refused the request/.test(r.error)));
  assert.equal(api.calls.length, 2);
  assert.equal(app.shared.size, 0);
});

test('five different texts on slow answers: all five answered', async () => {
  const api = fakeSpeech(
    (call) =>
      new Promise((resolve) => setTimeout(() => resolve({ audio: MP3 }), 20 + call.text.length)),
  );
  const { gladys } = await makeApp({ api });
  const results = await Promise.all(
    [0, 1, 2, 3, 4].map((i) => gladys.fake.ttsSynthesize(`Speaker ${i}`, 'en')),
  );
  assert.ok(results.every((r) => r.success));
  assert.equal(api.calls.length, 5);
});

for (const variant of ['throttled', 'refused', 'limit', 'no_credit']) {
  test(`the guard is checked again after the queue: ${variant}`, async () => {
    const releases = [];
    const api = fakeSpeech(
      () =>
        new Promise((resolve, reject) =>
          releases.push((err) => (err ? reject(err) : resolve({ audio: MP3 }))),
        ),
    );
    const config = { ...CONFIG, daily_credit_limit: 10_000 };
    const { gladys } = await makeApp({ api, config });
    const running = [0, 1].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(400), 'en'));
    const waiting = [2, 3, 4].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(300), 'en'));
    await settle();
    assert.equal(api.calls.length, 2);
    if (variant === 'throttled') {
      releases[0](new SpeechError('throttled', { status: 429, code: 'HTTP 429' }));
    } else if (variant === 'no_credit') {
      releases[0](new SpeechError('no_credit', { status: 402, code: 'HTTP 402' }));
    } else if (variant === 'refused') {
      releases[0](new SpeechError('refused', { status: 401, code: 'HTTP 401' }));
    } else {
      await gladys.fake.configUpdated({ ...CONFIG, daily_credit_limit: 1000 });
      releases[0]();
    }
    await settle();
    releases[1]?.();
    await Promise.all(running);
    const results = await Promise.all(waiting);
    const expected = {
      throttled: /no request before/,
      no_credit: /no credit left/,
      refused: /Cartesia refused this API key/,
      limit: /daily limit of 1000 credits is reached/,
    }[variant];
    for (const r of results) assert.match(r.error, expected);
    assert.equal(api.calls.length, 2, 'none of the waiting requests left');
  });
}

test('a request past the limit is refused before the queue, without taking a place in it', async () => {
  const releases = [];
  const api = fakeSpeech(
    () => new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
  );
  const { gladys, app } = await makeApp({ api, config: LIMITED });
  const running = [0, 1].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(80), 'en'));
  await settle();
  const over = gladys.fake.ttsSynthesize('z'.repeat(700), 'en');
  await settle();
  assert.equal(app.waiting.length, 0, 'never queued');
  assert.match((await over).error, /daily limit of 1000 credits is reached/);
  releases.forEach((r) => r());
  await Promise.all(running);
  assert.equal(api.calls.length, 2);
});

test('a voice changed while a request waits in the queue: sent and cached with the new one', async () => {
  const releases = [];
  const api = fakeSpeech(
    () => new Promise((resolve) => releases.push(() => resolve({ audio: MP3 }))),
  );
  const { gladys } = await makeApp({ api });
  const running = [0, 1].map((i) => gladys.fake.ttsSynthesize(`${i}`.repeat(10), 'en'));
  const waiting = gladys.fake.ttsSynthesize('w'.repeat(10), 'en');
  await settle();
  await gladys.fake.configUpdated({ ...CONFIG, voice_en: VOICE_DE });
  releases[0]();
  await settle();
  assert.equal(api.calls.length, 3);
  assert.equal(api.calls[2].voice, VOICE_DE);
  releases[1]();
  releases[2]();
  await Promise.all([...running, waiting]);
  await gladys.fake.ttsSynthesize('w'.repeat(10), 'en');
  assert.equal(api.calls.length, 3);
});

test('a cut connection, a 429, a 402, a 5xx, a 403 or a redirect stay counted (maybe billed), never sent again', async () => {
  const errors = [
    new SpeechError('network', { code: 'ECONNRESET', sent: true }),
    new SpeechError('throttled', { status: 429, code: 'HTTP 429' }),
    new SpeechError('no_credit', { status: 402, code: 'HTTP 402' }),
    new SpeechError('unavailable', { status: 503, code: 'HTTP 503' }),
    new SpeechError('denied', { status: 403, code: 'HTTP 403' }),
    new SpeechError('bad_answer', { status: 0, code: 'redirect' }),
    new SpeechError('invalid', { status: 418, code: 'HTTP 418', detail: 'HTTP 418' }),
  ];
  for (const err of errors) {
    const api = fakeSpeech(() => {
      throw err;
    });
    const { gladys, app, clock } = await makeApp({ api });
    const ack = await gladys.fake.ttsSynthesize('Hello', 'en');
    assert.equal(ack.success, false, err.code);
    assert.equal(app.used(), 7, err.code);
    await clock.advance(HOUR);
    assert.equal(api.calls.length, 1, err.code);
  }
  const cut = await makeApp({
    api: fakeSpeech(() => {
      throw errors[0];
    }),
  });
  assert.match((await cut.gladys.fake.ttsSynthesize('Hi', 'en')).error, /connection was cut/);
});

const LONG = 'x'.repeat(900);

test('/data never read or never written: only 2 requests in 24 hours, the status says so', async () => {
  // Never read: unreadable after a limit was reached.
  const store = createMemoryStore({ usage: [[START - HOUR, 10_000]] });
  store.unreadable = true;
  const { gladys, api, clock } = await makeApp({ store });
  assert.match(lastStatus(gladys)[1], /only 2 announcements are sent in 24 hours/);
  assert.equal((await gladys.fake.ttsSynthesize(`a${LONG}`, 'en')).success, true);
  assert.equal((await gladys.fake.ttsSynthesize(`b${LONG}`, 'en')).success, true);
  const refusedAck = await gladys.fake.ttsSynthesize('c', 'en');
  assert.equal(refusedAck.success, false);
  assert.match(JSON.stringify(refusedAck), /reserve budget of 2 announcements in 24 hours/);
  assert.match(lastStatus(gladys)[1], /reserve budget of 2 announcements/);
  assert.equal(api.calls.length, 2);
  // Still unreadable 23 h later: still refused; 24 h after them, two more.
  store.unreadable = true;
  await clock.advance(23 * HOUR);
  assert.equal((await gladys.fake.ttsSynthesize('c', 'en')).success, false);
  await clock.advance(HOUR + SECOND);
  assert.equal((await gladys.fake.ttsSynthesize('c', 'en')).success, true);
  assert.equal(api.calls.length, 3);

  // Written nowhere: the reserve budget applies to every send.
  const ro = createMemoryStore();
  ro.failSave = true;
  const second = await makeApp({ store: ro });
  assert.equal((await second.gladys.fake.ttsSynthesize('a', 'en')).success, true);
  assert.equal((await second.gladys.fake.ttsSynthesize('b', 'en')).success, true);
  assert.equal((await second.gladys.fake.ttsSynthesize('c', 'en')).success, false);
  assert.equal(second.api.calls.length, 2);
  // The volume comes back: the next try writes again and lifts the reserve budget.
  ro.failSave = false;
  await second.gladys.fake.ttsSynthesize('d', 'en');
  assert.equal(second.app.persisted, true);
  assert.equal((await second.gladys.fake.ttsSynthesize('e', 'en')).success, true);

  // A /data really empty (first start) keeps the normal limit.
  const empty = await makeApp({ store: createMemoryStore() });
  for (const c of 'abcde') {
    assert.equal((await empty.gladys.fake.ttsSynthesize(`${c}${LONG}`, 'en')).success, true);
  }
  // The daily limit still holds while degraded.
  const low = await makeApp({ store, config: { ...CONFIG, daily_credit_limit: 500 } });
  assert.equal((await low.gladys.fake.ttsSynthesize(`a${LONG}`, 'en')).success, false);
});

test('the write fails just before sending: one of the reserve budget, the third refused and not counted', async () => {
  const store = createMemoryStore();
  const { gladys, api, app } = await makeApp({ store });
  store.failSave = true;
  // Not degraded at the gate; the write fails: counted in the reserve budget.
  assert.equal((await gladys.fake.ttsSynthesize('a', 'en')).success, true);
  assert.equal(app.fallback.length, 1);
  assert.equal((await gladys.fake.ttsSynthesize('b', 'en')).success, true);
  const used = app.used();
  const third = await gladys.fake.ttsSynthesize('c', 'en');
  assert.match(third.error, /reserve budget/);
  assert.equal(api.calls.length, 2);
  assert.equal(app.used(), used, 'never sent: not counted');
  // Two at once while the write fails: never more than 2 in all.
  const other = createMemoryStore();
  const b = await makeApp({ store: other });
  other.failSave = true;
  const acks = await Promise.all(
    ['p', 'q', 'r', 's'].map((x) => b.gladys.fake.ttsSynthesize(x, 'en')),
  );
  assert.equal(acks.filter((a) => a.success).length, 2);
  assert.equal(b.api.calls.length, 2);
});

test('reserve budget spent: refused at once, before the queue, without waiting for a write of /data', async () => {
  const store = createMemoryStore();
  const { gladys, api, app, clock } = await makeApp({ store });
  store.failSave = true;
  assert.equal((await gladys.fake.ttsSynthesize('a', 'en')).success, true);
  assert.equal((await gladys.fake.ttsSynthesize('b', 'en')).success, true);
  // /data now hangs: a request that reached the write would wait its 1 s.
  store.save = () => new Promise(() => {});
  const used = app.used();
  let third;
  gladys.fake.ttsSynthesize('c', 'en').then((ack) => (third = ack));
  await settle();
  assert.ok(third, 'answered without the clock moving');
  assert.match(third.error, /reserve budget/);
  assert.equal(api.calls.length, 2);
  assert.equal(app.used(), used);
  await clock.advance(2 * SECOND); // lets a wrong path end (the test fails, never hangs)
});

test('limit reached, /data file made unreadable (chmod 000), restart: refused past the reserve budget', async (t) => {
  if (process.getuid?.() === 0) {
    t.skip('root reads a file in mode 000');
    return;
  }
  const dir = await mkdtemp(join(tmpdir(), 'cartesia-fallback-'));
  t.after(async () => {
    await chmod(join(dir, 'cartesia.json'), 0o600).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  const config = { ...CONFIG, daily_credit_limit: 5000 };
  const first = await makeApp({ store: new FileStore({ dir }), config });
  for (const c of 'abcd') {
    assert.equal((await first.gladys.fake.ttsSynthesize(`${c}${LONG}`, 'en')).success, true);
  }
  assert.equal((await first.gladys.fake.ttsSynthesize(`x${LONG}`, 'en')).success, false);
  await first.app.stop();
  await chmod(join(dir, 'cartesia.json'), 0o000);
  const second = await makeApp({ store: new FileStore({ dir }), config });
  assert.equal((await second.gladys.fake.ttsSynthesize(`e${LONG}`, 'en')).success, true);
  assert.equal((await second.gladys.fake.ttsSynthesize(`f${LONG}`, 'en')).success, true);
  const ack = await second.gladys.fake.ttsSynthesize(`g${LONG}`, 'en');
  assert.equal(ack.success, false);
  assert.match(JSON.stringify(ack), /reserve budget/);
  assert.equal(second.api.calls.length, 2);
});

test('the language is part of the cache key', async () => {
  const { gladys, api } = await makeApp({ config: { api_key: KEY, voice_en: VOICE_EN } });
  await gladys.fake.ttsSynthesize('Hello', 'fr');
  await gladys.fake.ttsSynthesize('Hello', 'en');
  await gladys.fake.ttsSynthesize('Hello', 'fr');
  assert.deepEqual(
    api.calls.map((c) => c.language),
    ['fr', 'en'],
  );
});

test('a refund comes off the bucket it was counted in, never off a later one', async () => {
  const clock = testClock({ start: START });
  let n = 0;
  const api = fakeSpeech(async () => {
    n += 1;
    if (n === 1) {
      await new Promise((resolve) => clock.timers.setTimeout(resolve, 20 * SECOND));
      throw new SpeechError('invalid', { status: 400, code: 'HTTP 400', processed: false });
    }
    return { audio: MP3 };
  });
  const { gladys, app } = await makeApp({ api, clock });
  const first = gladys.fake.ttsSynthesize('Hello', 'en'); // 7, refused 20 s later
  await settle();
  await clock.advance(15 * SECOND);
  assert.equal((await gladys.fake.ttsSynthesize('Other', 'en')).success, true); // 7
  await clock.advance(5 * SECOND);
  assert.equal((await first).success, false);
  assert.equal(app.used(), 7);
  // A bucket already gone (24 h later): nothing taken off the newer ones.
  const entry = { credits: 7, bucket: { at: 0, credits: 7 } };
  app.refund(entry);
  assert.equal(app.used(), 7);
});

test('a write failing just before sending, reserve already used: refused after the write, uncounted', async () => {
  // Unreachable with 2 requests in flight and a reserve of 2 (the reserve
  // fills only while degraded); kept for a higher concurrency: the state is
  // set by hand here.
  const store = createMemoryStore();
  const { gladys, api, app } = await makeApp({ store });
  app.fallback = [app.now(), app.now()];
  assert.equal(app.degraded(), false);
  store.failSave = true;
  const used = app.used();
  const ack = await gladys.fake.ttsSynthesize('c', 'en');
  assert.match(ack.error, /reserve budget/);
  assert.equal(api.calls.length, 0, 'never sent');
  assert.equal(app.used(), used, 'not counted');
});
