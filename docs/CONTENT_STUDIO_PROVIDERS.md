# Content Studio — AI provider setup

The AI Content Studio (`src/lib/ai-studio`) routes each **modality** across
several providers and falls back automatically. Live config can be stored in
the DB (`AiProviderConfig`, managed at **Team → Content Studio → AI Router**);
the environment variables below are the fallback and the source of API keys.

**Golden rule:** a provider with no key is reported as *not configured* and is
**skipped** by the router — it never silently breaks a generation, it just
won't appear. Configure **at least one TEXT provider** (Gemini is enough) or
the Studio cannot function at all.

Readiness for every key is shown in the **Studio dashboard banner** and on the
**AI Router** page (`getStudioReadiness()` in `src/lib/ai-studio/readiness.ts`).

## Minimum to go live

| Need | Set this |
|------|----------|
| Studio works at all (text: scripts, SEO, humanize, analysis) | `GEMINI_API_KEY` (or any one text key) |
| Thumbnails / image refinement | `OPENAI_API_KEY` and/or `GEMINI_API_KEY` |
| Voiceover (generic) | `OPENAI_API_KEY` |
| **Personal / cloned educator voice** | **`ELEVENLABS_API_KEY`** (required — the Studio refuses to downgrade a cloned voice to a generic one) |
| AI video clips | one of `RUNWAY_API_KEY`, `KLING_API_KEY`, `REPLICATE_API_TOKEN`, or `GEMINI_API_KEY` (Veo) |
| Scheduled research/competitor scan | `CRON_SECRET` + the cron registered in `vercel.json` |

## All keys by modality

### TEXT — scripts, SEO, humanize/refine, analysis, compare
Default is Gemini; others are fallbacks in priority order.
- `GEMINI_API_KEY` / `GEMINI_API_KEYS` (single key or comma-separated pool)
- `OPENAI_API_KEY` (+ optional `OPENAI_MODEL`, default `gpt-4o`)
- `XAI_API_KEY` (+ optional `XAI_MODEL`, `XAI_BASE_URL`)
- `GROQ_API_KEY` (+ optional `GROQ_MODEL`, `GROQ_BASE_URL`)
- `ANTHROPIC_API_KEY` (+ optional `ANTHROPIC_MODEL`)

`OPENAI_API_KEY`, `XAI_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY` also accept
a comma-separated list; keys are health-rotated like the Gemini pool.

### IMAGE — thumbnails, image refinement
- `OPENAI_API_KEY` — DALL·E 3 + `gpt-image-1` image-to-image
- `GEMINI_API_KEY` — Imagen 3 / Gemini image

### VOICE — voiceover + voice cloning
- `OPENAI_API_KEY` — OpenAI TTS (generic voices, no cloning)
- `ELEVENLABS_API_KEY` — ElevenLabs (cloning, stability/style controls); also powers ElevenLabs music/SFX
- `SARVAM_API_KEY` — Sarvam AI (native Hindi/Indian voices)

### VIDEO — AI clip generation (long-running)
- `RUNWAY_API_KEY`
- `KLING_API_KEY` (+ optional `KLING_BASE_URL`)
- `REPLICATE_API_TOKEN` (also powers Replicate MusicGen)
- Google Veo reuses `GEMINI_API_KEY`

> Note: video generation is currently advanced by **client-side polling**.
> Durable completion (cron drain + provider webhooks) is **Phase B** of the
> Content Studio 2.0 roadmap; until then, keep the Video tab open until a clip
> finishes.

### MUSIC — background music & SFX
- `ELEVENLABS_API_KEY` (reused) — ElevenLabs Sound & Music
- `REPLICATE_API_TOKEN` (reused) — MusicGen (check licence: non-commercial by default)
- `SUNO_API_KEY` — Suno (optional)

## Scheduled jobs

`CRON_SECRET` is the shared secret for every `/api/cron/*` route. In
production each cron rejects any request whose header is not
`Authorization: Bearer $CRON_SECRET`. Vercel Cron sends this header
automatically when `CRON_SECRET` is set on the project. If it is unset in
production, the crons return 401 and never run.

Content Studio cron: `/api/cron/content-studio/research` (daily `0 1 * * *`),
runs the competitor scan + opportunity research when research automation is
enabled in the Research hub.

## Notes

- Keys may be wrapped in quotes in `.env`; surrounding quotes are stripped.
- Error messages from providers redact `key=…` query params before logging.
- Default model IDs in `DEFAULT_STUDIO_PROVIDERS` (`src/lib/ai-studio/router.ts`)
  are overridable per provider via the AI Router DB config or the `*_MODEL`
  env vars above; review them periodically as vendor models change.
