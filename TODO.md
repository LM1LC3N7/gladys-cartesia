# TODO

## Before announcing

- [ ] Test on a real Gladys 5.3+ with a real Cartesia account (the Free plan
      is enough): the Test button, a "Play a notification" scene action on a
      Sonos or Cast speaker, a wrong key, an admin key, an unknown voice
      identifier, an account out of credits.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Add the `gladys-assistant-integration` topic to publish in the store
      (after the first release: the store validator needs the GHCR image).
- [ ] Store fields left out of the manifest on purpose (Louis' rule):
      keywords `Cartesia`, `Sonic`, `TTS`, `text-to-speech`, `voice cloning`,
      `synthèse vocale`; no `countries` (worldwide).

## To confirm on a real account (built without one)

- [ ] The `Content-Type` of the clip (the OpenAPI says `audio/*`; MP3 types,
      `application/octet-stream` or none are accepted, then the first bytes
      must be an ID3 tag or an MPEG frame sync).
- [ ] The status of an out-of-credits account (`quota_exceeded`: assumed 402
      or 429; either pauses as "no credit") and of an unknown voice
      (`voice_not_found`, 400 or 404 expected: "invalid", refunded).
- [ ] What Cartesia really bills per character (accents, emoji, numbers
      expanded by its normalizer): 1.25 per UTF-16 unit is counted; lower it
      only if the usage page shows it is safely above.
- [ ] The status of an admin key on `/tts/bytes` (401 or 403): refused in the
      configuration already by its `sk_car_admin_` prefix.
- [ ] That 400, 401, 404 and 422 are not billed: given back on the general
      sentence of the pricing page, "errors will not consume credits"; the
      docs list no status as unbilled (422 is named nowhere). If the usage
      page shows one billed, count it.

## Later

- More languages than the three of the Gladys interface, if Gladys starts
  sending them (Sonic speaks about 40).
- Cache of the clips in `/data` (today in memory only, lost at a restart).
- Emotion and volume (`generation_config`) as options.

## Decisions

- **Logo (2026-12-05)**: allowed. cartesia.ai/brand (guidelines: logo unaltered, dark on light) and cartesia.ai/brand/cartesia-logo-primary.svg, used unchanged on a white card.
- **0.1.0 set by hand** in package.json, package-lock.json and the manifest
  (`docker_image` `ghcr.io/lm1lc3n7/gladys-cartesia:0.1.0`); the Release
  workflow takes over afterwards. No version is pinned in the tests nor in
  `src/` (the User-Agent reads package.json).
- **`gladys_version: ">=5.3.0"`**: the `tts` type arrived with Gladys 5.3.0.
- **Built on gladys-fish-audio** (approved; same structure and guards:
  `/data`, queue, pause, refusal prints, cache, status, reserve budget).
- **No reference code**: the public REST API documentation only
  (docs.cartesia.ai, read 2026-12-03); the Cartesia SDKs are not used nor
  read. No key here: everything is tested against local imitations.
- **REST API through Node's `fetch`**: `POST /tts/bytes` with
  `Authorization: Bearer`, `Cartesia-Version: 2026-08-14` (the version of the
  docs read), JSON body with documented fields only: `model_id`,
  `transcript`, `voice: { id }`, `output_format` (mp3, 44,100 Hz,
  128,000 bit/s), `language`, `generation_config.speed` (only when not 1).
- **`redirect: 'manual'`**: fetch would carry the Authorization header to a
  redirect target; a 3xx is a bad answer, counted (may have been billed).
- **No retry anywhere**: a retried synthesis may be billed twice and the
  answer must fit the 30 s of Gladys (25 s budget).
- **Models**: `sonic-3.6` (default), `sonic-3.5`, `sonic-3`; not
  `sonic-latest` (moves without notice). Speeds 0.8 to 1.25 (Cartesia
  accepts 0.6 to 1.5).
- **Voices**: one identifier per language (a UUID, or the address of its page
  on play.cartesia.ai/voices, nothing else). The default language's is
  required (Cartesia needs a voice in every request); another language left
  empty uses it with that `language`. Not checked at start-up.
- **Counted credits, never below the bill** (lesson of wave 2): Cartesia
  bills "about 1 credit per character", varying with its pre-processing; the
  integration counts `ceil(1.25 × UTF-16 length)` per request, at least the
  number of characters, rounded up.
- **24 sliding hours, not a calendar day** (brief of lot 27: cap per sliding
  24 hours): buckets of one minute on the monotonic clock, each expiring 24 h
  after its last request (never before any of its credits is 24 h old),
  written to `/data` by wall time; a time ahead of the clock is counted from
  now (never dropped early); more than 2,880 buckets collapse into one.
- **What stays counted** (lesson of wave 2): only a request that never left
  (connection refused, DNS, connect timeout) or one refused with 400, 401,
  404 or 422 is given back. These four are assumed rejected before any
  synthesis, a deduction: Cartesia only says, in general, "errors will not
  consume credits" (pricing page), which would cover every status; no status
  is listed (to confirm, above). A 429, a 402, a 403, a 5xx, a 3xx, any other
  status, a timeout, a cut, an unusable 200 may have been billed: counted,
  never sent again.
- **Reserve budget** (rule § 5, lot 26): while /data was never read or its
  last write failed, only 2 requests in 24 hours leave (`FALLBACK_SENDS`),
  within the daily limit; checked before the queue, again after the write
  (a write that fails just before sending makes that request one of the two,
  or refuses it uncounted); a successful write empties the reserve list. A
  /data truly empty (ENOENT, first start) keeps the normal limit.
- **Texts bounded**: cut to `max_text_chars` (1,000 by default, 100 to
  2,000), at a space in the second half when there is one, never inside a
  character. Cut rather than refused: an alarm announcement half said beats
  none.
- **Only a 401 is a refusal**. An admin key (`sk_car_admin_` prefix) is
  refused in the configuration. `quota_exceeded` or a 402 pauses like a 429
  or a 5xx (60 s doubled up to 1 h) and says "no credit"; a 403 is "denied",
  never a refusal, no pause.
- **Refused key**: two 8-bit HMAC-SHA-256 prints (labels `a` and `b`) under a
  random salt in `/data`; the full hash in memory only, so a new key is always
  tried in the same process. After a restart, when the key is changed, the
  previous one (it matched the prints) is kept in memory as the refused one,
  so the new key is compared in full and always tried. Only a key already
  changed while Gladys was stopped is compared to the prints: it collides if
  both coincide (1/65,536), and the Test button clears it.
- **Error bodies**: a JSON error body is read up to 4 KB for its
  `error_code` only, kept only when it is one of the documented codes; the
  `message` is never read into a log or a status (it could quote the text).
  A non-JSON body is never read.
- **No call at start-up or on a schedule**: the key is checked by the first
  announcement or the Test button. The status says "Ready", not "Connected".
- **Cache**: 50 clips, 20 MB of base64, 7 days, in memory only; identical
  requests at the same moment share the request in flight; the language is
  part of the key.
- **No categories beyond `assistants`** (the spec of the `tts` type).
- **Concurrency 2** (the Free plan allows 2 TTS requests at once, 429 beyond).
- **Mutation check**: the 107 mutants of `scripts/mutants.json` are killed
  (2026-12-03, r1 corrections). The 24-hour filter when `/data` is loaded is
  NOT redundant: past 2,880 entries they are collapsed into one, old ones
  included (3,000 entries at 40 h and 1 at 1 h: 15,100 counted instead of
  100), tested. One guard is kept though its mutant is equivalent: the bucket
  check of a refund (a bucket already dropped no longer counts). A request
  joins the reserve budget only after the write, checked and taken at once
  (the earlier addition before the write was redundant, removed).
- **Real-clock test** at ×5 with wide margins (up to 1.5 s real late for a
  read, 0.98 s for the abort) and real budgets for every wait; it measures
  the periods of the retries and the abort, not a request budget (there is
  no rate limiter to measure).
- **Known limits, accepted**: the time left is taken before the write of
  /data (1 s at most), so an abort may fall at 26 s instead of 25 s (still
  under the 30 s of Gladys). A /data that does not parse is moved to `.bad`
  and the count starts empty with the full limit, without the reserve budget
  (the write is atomic: a torn file means a foreign or damaged volume).

## Next patch

- Review r2 (`_lots/lot27/reviews/cartesia-r2.md`): a corrupt /data set aside as `.bad` restarts empty without the spare budget (one-time overrun bounded by the daily limit); log a warning when the file is set aside and, to be the most prudent, keep the spare budget of 2 sends for 24 h after it.
