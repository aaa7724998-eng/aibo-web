# AGENTS.md — Engineering Rules for Aibo Web

This repository is a pure-frontend BYOK Live2D companion PWA hosted on GitHub Pages, paired with a scheduled GitHub Actions cloud autonomous reading diary (`scripts/autonomous-pulse.mjs`).

---

## 1. Commit & Privacy Hygiene
- **Single-purpose commits**: Scope each commit to one subsystem or fix.
- **Never commit secrets or exports**: Never hardcode or commit API keys, webhooks (`GEMINI_API_KEY`, `DISCORD_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN`), or personal backup/training JSON files.

## 2. Core Architectural Invariants
- **Data-Driven Safe Evolution Only**: Never introduce `eval`, `vm.Script`, or runtime JS source rewriting. All DNA genome changes MUST pass `validateDnaGenome` in `src/services/dnaValidator.ts` (`systemPrompt` 30–1500 chars, `thoughtPrompt` 15–800 chars, `autonomousPulseIntervalMs` 5–20 min, `proactiveActionChance` 0.1–0.8, robotic-phrase guard) and preserve versioned rollback in `src/services/evolutionEngine.ts`.
- **Cloud Autonomous Life Contract**: `.github/workflows/autonomous-life.yml` runs `node scripts/autonomous-pulse.mjs` twice daily and auto-commits `public/autonomous-diary.json` with `[skip ci]`. Preserve JSON schema backward compatibility with `src/services/cloudDiary.ts` and `src/hooks/useCloudLife.ts`.
- **Hippocampus & Legacy Interop**: Maintain `core / archival` spreading-activation recall (`src/services/hippocampus.ts`, `src/services/vectorMemory.ts`), Obsidian `MEMORY.md` export, and legacy Desktop Aibo `NEURAL_STORAGE_LONG.json` import (`importLegacyAiboGraph` in `src/services/hippocampus.ts`).
- **Static GitHub Pages & Sanitization**: Keep `base: './'` in `vite.config.ts`, sanitize rendered Markdown with `DOMPurify` (`src/utils/markdown.ts`), and keep the static avatar fallback working when WebGL is unavailable (`src/components/Live2DStage.tsx`).

## 3. Verification Before Finishing
```bash
npm run lint && npm test && npm run build
```
- When changing `scripts/autonomous-pulse.mjs`, also verify `node --check scripts/autonomous-pulse.mjs` and confirm `public/autonomous-diary.json` compatibility.
- **Human-in-the-loop Gate**: Do not run `git push` without user approval; pushing to `main` triggers `.github/workflows/deploy.yml`.
