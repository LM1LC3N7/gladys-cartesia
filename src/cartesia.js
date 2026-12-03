// -----------------------------------------------------------------------------
// Cartesia text to speech through its official REST API
// (POST https://api.cartesia.ai/tts/bytes, the API key as a Bearer token, the
// `Cartesia-Version` header, JSON in, MP3 out). One request per call, never
// retried (a retried synthesis may be billed twice and the answer has to fit
// the Gladys deadline); redirects never followed (the Authorization header
// would follow them); the clip read no further than 5 MB, an error body no
// further than 4 KB and only for its documented `error_code`. Every failure
// becomes a SpeechError whose `kind` drives the app; its message never
// carries the key nor the body of the answer (it may quote the text).
// -----------------------------------------------------------------------------

import {
  API_VERSION,
  ENDPOINT,
  MAX_AUDIO_BYTES,
  MAX_ERROR_BYTES,
  MP3_BIT_RATE,
  MP3_SAMPLE_RATE,
} from './constants.js';

export class SpeechError extends Error {
  /**
   * @param {'refused'|'denied'|'no_credit'|'throttled'|'unavailable'|'invalid'|'timeout'|'network'|'bad_answer'|'too_large'} kind
   */
  constructor(kind, { status, code, detail, retryAfterMs, sent = true, processed = true } = {}) {
    super(`Cartesia: ${kind}${code ? ` (${code})` : ''}`);
    this.name = 'SpeechError';
    this.kind = kind;
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.retryAfterMs = retryAfterMs;
    // false only when the request certainly never reached Cartesia.
    this.sent = sent;
    // false only when it never left, or for a refusal of the request assumed
    // made before any synthesis (400, 401, 404, 422). Anything else may be billed.
    this.processed = processed;
  }
}

// The connection itself failed: nothing left this machine.
const NOT_SENT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
]);

// The OpenAPI says `audio/*`: an MP3 type, a generic binary one or none, then
// the first bytes must be an MP3.
const AUDIO_TYPES = new Set([
  '',
  'audio/mpeg',
  'audio/mp3',
  'audio/mpeg3',
  'audio/x-mpeg',
  'audio/x-mp3',
  'application/octet-stream',
]);

/** The `error_code` values of the "API Errors" page shown by name; any other is not shown. */
export const KNOWN_CODES = new Set([
  'quota_exceeded',
  'concurrency_limited',
  'voice_model_mismatch',
  'voice_not_found',
  'model_not_found',
  'language_not_supported',
  'plan_upgrade_required',
]);

/**
 * A refusal of the request assumed made before any synthesis: Cartesia only
 * says, in general, "errors will not consume credits" (pricing page); no
 * status is listed. Every other error status stays counted.
 */
const NOT_PROCESSED = new Set([400, 401, 404, 422]);

/** An MP3 starts with an ID3 tag or an MPEG audio frame sync (11 bits set). */
export function looksLikeMp3(buf) {
  if (buf.length < 3) return false;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true; // "ID3"
  return buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
}

/** Seconds of a Retry-After header (numbers only), bounded by the caller. */
function retryAfterOf(headers) {
  const raw = headers?.get?.('retry-after');
  if (typeof raw !== 'string' || !/^\d{1,6}$/.test(raw.trim())) return undefined;
  return Number(raw.trim()) * 1000;
}

