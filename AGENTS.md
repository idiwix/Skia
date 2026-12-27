# Summit Alpes — Engineering Contract (AGENTS.md)

## Scope & Core Fantasy
Single-mountain 3D ski resort tycoon set in the French Alps. NO playable skier mode.
- One large mountain (`1800 × 1800 m`, Y-up, right-handed, `x, z ∈ [-900, 900]`, valley `y ≈ 0–25 m`, summit `y ≈ 320–480 m`).
- Semi-realistic French Alps aesthetic: textured procedural snow/granite/scree, dense instanced fir trees (`épicéas`), soft shadows, crisp Alpine sky + distance fog.
- English UI with authentic **French piste grading**: `Verte`, `Bleue`, `Rouge`, `Noire`.
- Desktop (mouse + keyboard) AND Touch/Tablet (pinch-zoom, 2-finger pan/orbit, 1-finger drag-carve when a build tool is active).
- Full v1 systems: unified chairlifts & gondolas, village buildings (Café, Rental, Lodging, ESF Ski School, Garage/Patrol Hut), snow wear + Dameuse (groomer) AI, Pisteurs (patrol) + avalanche risk + run open/close toggles, full economy + 40-node Perk Tree, procedural Web Audio SFX, Pause/1x/2x/3x speed + day/night cycle, localStorage save/load + JSON export.

## Hard Technical Invariants (Do Not Violate)
1. **Stack**: Vite + TypeScript + React + React Three Fiber + `@react-three/drei` + Zustand + `lucide-react`. Match R3F major version to the installed React major version before installing extra packages.
2. **Zero external assets**: All textures (snow, corduroy, rock, wood, slate), icons, sky, and SFX are generated procedurally via offscreen `<canvas>`, Three.js shaders/geometry, and Web Audio API.
3. **Decoupled headless simulation (`src/sim/`)**: NO `three`, `react`, or DOM imports inside `src/sim/` or `src/data/` (except pure math helpers or plain `{x, y, z}` tuples).
4. **Zero `setState` / reactive Zustand updates inside `useFrame`**:
   - High-frequency simulation state (skiers, lift carriers, groomers, pisteurs, snow-wear grid, particles) lives in plain mutable typed arrays/objects inside `src/sim/engine.ts`.
   - `useFrame` reads directly from `simEngine` and mutates `InstancedMesh.instanceMatrix` / `instanceColor` / dynamic `CanvasTexture` directly.
   - Push **throttled snapshots** (every 250–400 ms, or immediately on user build/toggle actions) to `src/store/uiStore.ts` for React HUD.
5. **Single terrain source of truth (`src/sim/terrain.ts`)**:
   - Every mesh, tree, pylon, building, piste point, skier, groomer, and pisteur queries the exact same deterministic `getHeight(x, z)`, `getNormal(x, z)`, and `getSlopePct(x, z)` functions.
6. **GPU & tablet/Safari WebGL safety**:
   - `<Canvas dpr={[1, 1.75]}>`, one directional sun light with shadows (`2048×2048` max, tight frustum), NO point-light shadows, NO heavy post-processing (no Bloom/SSAO/DOF passes).
   - Use `InstancedMesh` for fir trees, skiers, lift chairs/cabins, pylons, piste jalons, dameuses, and pisteurs.
   - Canvas wrapper uses `touch-action: none`; all interactive buttons are at least `44×44 px` for touch.
7. **French piste grading (pure slope math from `CatmullRom` samples)**:
   - Sample curve at ~6 m spacing, orient top → bottom (`yStart >= yEnd`).
   - Compute `avgSlopePct = (drop / horizLen) * 100` and smoothed `maxSlopePct` over ~18 m windows (so micro-bumps don't inflate grade):
     - `verte`: `avg < 12 && max < 20`
     - `bleue`: `avg < 22 && max < 32`
     - `rouge`: `avg < 35 && max < 48`
     - `noire`: otherwise
8. **Saves stay compact**: Persist seed, runs, lifts, buildings, cash, RP, unlocked perks, ticket price, day/time, P&L history, and settings (`schemaVersion` field). Do NOT serialize individual guest objects or Three.js instances; respawn guests cleanly on load.

## Directory Layout
