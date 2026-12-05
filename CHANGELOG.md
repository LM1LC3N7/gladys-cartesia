# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.2] - 2026-12-05

### Changed

- Cover: the official logo of Cartesia (with its trademark notice)

## [0.1.1] - 2026-12-03

### Added

- First version: Cartesia as the text-to-speech provider of Gladys (type
  `tts`, Gladys 5.3.0+), with the API key of the user’s own account
  (official REST API `POST /tts/bytes`, `Cartesia-Version: 2026-08-14`,
  MP3 44.1 kHz 128 kbit/s).
- One Cartesia voice per language (French, English, German), given by its
  identifier or the address of its page (the default language one required);
  model `sonic-3.6`, `sonic-3.5` or `sonic-3`; speaking speed.
- Cost guards: each text cut to a character bound (1,000 by default), a limit
  in credits over any 24 hours (sliding window) kept in `/data` (10,000 by
  default, 1.25 credits counted per character), 2 requests in 24 hours while
  `/data` is unread or unwritable, clips replayed from memory for the same
  text, voice, model and speed, identical requests at the same moment sharing
  one request, no retry, at most 2 requests at once. Only a request that never
  left, or one refused with 400, 401, 404 or 422 (assumed rejected before any
  synthesis), is given back.
- An admin key refused before sending; a key refused (HTTP 401) never sent
  again until it changes or the Test button succeeds; a pause after a
  throttling, a server error or no credit left (`quota_exceeded`, HTTP 402;
  60 s doubled up to 1 h, `Retry-After` up to 6 h), kept across a restart.
- `/data` that cannot be read (denied, I/O error, a directory, over 1 MB) is
  never taken as empty (the reserve budget applies); a torn or foreign file is
  set aside as `cartesia.json.bad`. A new API key is always tried, after a
  restart too.
- "Test the voice" button.

[Unreleased]: https://github.com/LM1LC3N7/gladys-cartesia/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/LM1LC3N7/gladys-cartesia/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-cartesia/releases/tag/v0.1.1
