# Cartesia for Gladys Assistant

Unofficial [Gladys Assistant](https://gladysassistant.com) integration, not
affiliated with Cartesia: a **text-to-speech provider** (manifest type
`tts`) that speaks the Gladys announcements with the **Cartesia Sonic** voices
(its voice library or your cloned voices), billed in credits (about 1 per
character) to your own Cartesia account.

- One Cartesia voice per language (French, English, German), the model
  (`sonic-3.6`, `sonic-3.5`, `sonic-3`) and the speaking speed;
- cost guards: each text cut to a character bound, a limit in credits over
  any 24 hours kept in `/data` (10,000 by default, 1.25 counted per
  character), a reserve budget of 2 requests in 24 hours while `/data` is
  unusable, the same sentence replayed from memory, no retry that could be
  billed twice;
- the official REST API (`POST /tts/bytes`, Bearer key, `Cartesia-Version`,
  JSON in, MP3 out) through Node's own `fetch`: no dependency beyond the
  Gladys SDK.

Needs Gladys 5.3.0 or later. Never tested with a real Cartesia account yet.

Documentation: [English](docs/en.md) · [Français](docs/fr.md).

## Development

```bash
npm install
npm test            # node --test
npm run lint
npm run format:check
npm run mutants     # mutation check of the guards (scripts/mutants.json), with memcap
npm run cover       # regenerates cover.png
```

Rules for contributors and coding assistants: [CLAUDE.md](CLAUDE.md).
Open points and decisions: [TODO.md](TODO.md).

## Credits and license

Apache-2.0 ([LICENSE](LICENSE)). See
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Cartesia and its logo are trademarks of Cartesia. This integration is unofficial and is not affiliated with, endorsed or sponsored by Cartesia.
