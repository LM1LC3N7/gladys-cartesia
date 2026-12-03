// -----------------------------------------------------------------------------
// Fixed values: the Cartesia models offered, the speeds, and the limits the
// integration holds itself to.
//
// From the Cartesia documentation (docs.cartesia.ai, December 2026): "Text-to-
// Speech (Bytes)" POST https://api.cartesia.ai/tts/bytes, the key as a Bearer
// token, a `Cartesia-Version` header; "Pricing": about 1 credit per character
// of transcript, "can vary slightly due to transcript pre-processing";
// "Concurrency": 2 TTS requests at once on the Free plan (429 beyond), 3 on
// Pro; "API Errors": a JSON body with an `error_code`.
// -----------------------------------------------------------------------------

export const ENDPOINT = 'https://api.cartesia.ai/tts/bytes';
/** The API version this integration was written against (the date of the docs read). */
export const API_VERSION = '2026-08-14';

/**
 * The models offered (`model_id`). `sonic-latest` is left out: it moves to a
 * new model without notice, and an unknown id is never sent.
 */
export const MODELS = ['sonic-3.6', 'sonic-3.5', 'sonic-3'];
export const DEFAULT_MODEL = 'sonic-3.6';

/** The Gladys languages, each with its own voice (Cartesia `language`). */
export const LANGUAGES = ['fr', 'en', 'de'];

/** `generation_config.speed` (Cartesia accepts 0.6 to 1.5); '1' sends none. */
export const SPEEDS = ['0.8', '0.9', '1', '1.1', '1.25'];

/** MP3 at 44.1 kHz, 128 kbit/s (Cartesia's defaults): small clips every speaker plays. */
export const MP3_SAMPLE_RATE = 44_100;
export const MP3_BIT_RATE = 128_000;

export const ACTIONS = { TEST: 'test_voice' };

/** The SDK caps the text at 2,000 characters; the characters sent are bounded again here. */
export const MAX_TEXT_CHARS = 2000;
export const DEFAULT_MAX_TEXT_CHARS = 1000;
export const MIN_MAX_TEXT_CHARS = 100;
export const MAX_MAX_TEXT_CHARS = 2000;

/**
 * Credits counted per character sent (UTF-16 code units, never fewer than the
 * characters a person sees). Cartesia bills "about 1 credit per character",
 * a little more or less after its pre-processing: a quarter more is counted,
 * so the limit is reached before the bill does.
 */
export const CREDITS_PER_CHAR = 1.25;

/** The clip the SDK accepts (decoded), read no further; an error body read no further than 4 KB. */
export const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
export const MAX_ERROR_BYTES = 4096;
/** Gladys waits 30 s for the ack: the whole answer fits in 25 s, queue included. */
export const DEADLINE_MS = 25_000;
/** Requests in flight at once (the Free plan allows 2); the others wait in a bounded queue. */
export const MAX_IN_FLIGHT = 2;
export const MAX_WAITING = 8;

/** Pause after a throttling, a server error or no credit: 60 s, doubled up to 1 h; a Retry-After up to 6 h. */
export const PAUSE_MIN_MS = 60_000;
export const PAUSE_MAX_MS = 3_600_000;
export const RETRY_AFTER_MAX_MS = 6 * 3_600_000;

/** Clips kept in memory (same text, same voice, same model, same speed: not billed twice). */
export const CACHE_MAX_ENTRIES = 50;
export const CACHE_MAX_CHARS = 20 * 1024 * 1024;
export const CACHE_TTL_MS = 7 * 24 * 3_600_000;

/** /data read again on this timer while it cannot be read; the first read waits this long. */
export const STORE_RETRY_MS = 10_000;
export const STORE_LOAD_BUDGET_MS = 2_000;
/** The count is written to /data before a request leaves, waited for this long at most. */
export const SAVE_BUDGET_MS = 1_000;
/** getConfig() retried without end: 5 s, doubled up to 60 s. */
export const CONFIG_RETRY_MIN_MS = 5_000;
export const CONFIG_RETRY_MAX_MS = 60_000;
/** A synthesis arriving before the configuration was read waits for it this long at most. */
export const CONFIG_WAIT_MS = 3_000;

/** The limit applies to any 24 hours (a sliding window), counted per minute. */
export const WINDOW_MS = 24 * 3_600_000;
export const BUCKET_MS = 60_000;
/** Daily limit in credits (estimated as above). */
export const DEFAULT_DAILY_LIMIT = 10_000;
export const MIN_DAILY_LIMIT = 500;
export const MAX_DAILY_LIMIT = 10_000_000;
/**
 * While /data was never read (unreadable, read-only volume, not mounted) or
 * cannot be written, the count may be lost at a restart: only this many
 * requests leave in 24 hours (each bounded by the maximum length of a text),
 * within the daily limit.
 */
export const FALLBACK_SENDS = 2;
