# AEROSTRIKE — V3.0 EXECUTION LEDGER

**Directive:** `AEROSTRIKE_MASTER_REBUILD_PROMPT_V3_659cf322.md`
**Primary Workspace:** `/app/applet` (non-Git synced workspace; change manifest maintained here)
**Updated:** 2026-12-18

---

## Runtime Matrix & Gate Status

| Stage | Scope | Browser / Three.js Status | Native UE 5.8 Status |
|---|---|---|---|
| **0 — Audit & Reconcile** | Workspace inventory, baseline C++ (5 suites), TS (51 tests), lint/build, Playwright before-shots | `VERIFIED_IMPLEMENTED` | `BLOCKED` (No UnrealEditor/UHT/UBT/WinSDK on Linux container) |
| **1 — M2.5-A.1 Recovery** | Nullable `WeaponSlotId`, LMB fire, P0 Mouse Aim lock, remove Deployment timed auto-skip | `VERIFIED_IMPLEMENTED` | `BLOCKED` (Portable SimCore `g++ -std=c++20` passes; UE PIE/Cook/Package blocked on Linux) |
| **2 — Flight Science & Controls** | 4 differentiated flight families (`fixed_wing_prop`, `multirotor`, `jet_fixed_wing`, `loitering_uav`), Simulator preset, gear/surface rollout physics, custom curves/deadzone/invertX | `VERIFIED_IMPLEMENTED` | `PROTOTYPE` (Portable `DroneFlightModel.h` parity passes via `g++`) |
| **3 — Canonical Systems & Condition** | Component Condition Model (`body`, `wingsRotor`, `propulsion`, `controls`, `sensors`, `landingGear`), `WeaponGameplayEvent`, fictional Combined Aerial Warfare framing | `VERIFIED_IMPLEMENTED` | `PROTOTYPE` (SimCore parity verified in `aerostrike_sim_core_test.cpp`) |
| **4 — Vertical Slice Visuals & Audio** | Sector 04 living airfield (parallel taxiway, shelters, ops tower, animated service truck, windsock, scrub), `HDRLoader` deprecation fix, dual-stroke high-contrast reticle, propulsion family audio differentiation | `VERIFIED_IMPLEMENTED` | `BLOCKED` |
| **5 — Fleet, Missions & Replay** | Multi-mode missions (`combined_ops`, `free_flight`, `precision_landing`, `recon_survey`, `time_trial`), Scenario Builder + JSON validator, 4 Hz Replay Player + scrubber, Hangar Compare With & Training Lab | `VERIFIED_IMPLEMENTED` | `BLOCKED` |
| **6 — Net Authority & QA Release** | Validated & rate-limited MP server (`netValidation.ts` + `server.ts`), RTL & a11y toggles, interactive keybinds (`KeyN` GeoMap / `KeyG` Gear), full C++/TS tests, `tsc --noEmit`, `vite build`, headless Chromium verification | `VERIFIED_IMPLEMENTED` | `BLOCKED` |

---

## Verification Evidence Summary (Final Build)
- `g++ -std=c++20 -O2 -Wall -Wextra -Werror AeroStrike/Tests/aerostrike_sim_core_test.cpp -o /tmp/aerostrike_sim_test && /tmp/aerostrike_sim_test`: PASS (5 suites, including 4-family thrust & hover differentiation).
- `npx --yes tsx --test src/sim/sim.test.ts`: PASS (`57/57` tests, including V3 Tests 1–6).
- `npm run lint` (`tsc --noEmit`): PASS (0 errors).
- `npm run build` (`vite build`): PASS.
- Browser headless (`playwright-cli` Chromium at `1440x900` and `390x844`): `0` console errors, `0` `RGBELoader` deprecation warnings, screenshots visually inspected (`01-title-desktop.png` .. `06-scenario-modal.png`), active flight LMB fire + Gear `[G]` + Time Trial checkpoints + Replay scrubber + Scenario JSON rejection + Mobile `390x844` zero horizontal overflow verified.

---

