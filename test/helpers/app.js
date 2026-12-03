// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a scripted Cartesia (no network) and
// the virtual clock: nothing fires by itself, `clock.advance(ms)` moves the
// time and runs the timers due on the way.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { CartesiaApp } from '../../src/app.js';
import { SpeechError } from '../../src/cartesia.js';
import { createMemoryStore } from '../../src/store.js';
import { settle, testClock } from './clock.js';

export const SELECTOR = 'cartesia';
// Made-up keys and voices (never the shape of a real Cartesia key): never real ones.
export const KEY = '0123456789abcdef0123456789abcdef';
export const KEY_2 = 'Zx9-TESTKEY_notReal-AbcdefGhijklmnop';
export const VOICE_FR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const VOICE_EN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const VOICE_DE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const CONFIG = { api_key: KEY, voice_fr: VOICE_FR, voice_en: VOICE_EN, voice_de: VOICE_DE };
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
// 2026-11-11 10:00 UTC.
export const START = Date.UTC(2026, 10, 11, 10, 0, 0);

export const MP3 = Buffer.from('ID3fake-mp3-bytes');

export function memoryLogger() {
  const lines = [];
  const log = (level) => (msg) => lines.push(`${level} ${msg}`);
  return { lines, info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug') };
}

/**
 * A scripted Cartesia factory: `answer(call)` -> `{ audio }` or a promise
 * of it, or throws (a SpeechError). `calls` records every request (text,
 * voice, model, speed, language, signal, client options).
 */
export function fakeSpeech(answer = () => ({ audio: MP3 })) {
  const api = { answer, calls: [], clients: [], destroyed: 0 };
  api.create = (options) => {
    const client = {
      options,
      synthesize: async (request) => {
        const call = { ...request, options };
        api.calls.push(call);
        return api.answer(call);
      },
      destroy: () => {
        api.destroyed += 1;
      },
    };
    api.clients.push(client);
    return client;
  };
  return api;
}

/** A promise that never settles unless the signal aborts it. */
export function hangUntilAbort(call) {
  return new Promise((_, reject) => {
    call.signal.addEventListener('abort', () =>
      reject(new SpeechError('timeout', { code: 'timeout' })),
    );
  });
}

export async function makeApp({
  config = CONFIG,
  store = createMemoryStore(),
  api = fakeSpeech(),
  clock = testClock({ start: START }),
  gladys = createFakeGladys({ selector: SELECTOR, config }),
  connect = true,
} = {}) {
  const logger = memoryLogger();
  const app = new CartesiaApp({
    gladys,
    store,
    createSpeech: api.create,
    logger,
    now: clock.monotonic,
    wallNow: clock.now,
    timers: clock.timers,
    userAgent: 'gladys-cartesia/test',
  });
  if (connect) {
    await app.start();
    await settle();
  }
  return { app, gladys, store, api, clock, logger };
}

/** The last connection status: [connected, english message]. */
export function lastStatus(gladys) {
  const s = gladys.fake.connectionStatus;
  return s ? [s.connected, s.message?.en ?? ''] : undefined;
}

export { settle };
