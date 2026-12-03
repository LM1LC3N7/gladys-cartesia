// -----------------------------------------------------------------------------
// Configuration: the values of the `config_schema`, checked. `readConfig`
// never throws: it returns `{ ok: true, ... }` or `{ ok: false, reason }`, the
// reason being an i18n key (an invalid value is never shown back).
// -----------------------------------------------------------------------------

import {
  DEFAULT_DAILY_LIMIT,
  DEFAULT_MAX_TEXT_CHARS,
  DEFAULT_MODEL,
  LANGUAGES,
  MAX_DAILY_LIMIT,
  MAX_MAX_TEXT_CHARS,
  MIN_DAILY_LIMIT,
  MIN_MAX_TEXT_CHARS,
  MODELS,
  SPEEDS,
} from './constants.js';

export const DEFAULTS = {
  model: DEFAULT_MODEL,
  default_language: 'en',
  speed: '1',
  daily_credit_limit: DEFAULT_DAILY_LIMIT,
  max_text_chars: DEFAULT_MAX_TEXT_CHARS,
};

// A Cartesia API key: letters, digits, `-` and `_`; no space, no control
// character (it goes in a header).
const KEY = /^[A-Za-z0-9_-]{16,256}$/;
// An admin key is refused by the text-to-speech endpoint (Cartesia, "API
// Conventions"): said before anything is sent.
const ADMIN_KEY = /^sk_car_admin_/;
// A Cartesia voice id: a UUID, alone or inside its page address
// (play.cartesia.ai/voices/<id>).
const VOICE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VOICE_URL =
  /^https:\/\/play\.cartesia\.ai\/voices\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/;

const text = (value) => (typeof value === 'string' ? value.trim() : '');
const pick = (value, allowed, fallback) => {
  // A choice that is not a string (a number, an array) is not a choice: refused.
  if (value !== undefined && value !== null && typeof value !== 'string') return { bad: true };
  const v = text(value);
  if (v === '') return { value: fallback };
  return allowed.includes(v) ? { value: v } : { bad: true };
};

/** The voice id of a field: '' when empty, undefined when invalid. */
export function voiceIdOf(value) {
  if (value !== undefined && value !== null && typeof value !== 'string') return undefined;
  const v = text(value).toLowerCase();
  if (v === '') return '';
  if (VOICE_ID.test(v)) return v;
  return VOICE_URL.exec(v)?.[1];
}

/** A whole number between min and max, or the fallback when empty; undefined when invalid. */
function intOf(raw, min, max, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  // Strict: '' or a decimal is not a number of characters.
  if (typeof raw === 'string' && !/^\d+$/.test(text(raw))) return undefined;
  const n = typeof raw === 'number' ? raw : Number(text(raw));
  if (!Number.isInteger(n) || n < min || n > max) return undefined;
  return n;
}

/**
 * @param {Record<string, unknown>} raw the values from Gladys
 */
export function readConfig(raw = {}) {
  const config = raw && typeof raw === 'object' ? raw : {};
  const key = text(config.api_key);
  if (!key) return { ok: false, reason: 'not_configured' };
  if (!KEY.test(key)) return { ok: false, reason: 'key_invalid' };
  if (ADMIN_KEY.test(key)) return { ok: false, reason: 'key_admin' };

  const model = pick(config.model, MODELS, DEFAULTS.model);
  if (model.bad) return { ok: false, reason: 'model_invalid' };
  const voices = {};
  for (const lang of LANGUAGES) {
    const id = voiceIdOf(config[`voice_${lang}`]);
    if (id === undefined) return { ok: false, reason: 'voice_invalid' };
    voices[lang] = id;
  }
  const language = pick(config.default_language, LANGUAGES, DEFAULTS.default_language);
  if (language.bad) return { ok: false, reason: 'language_invalid' };
  // Cartesia needs a voice in every request: the default language has one.
  if (!voices[language.value]) return { ok: false, reason: 'voice_missing' };
  const speed = pick(config.speed, SPEEDS, DEFAULTS.speed);
  if (speed.bad) return { ok: false, reason: 'speed_invalid' };

  const dailyLimit = intOf(
    config.daily_credit_limit,
    MIN_DAILY_LIMIT,
    MAX_DAILY_LIMIT,
    DEFAULTS.daily_credit_limit,
  );
  if (dailyLimit === undefined) return { ok: false, reason: 'limit_invalid' };
  const maxTextChars = intOf(
    config.max_text_chars,
    MIN_MAX_TEXT_CHARS,
    MAX_MAX_TEXT_CHARS,
    DEFAULTS.max_text_chars,
  );
  if (maxTextChars === undefined) return { ok: false, reason: 'max_text_invalid' };

  return {
    ok: true,
    key,
    model: model.value,
    voices,
    defaultLanguage: language.value,
    speed: speed.value,
    dailyLimit,
    maxTextChars,
  };
}

/** The Gladys language of a request ('fr', 'fr-FR', 'FR' -> 'fr'); the default otherwise. */
export function languageOf(config, language) {
  const lang = typeof language === 'string' ? language.slice(0, 2).toLowerCase() : '';
  return LANGUAGES.includes(lang) ? lang : config.defaultLanguage;
}

/**
 * The voice of a language: its own, else the one of the default language
 * (always set; Cartesia voices speak other languages with `language`).
 */
export function voiceOf(config, lang) {
  return config.voices[lang] || config.voices[config.defaultLanguage];
}