## Active File Change Manifest
- `AeroStrike/Documentation/V3_EXECUTION_LEDGER.md` — Execution matrix, verification ledger, and file manifest.
- `AeroStrike/Source/AeroStrike/SimCore/DroneFlightModel.h` — Portable C++20 4-family flight model parity (`FixedWingProp`, `Multirotor`, `JetFixedWing`, `LoiteringUav`).
- `AeroStrike/Tests/aerostrike_sim_core_test.cpp` — C++ unit tests for 4-family flight dynamics and fixed-step determinism.
- `src/sim/types.ts` — `FlightFamily`, `MissionModeId`, `ComponentConditionState`, `WeaponGameplayEvent`, `ScenarioDefinition`, `ReplayKeyframe`, `FlightModelMode` (`simulator`).
- `src/sim/arsenalData.ts` — `flightFamily` across all 14 airframes; fictionalized copy (`"no real-world airframe pairing claimed"`).
- `src/sim/core/missionDirector.ts` — Multi-mode mission orchestration; removed Deployment timed auto-skip; added Time Trial gate & Precision Landing state evaluation.
- `src/sim/flightPhysics.ts` — Differentiated 4-family hover/jet/prop/loiter aerodynamics, Simulator preset, gear rollout friction, and component condition degradation multipliers.
- `src/sim/mouseAimInput.ts` — Deadzone (`deadzonePx`), power response curve (`responseCurve`), and `invertX` support preserving zero-drift invariant.
- `src/sim/settings.ts` — Schema v2 migration, `'simulator'` flight model preset, custom keybind map, and accessibility settings (`highContrastReticle`, `colorblindSafe`, `reducedMotion`, `rtlUi`).
- `src/sim/scenarios.ts` — Built-in scenarios, `MESA_RUNWAY_CENTER` glide-slope alignment (`x: 0, z: -200`), `parseScenarioJson()` validator, and `sampleReplayAtTime()` interpolator.
- `src/sim/core/simWorld.ts` — Fixed-step simulation wiring mission modes, component condition damage/repair, landing gear toggle, Time Trial checkpoints, `WeaponGameplayEvent` emissions, and 4 Hz `ReplayKeyframe` capture.
- `src/sim/netValidation.ts` — Authoritative WebSocket payload sanitization, bounds clamping, ID whitelists, and sliding-window socket rate limiter.
- `server.ts` — Integrated `netValidation.ts` across `arena:join`, `pilot:state`, `ordnance:fire`, `target:damage`, `env:sync`, `cyber:attack`, plus 32 KB `maxPayload`.
- `src/engine/assetPipeline.ts` — Replaced deprecated `RGBELoader` with `HDRLoader`.
- `src/engine/terrainEngine.ts` — Sector 04 parallel taxiway, shelters, ops tower, windsock, animated service truck, desert scrub, and `stepTerrainProps()`.
- `src/engine/audioSynth.ts` — Propulsion-family audio differentiation (`Piston Pusher`, `Heavy Hexacopter`, `Turbofan`/`Ramjet`).
- `src/engine/FlightViewport.tsx` — 3D Time Trial checkpoint rings, keybind routing, extended `SimCommandBridge` & `HudSnapshot`, and `__AEROSTRIKE_DEBUG__` telemetry.
- `src/components/FlightHud.tsx` — High-contrast dual-stroke reticle, `colorblindSafe`, `reducedMotion`, `rtlUi`, Gear `[G]` control, runway/GS readout, gate counter, condition warnings, and `[N]` Geo-Map label.
- `src/components/TitleScreen.tsx` — Fictional Combined Aerial Warfare framing, 5 Sortie Mode selectors, Scenario & Replay launcher, and RTL layout support.
- `src/components/ScenarioReplayModal.tsx` — Custom Scenario Builder, validated JSON importer, and 4 Hz Flight Replay Player with timeline scrubber and track plot.
- `src/components/HangarSandboxModal.tsx` — Component condition bars & `Repair 100%`, `Compare With` delta panel, and `Training Lab` quick launch presets.
- `src/components/SettingsModal.tsx` — `Simulator` preset, mouse deadzone/curve/invertX, interactive Keybind customizer with conflict guard, and accessibility toggles.
- `src/components/PauseAndDebriefModal.tsx` — Added Replay Player shortcut.
- `src/App.tsx` — Wired mission modes, scenarios, Replay Player, Landing Gear toggle, Hangar training presets/repair, RTL mirror, custom keybinds, and `KeyN` Geo-Map.
- `src/sim/sim.test.ts` — Added `V3 Test 1` through `V3 Test 6` (57 total passing TypeScript unit tests).
