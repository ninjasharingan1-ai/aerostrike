# AEROSTRIKE — M2.5-A.1 Execution Handoff to Gemini Workspace

**Document type:** Exact implementation record + reproducible integration instructions  
**Task:** Apply the completed `M2.5-A.1 — Unreal Build & Playability Recovery` changes to the **actual Gemini-managed AeroStrike project**, preserve the playable browser app, and verify what can be tested there.  
**Repository:** `ninjasharingan1-ai/aerostrike`  
**Baseline commit:** `054c9da03ed2c659e161f18fcc39a065d08733ad`  
**Completed recovery branch:** `m25-a1-ue-playability-recovery`  
**Latest reviewed recovery commit:** `f8ed88bbe9b839a86b3ad629a83b21795a93fc91`  
**Review PR:** https://github.com/ninjasharingan1-ai/aerostrike/pull/1 (draft; **not merged**)  
**Source recovery report:** https://github.com/ninjasharingan1-ai/aerostrike/blob/m25-a1-ue-playability-recovery/AeroStrike/Documentation/M25_A1_RECOVERY_REPORT.md  
**Verified GitHub Actions run:** https://github.com/ninjasharingan1-ai/aerostrike/actions/runs/44172814449

> **ملاحظة للمستخدم:** التغييرات السابقة نُفّذت على فرع GitHub مستقل، وليس على مساحة عمل Gemini التي تشغّل فيها اللعبة. كما أن معظم التغييرات تخص Unreal C++، ولذلك لن يظهر تأثيرها في لعبة Three.js على المتصفح بمجرد نسخها. اتبع القسمين A وB: استيراد التعديلات ثم دمج السلوك القابل للاختبار في نسخة المتصفح.

---

## EXECUTION INSTRUCTION FOR GEMINI / GOOGLE AI STUDIO

You are now responsible for integrating a **completed, reviewed patch** into **your actual current AeroStrike workspace**. Do not respond with a plan only. First inspect the current repository/workspace and identify which runtime powers the preview: it is expected to be React + Three.js + TypeScript + WebGL, not Unreal Engine. Apply the recovery changes safely; then ensure any requested, browser-testable behavior is implemented **in the browser runtime**, rather than claiming that UE5 C++ code has changed the live WebGL preview.

**Never overwrite a modified Gemini-workspace file without comparing it first.** Preserve the approved P0 Stable World-Space Mouse Aim, functional LMB fire controls, mission data, visuals, sound and the existing 45 browser regression tests. Do not discard newer local commits. Do not automatically merge an unverified Unreal migration into production `main`.

### A. Reproduce the EXACT previously completed GitHub work

#### A1. Inspect repository and workspace state

From the repository root, run:

```bash
git status --short
git remote -v
git log -1 --oneline
node --version
# Also inspect package.json and check whether your workspace is a Git checkout.
```

Record whether `AeroStrike/AeroStrike.uproject` and `.github/workflows/m25-a1-portable.yml` already exist, and whether any recovery files differ from the branch. Back up or commit unrelated uncommitted changes before integrating.

#### A2. Preferred method: apply exact branch delta, **without switching away from the Gemini workspace**

If Git is available, your workspace is the same repository history, and it is safe to apply:

```bash
# Obtain the exact code authored during the previous ChatGPT recovery pass.
git fetch origin m25-a1-ue-playability-recovery

BASE=054c9da03ed2c659e161f18fcc39a065d08733ad
TARGET=FETCH_HEAD

# Build the exact cumulative patch; do NOT cherry-pick only the last commit.
git diff --binary "$BASE" "$TARGET" -- \
  .github/workflows/m25-a1-portable.yml \
  AeroStrike/ > /tmp/aerostrike_m25_a1_recovery.patch

# Check BEFORE applying. Stop and reconcile if the workspace has diverged.
git apply --check /tmp/aerostrike_m25_a1_recovery.patch

# Only if the check succeeds:
git apply /tmp/aerostrike_m25_a1_recovery.patch

git status --short
```

**Important:** This patch spans the **17 changed paths** listed in A3. It does not change browser game source under `src/`. If any file already contains these changes, compare and merge idempotently rather than blindly applying a conflicting patch. Never use `git reset --hard` or `git clean -fd` to fix a patch conflict.

