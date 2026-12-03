// -----------------------------------------------------------------------------
// src/cartesia.js with Node's real fetch against a local HTTP server playing the
// Cartesia REST API (POST /tts/bytes, after docs.cartesia.ai): the request
// sent, the error classes and codes, the bounds on the answer, no redirect
// followed, no retry.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {
  SpeechError,
  buildBody,
  classifyNetwork,
  classifyStatus,
  createSpeech,
  errorCodeOf,
  looksLikeMp3,
} from '../src/cartesia.js';
import { API_VERSION, ENDPOINT } from '../src/constants.js';
import { KEY, VOICE_FR } from './helpers/app.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** A Cartesia on 127.0.0.1: `handler(req, body, res)`; `requests` records each one. */
async function fakeCartesia(handler) {
  const srv = { requests: [], sockets: new Set() };
  srv.server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      srv.requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, body, res);
    });
  });
  srv.server.on('connection', (s) => {
    srv.sockets.add(s);
    s.on('close', () => srv.sockets.delete(s));
  });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  srv.url = `http://127.0.0.1:${srv.server.address().port}/tts/bytes`;
  // Bounded: a test fails, never hangs, even on a loaded machine.
  srv.close = () => {
    for (const s of srv.sockets) s.destroy();
    srv.server.closeAllConnections();
    return Promise.race([
      new Promise((resolve) => srv.server.close(resolve)),
      new Promise((resolve) => setTimeout(resolve, 2000).unref()),
    ]);
  };
  return srv;
}

const clientFor = (srv) =>
  createSpeech({ key: KEY, endpoint: srv.url, userAgent: `gladys-cartesia/${pkg.version}` });

const request = (signal = AbortSignal.timeout(10_000)) => ({
  text: 'Bonjour',
  voice: VOICE_FR,
  model: 'sonic-3.6',
  speed: '1',
  language: 'fr',
  signal,
});

test('the endpoint is the official one', () => {
  assert.equal(ENDPOINT, 'https://api.cartesia.ai/tts/bytes');
  assert.match(API_VERSION, /^20\d\d-\d\d-\d\d$/);
});

test('one POST with the Bearer key, the version header, JSON and the user agent; the MP3 back', async (t) => {
  const srv = await fakeCartesia((req, body, res) => {
    res.writeHead(200, { 'content-type': 'audio/mpeg', 'transfer-encoding': 'chunked' });
    res.end(Buffer.from('ID3-audio'));
  });
  t.after(() => srv.close());
  const out = await clientFor(srv).synthesize(request());
  assert.equal(out.audio.toString(), 'ID3-audio');
  assert.deepEqual(Object.keys(out), ['audio']);
  const [req] = srv.requests;
  assert.equal(req.method, 'POST');
  assert.equal(req.url, '/tts/bytes');
  assert.deepEqual(JSON.parse(req.body), {
    model_id: 'sonic-3.6',
    transcript: 'Bonjour',
    voice: { id: VOICE_FR },
    output_format: { container: 'mp3', sample_rate: 44100, bit_rate: 128000 },
    language: 'fr',
  });
  assert.equal(req.headers.authorization, `Bearer ${KEY}`);
  assert.equal(req.headers['content-type'], 'application/json');
  assert.equal(req.headers['cartesia-version'], API_VERSION);
  assert.equal(req.headers.model, undefined);
  assert.equal(req.headers['user-agent'], `gladys-cartesia/${pkg.version}`);
});

test('the body: generation_config only for a speed other than 1', () => {
  const plain = buildBody({
    text: 'Hi',
    voice: VOICE_FR,
    model: 'sonic-3',
    speed: '1',
    language: 'en',
  });
  assert.equal('generation_config' in plain, false);
  assert.equal(plain.model_id, 'sonic-3');
  assert.equal(plain.language, 'en');
  const at = (speed) => buildBody({ text: 'Hi', voice: VOICE_FR, speed, language: 'en' });
  assert.deepEqual(at('1.25').generation_config, { speed: 1.25 });
  assert.deepEqual(at('0.8').generation_config, { speed: 0.8 });
});