/** The documented `error_code` of an error body, or undefined (never the message). */
export function errorCodeOf(buf) {
  try {
    const code = JSON.parse(buf.toString('utf8'))?.error_code;
    return typeof code === 'string' && KNOWN_CODES.has(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

/** The SpeechError of an HTTP status other than 200 and its `error_code` (if any). */
export function classifyStatus(status, headers, type, errorCode) {
  // `redirect: 'manual'` gives an opaque redirect (type "opaqueredirect",
  // status 0): a 3xx the integration never follows. May have been billed.
  if (type === 'opaqueredirect' || status === 0) {
    return new SpeechError('bad_answer', { status: 0, code: 'redirect' });
  }
  const code = errorCode ? `HTTP ${status}, ${errorCode}` : `HTTP ${status}`;
  const processed = !NOT_PROCESSED.has(status);
  // No credit left (overages disabled), whatever the status: a pause.
  if (errorCode === 'quota_exceeded' || status === 402) {
    return new SpeechError('no_credit', {
      status,
      code,
      processed,
      retryAfterMs: retryAfterOf(headers),
    });
  }
  // 401: the key is wrong, deleted, or an admin key (not accepted by TTS).
  if (status === 401) return new SpeechError('refused', { status, code, processed });
  // 403: never a refusal of the key.
  if (status === 403) return new SpeechError('denied', { status, code, processed });
  if (status === 429) {
    return new SpeechError('throttled', { status, code, retryAfterMs: retryAfterOf(headers) });
  }
  if (status >= 500) {
    return new SpeechError('unavailable', { status, code, retryAfterMs: retryAfterOf(headers) });
  }
  if (status >= 300 && status < 400) return new SpeechError('bad_answer', { status, code });
  // 400, 404, 422, others: the voice, the model, the language, the request.
  return new SpeechError('invalid', { status, code, detail: code, processed });
}

/** The SpeechError of a failed fetch (no HTTP answer). */
export function classifyNetwork(err, signal) {
  if (err instanceof SpeechError) return err;
  if (signal?.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return new SpeechError('timeout', { code: 'timeout' });
  }
  const code = err?.cause?.code ?? err?.code;
  const known = typeof code === 'string' && /^[A-Z_]{2,40}$/.test(code) ? code : 'network';
  const sent = !NOT_SENT.has(code);
  return new SpeechError('network', { code: known, sent, processed: sent });
}

/** Reads a fetch body to a Buffer, never past `max` bytes; `signal` aborts it. */
export async function readBounded(body, max, signal) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        reader.cancel().catch(() => {});
        throw new SpeechError('too_large', { code: 'too_large' });
      }
      chunks.push(value);
    }
  } catch (err) {
    if (err instanceof SpeechError) throw err;
    reader.cancel().catch(() => {});
    throw classifyNetwork(err, signal);
  }
  return Buffer.concat(chunks, size);
}

/** The `error_code` of an error answer, read within 4 KB; undefined when unreadable. */
async function errorCodeOfBody(res, signal) {
  const type = String(res.headers.get('content-type') ?? '').toLowerCase();
  if (!type.includes('json')) {
    res.body?.cancel().catch(() => {});
    return undefined;
  }
  try {
    return errorCodeOf(await readBounded(res.body, MAX_ERROR_BYTES, signal));
  } catch {
    return undefined;
  }
}

/** The JSON body of a request (only documented fields). */
export function buildBody({ text, voice, model, speed, language }) {
  const body = {
    model_id: model,
    transcript: text,
    voice: { id: voice },
    output_format: { container: 'mp3', sample_rate: MP3_SAMPLE_RATE, bit_rate: MP3_BIT_RATE },
    language,
  };
  if (speed !== '1') body.generation_config = { speed: Number(speed) };
  return body;
}

/**
 * One client per key: `synthesize` resolves `{ audio }` (Cartesia does not
 * say how many credits it billed: the app counts them).
 * @param {{ key: string, endpoint?: string, userAgent: string, fetch?: typeof fetch }} options
 */
export function createSpeech({ key, endpoint = ENDPOINT, userAgent, fetch: fetchImpl = fetch }) {
  return {
    /** @param {{ text: string, voice: string, model: string, speed: string, language: string, signal: AbortSignal }} request */
    async synthesize({ text, voice, model, speed, language, signal }) {
      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Cartesia-Version': API_VERSION,
            'Content-Type': 'application/json',
            'User-Agent': userAgent,
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify(buildBody({ text, voice, model, speed, language })),
          redirect: 'manual',
          signal,
        });
      } catch (err) {
        throw classifyNetwork(err, signal);
      }
      if (res.status !== 200 || res.type === 'opaqueredirect') {
        const errorCode =
          res.type === 'opaqueredirect' || res.status === 0
            ? undefined
            : await errorCodeOfBody(res, signal);
        throw classifyStatus(res.status, res.headers, res.type, errorCode);
      }
      const type = String(res.headers.get('content-type') ?? '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!AUDIO_TYPES.has(type)) {
        res.body?.cancel().catch(() => {});
        throw new SpeechError('bad_answer', { code: 'content_type' });
      }
      const length = Number(res.headers.get('content-length'));
      if (Number.isFinite(length) && length > MAX_AUDIO_BYTES) {
        res.body?.cancel().catch(() => {});
        throw new SpeechError('too_large', { code: 'too_large' });
      }
      const audio = await readBounded(res.body, MAX_AUDIO_BYTES, signal);
      if (audio.length === 0) throw new SpeechError('bad_answer', { code: 'empty' });
      if (!looksLikeMp3(audio)) throw new SpeechError('bad_answer', { code: 'not_mp3' });
      return { audio };
    },
    destroy() {},
  };
}