If the branch is not discoverable through a normal fetch, refer to PR #1 and its file diffs, or fetch `refs/pull/1/head` from GitHub. If the Gemini workspace is not a Git checkout, open the 17 files from the exact branch and copy/merge them at the same relative paths; do not assume an attached ZIP or a Markdown file automatically edits the workspace.

**Direct source tree:** https://github.com/ninjasharingan1-ai/aerostrike/tree/m25-a1-ue-playability-recovery

#### A3. Complete list of files changed and exact intent

All of the following were **actually committed** in the previous recovery branch:

| # | File | Implemented action |
|---:|---|---|
| 1 | `AeroStrike/Source/AeroStrike/AI/AeroStrikeAiController.h` | Replaced the ordinary `AeroStrike::SimCore::EFlightModelFamily` used as a reflected `UPROPERTY` with Unreal-reflected `EAeroStrikeFlightClass`; updated include to `Aircraft/AeroStrikeAirframeDataAsset.h`. |
| 2 | `AeroStrike/Config/DefaultGame.ini` | Replaced invalid-looking project ID with syntactically valid GUID `A7E05712-4A88-4C3B-9E12-AEE0597E5801`. |
| 3 | `AeroStrike/Config/DefaultEngine.ini` | Changed startup and game default map from non-existent `/Game/Missions/Sector04_MojaveProvingBasin` to temporary engine map `/Engine/Maps/Entry` until a real `.umap` is authored. |
| 4 | `AeroStrike/Source/AeroStrike/Core/AeroStrikePlayerController.h` | Declared `Tick` and temporary fallback mouse, fire, camera, slot, free-look and pointer-capture functions. |
| 5 | `AeroStrike/Source/AeroStrike/Core/AeroStrikePlayerController.cpp` | Added fallback mouse axes; LMB/Space fire press/release; R fire mode; C free look; U camera cycling; L pointer capture; keys 1–4; WASD/QE manual flight; Shift throttle; focus-loss manual reset. Kept existing Enhanced Input behavior where assets are present. Fixed `GetMousePosition` temporary variables to `float`. |
| 6 | `AeroStrike/Source/AeroStrike/Aircraft/AeroStrikeUavPawn.h` | Declared three temporary visible `UStaticMeshComponent` training parts: fuselage, wings and tail. |
| 7 | `AeroStrike/Source/AeroStrike/Aircraft/AeroStrikeUavPawn.cpp` | Created engine-cube-based training geometry, hidden if a real skeletal mesh exists; consumed free-look/EOIR deltas; applied simple chase/flyby/orbit camera orientations. These are deliberately **not production aircraft assets**. |
| 8 | `AeroStrike/Source/AeroStrike/Flight/AeroStrikeFlightComponent.h` | Declared independent `ConsumeFreeLookDeltaRadians` and `ConsumeEoirDeltaRadians` and pending `FVector2D` state. |
| 9 | `AeroStrike/Source/AeroStrike/Flight/AeroStrikeFlightComponent.cpp` | Implemented consumption/reset of those camera deltas and routed the existing mouse input's free-look/EOIR data into them. Does not alter the main stable-world-space Mouse Aim target. |
| 10 | `AeroStrike/Source/AeroStrike/Core/AeroStrikeGameModeBase.h` | Added `BeginPlay` and `bEnableTrainingBootstrap = true` for the temporary scene. |
| 11 | `AeroStrike/Source/AeroStrike/Core/AeroStrikeGameModeBase.cpp` | Spawned temporary engine `Plane` ground mesh, directional light, sky light, and boot log. Removed editor-only `SetActorLabel` for runtime portability. No real Sector 04 map was authored. |
| 12 | `AeroStrike/Source/AeroStrike/Weapons/WeaponLoadoutComponent.h` | Declared `ServerCycleActiveFireMode` reliable Server RPC. |
| 13 | `AeroStrike/Source/AeroStrike/Weapons/WeaponLoadoutComponent.cpp` | Routed fire-mode cycling through authority; added a clearly fictional fallback `aerostrike_training_gun` on slot 0 with 120 in-game rounds and Single/Auto states if no Data Assets are assigned; logged fired events; rendered a short temporary yellow `DrawDebugLine` from firing events. **This is NOT projectile physics, hitscan, damage, collision or production effects.** |
| 14 | `AeroStrike/Source/AeroStrike/SimCore/WeaponFamilyCore.h` | Fixed `normalizeLoadoutSlots` so no-compatible-weapon cases return an empty/unarmed slot rather than the first incompatible catalog entry. |
| 15 | `AeroStrike/Tests/aerostrike_sim_core_test.cpp` | Added a regression case asserting all fallback slots stay unarmed if the catalog has no compatible weapon. |
| 16 | `.github/workflows/m25-a1-portable.yml` | Added two CI jobs: strict `g++ -std=c++20 -O2 -Wall -Wextra -Werror` portable core tests; and Bun-based browser tests, typecheck, production build. **Does not build Unreal.** |
| 17 | `AeroStrike/Documentation/M25_A1_RECOVERY_REPORT.md` | Added recovery record, verification matrix, real UE Editor validation procedure and known limitations. |