test('looksLikeMp3: an ID3 tag or a frame sync', () => {
  assert.ok(looksLikeMp3(Buffer.from('ID3x')));
  assert.ok(looksLikeMp3(Buffer.from([0xff, 0xfb, 0x90, 0x00])));
  assert.ok(!looksLikeMp3(Buffer.from('{"a":1}')));
  assert.ok(!looksLikeMp3(Buffer.from([0xff])));
  assert.ok(!looksLikeMp3(Buffer.from([0xff, 0x1f, 0x00])));
});

test('the HTTP statuses, classified; only a 401 is a refusal (402 is no credit); a text body never read', async (t) => {
  const answers = [
    [401, 'refused'],
    [402, 'no_credit'],
    [403, 'denied'],
    [422, 'invalid'],
    [429, 'throttled'],
    [500, 'unavailable'],
    [502, 'unavailable'],
    [503, 'unavailable'],
    [400, 'invalid'],
    [415, 'invalid'],
    [404, 'invalid'],
  ];
  let i = 0;
  const srv = await fakeCartesia((req, body, res) => {
    const [status] = answers[i];
    res.writeHead(status, {
      'content-type': 'text/plain',
      ...(status === 429 ? { 'retry-after': '120' } : {}),
      ...(status === 503 ? { 'retry-after': 'soon' } : {}),
    });
    // Cartesia may quote the request: never shown.
    res.end(`Bad: Bonjour ${KEY}\r\nX: y`);
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  for (; i < answers.length; i += 1) {
    const [status, kind] = answers[i];
    const err = await speech.synthesize(request()).then(
      () => assert.fail('resolved'),
      (e) => e,
    );
    assert.ok(err instanceof SpeechError, String(status));
    assert.equal(err.kind, kind, String(status));
    assert.equal(err.status, status);
    if (status === 429) assert.equal(err.retryAfterMs, 120_000);
    if (status === 503) assert.equal(err.retryAfterMs, undefined);
    // Only the documented refusals of the request are "not processed".
    assert.equal(err.processed, ![400, 401, 404, 422].includes(status), String(status));
    const shown = `${err.message} ${err.detail ?? ''} ${err.code ?? ''}`;
    assert.ok(!shown.includes('Bonjour') && !shown.includes(KEY), shown);
  }
  // No retry: one request per call (a retry may be billed twice).
  assert.equal(srv.requests.length, answers.length);
});

test('a redirect is never followed (the Authorization header would go with it)', async (t) => {
  const other = await fakeCartesia((req, body, res) => {
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    res.end('ID3');
  });
  t.after(() => other.close());
  const srv = await fakeCartesia((req, body, res) => {
    res.writeHead(307, { location: other.url.replace('127.0.0.1', 'localhost') });
    res.end();
  });
  t.after(() => srv.close());
  const err = await clientFor(srv)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
  assert.equal(other.requests.length, 0);
});

test('an answer too large is cut at 5 MB; not MP3 or empty is refused, and counted as sent', async (t) => {
  let mode = 'huge';
  const srv = await fakeCartesia((req, body, res) => {
    if (mode === 'declared') {
      // 64 MB announced, a few bytes sent, then silence: refused on the header,
      // without waiting for a body that never comes.
      res.writeHead(200, {
        'content-type': 'audio/mpeg',
        'content-length': String(64 * 1024 * 1024),
      });
      res.write(Buffer.from('ID3'));
    } else if (mode === 'huge') {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      const chunk = Buffer.alloc(256 * 1024, 1);
      let sent = 0;
      const pump = () => {
        while (sent < 64 * 1024 * 1024 && !res.destroyed) {
          sent += chunk.length;
          if (!res.write(chunk)) return res.once('drain', pump);
        }
        res.end();
      };
      res.on('close', () => (srv.sentBeforeClose = sent));
      pump();
    } else if (mode === 'json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"not":"audio"}');
    } else {
      res.writeHead(200, { 'content-type': 'audio/mpeg' });
      res.end();
    }
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  let err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'too_large');
  // May have been billed: no status, so the app keeps it counted.
  assert.equal(err.status, undefined);
  // The read stopped: the server saw the answer dropped (5 s at most) before 32 MB.
  const until = performance.now() + 5000;
  while (srv.sentBeforeClose === undefined && performance.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(srv.sentBeforeClose < 32 * 1024 * 1024, `${srv.sentBeforeClose}`);
  mode = 'declared';
  err = await speech.synthesize(request(AbortSignal.timeout(2000))).catch((e) => e);
  assert.equal(err.kind, 'too_large');
  mode = 'json';
  err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
  assert.equal(err.status, undefined);
  mode = 'empty';
  err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
});

test('a silent Cartesia is aborted by the signal; a refused connection was never sent', async (t) => {
  const srv = await fakeCartesia(() => {}); // never answers
  t.after(() => srv.close());
  const started = performance.now();
  const err = await clientFor(srv)
    .synthesize(request(AbortSignal.timeout(300)))
    .catch((e) => e);
  assert.equal(err.kind, 'timeout');
  assert.ok(performance.now() - started < 5000);

  // A body that stalls after the headers is cut too.
  const stall = await fakeCartesia((req, body, res) => {
    res.writeHead(200, { 'content-type': 'audio/mpeg' });
    res.write(Buffer.from('ID3'));
  });
  t.after(() => stall.close());
  const cut = await clientFor(stall)
    .synthesize(request(AbortSignal.timeout(300)))
    .catch((e) => e);
  assert.equal(cut.kind, 'timeout');

  const closed = await fakeCartesia(() => {});
  await closed.close();
  const net = await clientFor(closed)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(net.kind, 'network');
  assert.equal(net.code, 'ECONNREFUSED');
  assert.equal(net.sent, false);
});

test('a connection cut after the request is sent: one request, network, sent', async (t) => {
  const srv = await fakeCartesia((req) => req.socket.destroy());
  t.after(() => srv.close());
  const err = await clientFor(srv)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(err.kind, 'network');
  assert.equal(err.sent, true);
  assert.equal(srv.requests.length, 1);
});

test('classify: unknown codes kept out, not-sent codes recognised', () => {
  const odd = classifyNetwork(
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'x\r\ny' } }),
  );
  assert.equal(odd.code, 'network');
  assert.equal(odd.sent, true);
  const dns = classifyNetwork(
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
  );
  assert.equal(dns.sent, false);
  // A connection that could not be made in time: nothing left this machine.
  const connect = classifyNetwork(
    Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }),
  );
  assert.equal(connect.kind, 'network');
  assert.equal(connect.code, 'UND_ERR_CONNECT_TIMEOUT');
  assert.equal(connect.sent, false);
  assert.equal(connect.processed, false);
  const aborted = classifyNetwork(new Error('x'), AbortSignal.abort());
  assert.equal(aborted.kind, 'timeout');
  assert.equal(classifyStatus(302).kind, 'bad_answer');
  assert.equal(classifyStatus(0).kind, 'bad_answer');
  assert.equal(classifyStatus(0).code, 'redirect');
  assert.equal(classifyStatus(200, undefined, 'opaqueredirect').kind, 'bad_answer');
  assert.equal(classifyStatus(401).detail, undefined);
});

