// -----------------------------------------------------------------------------
// The app on a REAL moving clock (sped up 5 times: 1 s real = 5 s simulated):
// an unreadable /data read again every 10 s (never early, up to 1.5 s real
// late under load), a synthesis aborted at 25 s (never early, before the 30 s
// of Gladys: up to 0.98 s real late), nothing left running after stop. Every
// wait has a real budget far above what it needs (a loaded VM, observed:
// 0.3 s real late at ×20).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { CartesiaApp } from '../src/app.js';
import { createMemoryStore } from '../src/store.js';
import { realClock, waitFor } from './helpers/clock.js';
import { CONFIG, SELECTOR, fakeSpeech, hangUntilAbort, memoryLogger } from './helpers/app.js';

const SPEED = 5;

/** Rejects after `ms` real milliseconds (a wait that fails, never hangs). */
const budget = (promise, ms, what) =>
  Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms).unref(),
    ),
  ]);

test('real clock: /data read again every 10 s; a request aborted at 25 s; nothing after stop', async (t) => {
  const clock = realClock({ speed: SPEED });
  const store = createMemoryStore();
  store.unreadable = true;
  const reads = [];
  const load = store.load;
  store.load = () => {
    reads.push(clock.monotonic());
    return load();
  };
  const api = fakeSpeech(hangUntilAbort);
  const gladys = createFakeGladys({ selector: SELECTOR, config: CONFIG });
  const app = new CartesiaApp({
    gladys,
    store,
    createSpeech: api.create,
    logger: memoryLogger(),
    now: clock.monotonic,
    wallNow: clock.now,
    timers: clock.timers,
  });
  t.after(async () => {
    await Promise.race([app.stop(), new Promise((resolve) => setTimeout(resolve, 500))]);
    clock.close();
  });
  await app.start();
  const started = clock.monotonic();
  let answeredAt;
  const ack = gladys.fake.ttsSynthesize('Hello', 'en').then((r) => {
    answeredAt = clock.monotonic();
    return r;
  });
  // 30 s simulated = 6 s real; 30 s real allowed.
  await waitFor(() => reads.length >= 4, '4 reads of /data', 30_000);
  const gaps = reads.slice(1).map((at, i) => at - reads[i]);
  for (const gap of gaps) assert.ok(gap >= 9_900 && gap <= 17_500, `gap ${gap}`);
  // The hanging request: aborted at 25 s (never early), well before the 30 s of Gladys.
  const result = await budget(ack, 30_000, 'the answer');
  const took = answeredAt - started;
  assert.equal(result.success, false);
  assert.ok(took >= 24_900 && took <= 29_900, `took ${took}`);
  assert.equal(api.calls[0].signal.aborted, true);

  await budget(app.stop(), 10_000, 'stop');
  const count = reads.length;
  await new Promise((resolve) => setTimeout(resolve, 3000)); // 15 s simulated: one period and a half
  assert.equal(reads.length, count, 'no read after stop');
  assert.equal(clock.live, 0, 'no timer left');
});