**Do not confuse the above 17 patch paths with the earlier M2.5-A foundation commit**. The foundation commit already created `AeroStrike.uproject`, Build Targets, SimCore headers, mission/weapon framework, JSON data exports and initial documentation. M2.5-A.1 is an incremental recovery on top of that foundation.

#### A4. Essential logic contracts to preserve

**Input/control:** Keep Stable World-Space Mouse Aim invariant under stationary cursor; no duplicated sensitivity scaling. Pressing LMB fires in active gameplay, releasing stops automatic fire. Camera movement must not modify the world-space desired aim direction.

**Weapon Family Logic:** Keep Domain → Family A–G → Variant → Equipped Instance, Single/Burst/Auto state, separate game compatibility vs. documented-reference status vs. Sandbox override, authoritative weapon events and safety behavior across focus loss, pause and slot change. An absent compatible variant means an **empty slot**, not a fabricated compatible weapon.

**Temporary UE scene:** Do not market primitive shapes as new high-fidelity aircraft. The fallback training map and training gun exist solely for first editor-play checks; authored real `.uasset` assets and a genuine `.umap` are still absent.

**Network:** Changes include a server RPC for selecting a fire mode. This is not proof of full multiplayer synchronization of ammunition and every fire-mode state; treat it as unfinished until an actual server-client test passes.

#### A5. Replicate and run the exact portable verification

```bash
# From the repository root with g++ available:
g++ -std=c++20 -O2 -Wall -Wextra -Werror \
  AeroStrike/Tests/aerostrike_sim_core_test.cpp \
  -o /tmp/aerostrike_sim_core_test
/tmp/aerostrike_sim_core_test

# Browser regression (use repo-approved package manager):
bun install --frozen-lockfile
bunx tsx --test src/sim/sim.test.ts
bun run lint
bun run build
```

**Reference evidence:** GitHub Actions run `44172814449` passed both jobs on recovery commit `f8ed88bb...`. This does **not** certify UnrealHeaderTool, UnrealBuildTool, Unreal Editor or Windows packaging.

---

### B. Mandatory extra step: make the *Gemini browser-previewed game* testable

**This section was NOT executed by the previous GitHub patch.** It is a required **follow-on integration request** because the user specifically wants to test improvements inside Google's browser preview. Do not report it as already complete.

1. Identify the code driving the actual live preview: `src/engine/FlightViewport.tsx`, `src/sim/core/simWorld.ts`, `src/sim/weaponCompatibility.ts`, `src/sim/arsenalData.ts`, `src/components/HangarSandboxModal.tsx`, relevant cameras/HUD/audio files and `src/sim/sim.test.ts`.
2. Compare current browser behavior to the approved P0 mouse-aim controls and the existing M2 LMB implementation. **Keep controls that already work.** Do not reset/rebuild them as part of a synchronization exercise.
3. **Port the actual compatible-weapon fallback fix from `SimCore/WeaponFamilyCore.h` to browser `src/sim/weaponCompatibility.ts`:** when no compatible catalog option exists, represent the slot as empty/unequipped, with type-safe UI and serialization handling; never return an incompatible weapon just to fill a slot.
4. **Fix browser documentation semantics:** distinguish `gameplayCompatible`, `historicallyDocumented` (requires independently verified per-airframe evidence) and `sandboxOverrideUsed`; stop treating class/mass compatibility alone as real-world verification. If source claims lack independent evidence, mark them *unverified* rather than reproducing unsupported historical claims.
5. Add browser regression tests for (a) no-compatible-weapon fallback; (b) UI unarmed slot; (c) stored loadout normalization; (d) unrelated airframe remains unaffected; (e) browser LMB press/hold/release, pause and focus loss; (f) free look and camera switching preserve world-space aim.
6. If a browser **training test scene** is needed for visual evaluation, implement it **in Three.js**, with separate, clearly marked debug models. Do not assume that `AeroStrike/Source/...` Unreal C++ classes render inside `FlightViewport.tsx`.
7. If the user expects the new UE5 weapon/camera/training behavior to be visible in the browser, implement genuine Three.js equivalents **and demonstrate them in the browser**; do not claim success after only copying the UE folder.
8. Capture real browser screenshots/video and browser-side telemetry for mouse aim, weapon family selection, LMB fire events, camera transitions and loadout fallback. Distinguish cosmetic diagnostics from complete combat simulation.
9. Run the 45 existing tests plus new tests, production build and TypeScript checks. Never modify test assertions merely to turn failures green.
10. Present the user with a working preview link **only when it is actually available from the host app**. Do not invent a URL.

