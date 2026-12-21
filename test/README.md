# Tests

Two layers:

- **Vitest** (`test/unit/**`): pure logic that needs no Foundry globals, e.g. power point tables. `npm test`.
- **Quench** (`test/quench/**`): integration tests run inside a live Foundry. Batches are registered from `test/quench/index.mjs` on `quenchReady` (keys `pf1-psionics.<area>`); `scripts/psionics.mjs` loads that file when the `quench` module is active.

## Running Quench headless

```bash
npm run test:quench                    # all pf1-psionics.** batches
npm run test:quench -- "pf1-psionics.smoke"
```

`tools/run-quench.mjs` launches `/usr/bin/google-chrome` (via `playwright-core`), opens `http://localhost:30000/join`, joins as Gamemaster, runs `quench.runBatches(pattern)`, prints pass/fail counts, failure titles and messages, plus any browser console errors mentioning `pf1-psionics`. Exit code is non-zero on any failure, zero matched tests, or load error. Every run is a fresh page load, so module edits need no Foundry restart.

Environment: `FOUNDRY_GM_PASSWORD` (default empty), `FOUNDRY_URL` (default `http://localhost:30000`), `CHROME_PATH`. Joining as Gamemaster may disconnect another Gamemaster session.

Requirements: Foundry running with world `patfhinderdev` active, and the `quench` and `pf1-psionics` modules enabled.

## Helpers

`test/quench/helpers.mjs`: `createTestActor(data)`, `createOwnedItem(actor, data)`, `cleanupTestDocuments()`.

## Other checks

```bash
npm run lint
npm run typecheck   # tsc over JSDoc-annotated .mjs
```
