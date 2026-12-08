# AGENTS.md — Laser Trepanning & Ablation Calculator

## 1. Scope & Architecture
- **Purpose:** Client-side, offline-first PWA for diffraction-limited Gaussian beam optics, ablation threshold analysis, and 3D precession trepanning kinematics.
- **Tech Stack:** TypeScript (strict ESM), AssemblyScript (`assembly/engine.ts` -> `src/wasm/engine.wasm`), Dedicated Module Web Worker (`src/worker/physics.worker.ts`), Vite + `vite-plugin-pwa` (Workbox `autoUpdate`), HTML5 Canvas 2D renderers, Vitest.
- **Key Entry Points:**
  - `index.html`, `style.css`, `src/app.ts` — UI shell, theme, state orchestration, DOM bindings (zero dynamic `innerHTML`).
  - `src/types/physics.ts` — Canonical `Float64Array` ABI (`INPUT_LEN = 44`, `OUTPUT_FLOAT_COUNT = 139525`) shared across WASM, TS fallback, Worker, and renderers.
  - `assembly/engine.ts` & `src/math/` — Parity-tested WASM (`f64`) kernel, pure-TS fallback (`computePhysicsTS`), constrained inverse solver (`solver.ts` with `start`/`middle`/`end` focus Z placement), and derived process/heat-risk metrics (`process.ts`).
  - `src/render/` — 5 interactive high-DPI Canvas renderers (`profileCanvas.ts`, `topDownCanvas.ts`, `isofluenceCanvas.ts`, `fluenceCanvas.ts`, `view3dCanvas.ts`) + `baseCanvas.ts` (including A/B recipe comparison overlays on Profile/Top-Down, plus part-fixed Z motion, beam caustic, helical transition descent, and live precession animation in `view3dCanvas.ts`).
  - `src/state/schema.ts`, `src/state/storage.ts`, `src/state/report.ts` & `src/data/presets.ts` — Presets (including generic wavelength-aware material $F_{\text{th}}$), strict JSON validation, namespaced `localStorage` auto-save/recipes, URL hash sharing, and CSV export.

## 2. Current Status & Priorities
- All 66 unit/render/schema tests pass; WASM and TS fallback engines maintain strict numerical parity.
- Deployed to GitHub Pages via `.github/workflows/deploy.yml` (`VITE_BASE_PATH=/<repo>/`).

## 3. Key Invariants & Gotchas
- **WASM Binary Is Gitignored:** `src/wasm/engine.wasm` is not committed; it is rebuilt via `npm run build:wasm` (and automatically via `predev`, `prebuild`, `pretest`).
- **WASM / TS ABI Parity:** Any change to `INPUT_LEN`, `OUTPUT_FLOAT_COUNT`, `OFFSETS`, or physics equations must be mirrored identically in `assembly/engine.ts`, `src/types/physics.ts`, and `src/math/`.
- **Canvas Palette `light-dark()` Resolution:** `style.css` defines `--canvas-*` tokens with `light-dark(...)`; `resolveThemePalette()` in `src/render/baseCanvas.ts` must unwrap `light-dark(...)` into concrete color strings because Canvas 2D `fillStyle` ignores raw `light-dark(...)` expressions.
- **Windows Path `&` Gotcha:** If the local workspace path contains `&` (e.g. `7_Projects & Archives`), `cmd.exe` shims in `node_modules/.bin/*.cmd` fail. Invoke tools via `node ./node_modules/...` (see commands below) when running in such paths.
- **PWA Subpath & Cache Isolation:** `vite.config.ts` uses `cacheId: 'laser-trepanning-calculator'`, `registerType: 'autoUpdate'`, `skipWaiting: true`, `clientsClaim: true`, and `globIgnores: ['pwa-*.png', 'manifest.webmanifest']` (handled by `vite-plugin-pwa`).
- **No `innerHTML` or `SharedArrayBuffer`:** All DOM updates use `textContent` / safe element creation (`src/ui/domHelpers.ts`); worker transfers use `Float64Array` Transferables.

## 4. Dev & Verification Commands
```powershell
# Install dependencies (outside sandbox if network is needed)
npm.cmd install

# Build WASM kernel
node ./node_modules/assemblyscript/bin/asc.js assembly/engine.ts --target release --bindings raw -o src/wasm/engine.wasm

# Typecheck, unit tests, and production build
node ./node_modules/typescript/bin/tsc --noEmit
node ./node_modules/vitest/vitest.mjs run --passWithNoTests
node ./node_modules/vite/bin/vite.js build

# Tier 1 & Tier 2 E2E tests (run Tier 1 unsandboxed if local HTTP loopback is blocked)
node ./node_modules/vitest/vitest.mjs run --config vitest.e2e.config.ts tests/e2e/tier1-build-pwa-repo.e2e.ts tests/e2e/tier2-engine-worker-schema.e2e.ts
```