**Visual quality caveat:** None of the M2.5-A.1 recovery changes created high-fidelity models, Lumen lighting, MetaSounds, Nanite geometry or AAA-grade combat effects inside the browser. High visual fidelity remains separate future production work; a browser preview is not an Unreal Engine game.

---

### C. Genuine Unreal 5.8 acceptance gates — must stay OPEN until tested

Execute this section only on a compatible UE5 workstation or engine-capable build host:

1. Open/generate project files for `AeroStrike/AeroStrike.uproject` in a real UE 5.8.x environment with Visual Studio, Windows SDK and UnrealBuildTool.
2. Compile `AeroStrikeEditor Win64 Development` using UnrealBuildTool, including a real UnrealHeaderTool reflection pass. Fix actual errors in source; do not infer success from portable `g++`.
3. Open Editor, load the fallback Entry map, and use Play-in-Editor. Verify that GameMode spawns training ground/lights and that the UAV pawn is visible and responds to mouse/keyboard.
4. Verify LMB fire press/hold/release produces visible diagnostic tracer and log events; R cycles modes; 1–4 select slots; L toggles pointer capture; C free-look stays independent of stable aim; U changes camera; WASD/QE manual override; Shift throttle.
5. Verify camera mode transitions, focus-loss cleanup, map/player start, crash/collision behavior and HUD visibility in both Editor and Standalone.
6. Validate packaged/cooked asset references: `/Engine/Maps/Entry` and built-in shape meshes. Create/import authored UE `.uasset` Input Action and Mapping Context assets, and a true `Sector04_MojaveProvingBasin.umap` as subsequent production steps.
7. Run multiplayer host-client checks before accepting state replication. Verify ammo, fire-mode snapshots, join-in-progress, input and weapon transitions.
8. Capture editor compilation output, real UE runtime footage, Unreal Insights/viewport stats, hardware identification and crash logs. Do not claim UE5 playable or build-complete unless those gates actually pass.

**Known current state:** No UE Editor/UBT has been run for this source patch. The recovery branch is intentionally still a **draft PR**. Do not merge into production main solely on the basis of the two portable CI jobs.

---

### D. Final report format required from Gemini

Respond with this table, filled with *observed evidence*, not assumptions:

| Work item | Applied to actual Gemini workspace? | Tested in browser? | Tested in Unreal? | Evidence / blocker |
|---|---|---|---|---|
| 17 exact M2.5-A.1 source/CI/doc paths | | N/A | | |
| Stable Mouse Aim retained | | | | |
| LMB fire retained / validated | | | | |
| Three.js weapon compatibility fallback fixed | | | N/A | |
| Three.js historical-reference labels corrected | | | N/A | |
| Browser screenshots / regression tests | | | N/A | |
| UE5 UHT/UBT compile | | N/A | | |
| UE5 Play-In-Editor training scene | | N/A | | |
| UE5 authored production map/assets | | N/A | | |

Include exact changed files, tests run, branch/commit (if relevant), and what the user can **actually play in the Gemini preview today**.

### E. Definition of done for this handoff

The handoff succeeds only when the current Gemini workspace contains the reviewed recovery code **without destroying newer work**, and every browser-testable improvement from section B is applied to the **active browser runtime** with visible test evidence. UE5 build/playability remains a separate hardware/toolchain gate until demonstrated.

**DO NOT stop after re-stating this handoff. Implement, run, capture evidence and clearly disclose remaining blockers.**