test('a JSON error body: only a documented error_code is taken, never the message', async (t) => {
  const answers = [
    [429, { error_code: 'quota_exceeded' }, 'no_credit', true],
    [429, { error_code: 'concurrency_limited' }, 'throttled', true],
    [400, { error_code: 'voice_not_found' }, 'invalid', false],
    [400, { error_code: 'quota_exceeded' }, 'no_credit', false],
    [400, { error_code: 'made_up\r\nX: y' }, 'invalid', false],
    [400, { error_code: null }, 'invalid', false],
    [422, 'not json', 'invalid', false],
  ];
  let i = 0;
  const srv = await fakeCartesia((req, body, res) => {
    const [status, payload] = answers[i];
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(
      typeof payload === 'string'
        ? payload
        : JSON.stringify({ ...payload, title: 'T', message: `Bonjour ${KEY}`, request_id: 'r' }),
    );
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  for (; i < answers.length; i += 1) {
    const [status, payload, kind, processed] = answers[i];
    const err = await speech.synthesize(request()).catch((e) => e);
    assert.equal(err.kind, kind, JSON.stringify(payload));
    assert.equal(err.processed, processed, JSON.stringify(payload));
    const code = typeof payload === 'object' ? payload.error_code : null;
    if (code === 'voice_not_found') assert.equal(err.detail, 'HTTP 400, voice_not_found');
    const shown = `${err.message} ${err.detail ?? ''} ${err.code ?? ''}`;
    assert.ok(
      !shown.includes('Bonjour') && !shown.includes(KEY) && !shown.includes('made_up'),
      shown,
    );
    assert.ok(shown.includes(`HTTP ${status}`), shown);
  }
  assert.equal(
    errorCodeOf(Buffer.from('{"error_code":"voice_model_mismatch"}')),
    'voice_model_mismatch',
  );
  assert.equal(errorCodeOf(Buffer.from('{')), undefined);
  assert.equal(errorCodeOf(Buffer.from('null')), undefined);
});

test('an endless JSON error body is cut at 4 KB: still classified, quickly', async (t) => {
  let closed = false;
  const srv = await fakeCartesia((req, body, res) => {
    res.writeHead(429, { 'content-type': 'application/json' });
    res.write('{"error_code":"quota_exceeded","message":"');
    const chunk = Buffer.alloc(64 * 1024, 65);
    const timer = setInterval(() => res.write(chunk), 5);
    res.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
  });
  t.after(() => srv.close());
  const started = performance.now();
  const err = await clientFor(srv)
    .synthesize(request(AbortSignal.timeout(3000)))
    .catch((e) => e);
  // The code could not be read: a 429 is a throttling, counted as sent.
  assert.equal(err.kind, 'throttled');
  assert.equal(err.processed, true);
  assert.ok(performance.now() - started < 1500);
  const until = performance.now() + 2000;
  while (!closed && performance.now() < until) await new Promise((r) => setTimeout(r, 20));
  assert.ok(closed, 'the server saw the answer dropped');
});

test('the body of a text error answer is never read: an endless 400 is dropped at once', async (t) => {
  let closed = false;
  const srv = await fakeCartesia((req, body, res) => {
    res.writeHead(400, { 'content-type': 'text/plain' });
    const chunk = Buffer.alloc(64 * 1024, 65);
    const timer = setInterval(() => res.write(chunk), 5);
    res.on('close', () => {
      closed = true;
      clearInterval(timer);
    });
  });
  t.after(() => srv.close());
  const started = performance.now();
  const err = await clientFor(srv)
    .synthesize(request(AbortSignal.timeout(3000)))
    .catch((e) => e);
  assert.equal(err.kind, 'invalid');
  assert.ok(performance.now() - started < 1500);
  const until = performance.now() + 2000;
  while (!closed && performance.now() < until) await new Promise((r) => setTimeout(r, 20));
  assert.ok(closed, 'the server saw the answer dropped');
});

test('an MP3 under another usual name, octet-stream or none is accepted; HTML or non-MP3 bytes are not', async (t) => {
  let type = 'audio/mp3';
  let bytes = 'ID3';
  const srv = await fakeCartesia((req, body, res) => {
    res.writeHead(200, type === null ? {} : { 'content-type': type });
    res.end(bytes);
  });
  t.after(() => srv.close());
  const speech = clientFor(srv);
  for (type of [
    'audio/mp3',
    'Audio/MPEG; codec=mp3',
    'audio/mpeg3',
    'application/octet-stream',
    null,
  ]) {
    assert.equal((await speech.synthesize(request())).audio.toString(), 'ID3', String(type));
  }
  type = 'text/html';
  assert.equal((await speech.synthesize(request()).catch((e) => e)).kind, 'bad_answer');
  type = 'application/octet-stream';
  bytes = 'RIFF....WAVE';
  const err = await speech.synthesize(request()).catch((e) => e);
  assert.equal(err.kind, 'bad_answer');
  assert.equal(err.code, 'not_mp3');
});

test('a text error body is never parsed, even when it looks like JSON', async (t) => {
  const srv = await fakeCartesia((req, body, res) => {
    res.writeHead(429, { 'content-type': 'text/plain' });
    res.end('{"error_code":"quota_exceeded"}');
  });
  t.after(() => srv.close());
  const err = await clientFor(srv)
    .synthesize(request())
    .catch((e) => e);
  assert.equal(err.kind, 'throttled');
  assert.equal(err.code, 'HTTP 429');
});
