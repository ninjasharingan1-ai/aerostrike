import { THEATERS } from './geoTheaters';
import {
  MissionModeId,
  ReplayKeyframe,
  ScenarioCheckpoint,
  ScenarioDefinition,
  TheaterId,
  WeatherId,
} from './types';

export const MESA_RUNWAY_CENTER = {
  x: 0,
  z: -200,
  headingRad: 0, // North/South Runway 36 (visual slab centered at x:0, z:-200)
  halfWidthM: 32,
  halfLengthM: 220,
};

export const TIME_TRIAL_CHECKPOINTS: ScenarioCheckpoint[] = [
  { id: 'gate_1', label: 'Mesa Approach', x: 0, y: 390, z: 540, radiusM: 58 },
  { id: 'gate_2', label: 'Dry Lake Ridge', x: 180, y: 340, z: 120, radiusM: 58 },
  { id: 'gate_3', label: 'Canyon Bend', x: -160, y: 290, z: -320, radiusM: 58 },
  { id: 'gate_4', label: 'North Arroyo', x: 120, y: 330, z: -780, radiusM: 58 },
  { id: 'gate_5', label: 'Echo Rim', x: -240, y: 410, z: -1160, radiusM: 58 },
  { id: 'gate_6', label: 'Finish Pylon', x: 0, y: 360, z: -1580, radiusM: 64 },
];

export const BUILT_IN_SCENARIOS: ScenarioDefinition[] = [
  {
    id: 'sector04_combined_ops',
    name: 'Sector 04 — Combined Operations',
    description: 'Fictional desert proving basin sortie uniting ingress, EO/IR recon, air patrol, and moving ground columns.',
    theaterId: 'edwards',
    weatherId: 'clear',
    utcHours: 1.3,
    missionMode: 'combined_ops',
    spawnPos: { x: 0, y: 420, z: 950 },
    spawnHeadingDeg: 0,
    checkpoints: [],
  },
  {
    id: 'sector04_canyon_sprint',
    name: 'Mojave Canyon Time Trial',
    description: 'Fly through 6 sequential desert canyon gates cleanly at high speed without colliding with ridge flanks.',
    theaterId: 'edwards',
    weatherId: 'clear',
    utcHours: 1.3,
    missionMode: 'time_trial',
    spawnPos: { x: 0, y: 400, z: 860 },
    spawnHeadingDeg: 0,
    checkpoints: TIME_TRIAL_CHECKPOINTS,
  },
  {
    id: 'mesa_precision_landing',
    name: 'Mesa Runway Precision Approach',
    description: 'Align on glideslope for Mesa Dry Lake Runway 36, lower gear [G], and execute a smooth touchdown under 5 m/s sink.',
    theaterId: 'edwards',
    weatherId: 'overcast_crosswind',
    utcHours: 1.5,
    missionMode: 'precision_landing',
    spawnPos: { x: 0, y: 240, z: 1120 },
    spawnHeadingDeg: 0,
    checkpoints: [
      { id: 'ils_outer', label: 'Outer Marker', x: 0, y: 155, z: 680, radiusM: 68 },
      { id: 'ils_threshold', label: 'Runway 36 Threshold', x: 0, y: 42, z: 120, radiusM: 54 },
    ],
  },
  {
    id: 'unarmed_recon_survey',
    name: 'Unarmed Optical Recon Survey',
    description: 'Pure sensor-first flight mission: capture EO/IR optical marks [U] / [T] across Sector 04 installations.',
    theaterId: 'edwards',
    weatherId: 'desert_dust',
    utcHours: 1.1,
    missionMode: 'recon_survey',
    spawnPos: { x: 120, y: 460, z: 940 },
    spawnHeadingDeg: 352,
    checkpoints: [],
  },
];

const VALID_MODES = new Set<MissionModeId>([
  'combined_ops',
  'free_flight',
  'precision_landing',
  'recon_survey',
  'time_trial',
]);
const VALID_THEATERS = new Set<TheaterId>(['edwards', 'alps', 'hormuz', 'baltic']);
const VALID_WEATHERS = new Set<WeatherId>([
  'clear',
  'overcast_crosswind',
  'thunderstorm',
  'jetstream',
  'desert_dust',
]);

export function validateScenarioDefinition(
  raw: unknown,
): { ok: true; scenario: ScenarioDefinition } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Scenario must be a JSON object.' };
  }
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '';
  if (name.length < 3) {
    return { ok: false, error: 'Scenario name must be at least 3 characters.' };
  }
  const theaterId = (typeof obj.theaterId === 'string' && VALID_THEATERS.has(obj.theaterId as TheaterId)
    ? obj.theaterId
    : 'edwards') as TheaterId;
  const weatherId = (typeof obj.weatherId === 'string' && VALID_WEATHERS.has(obj.weatherId as WeatherId)
    ? obj.weatherId
    : 'clear') as WeatherId;
  const missionMode = (typeof obj.missionMode === 'string' && VALID_MODES.has(obj.missionMode as MissionModeId)
    ? obj.missionMode
    : 'free_flight') as MissionModeId;

  const utcRaw = Number(obj.utcHours ?? 1.3);
  const utcHours = Number.isFinite(utcRaw) ? Math.max(0, Math.min(24, utcRaw)) : 1.3;

  const sp = (obj.spawnPos && typeof obj.spawnPos === 'object' ? obj.spawnPos : {}) as Record<string, unknown>;
  const maxR = THEATERS[theaterId].worldRadiusM * 0.85;
  const spawnX = Number.isFinite(Number(sp.x)) ? Math.max(-maxR, Math.min(maxR, Number(sp.x))) : 0;
  const spawnY = Number.isFinite(Number(sp.y)) ? Math.max(40, Math.min(12000, Number(sp.y))) : 420;
  const spawnZ = Number.isFinite(Number(sp.z)) ? Math.max(-maxR, Math.min(maxR, Number(sp.z))) : 950;
  const spawnHeadingDeg = Number.isFinite(Number(obj.spawnHeadingDeg))
    ? ((Number(obj.spawnHeadingDeg) % 360) + 360) % 360
    : 0;

  const rawCheckpoints = Array.isArray(obj.checkpoints) ? obj.checkpoints : [];
  if (rawCheckpoints.length > 16) {
    return { ok: false, error: 'Scenario supports at most 16 checkpoints.' };
  }
  const checkpoints: ScenarioCheckpoint[] = [];
  for (let i = 0; i < rawCheckpoints.length; i++) {
    const c = rawCheckpoints[i] as Record<string, unknown>;
    if (!c || typeof c !== 'object') {
      return { ok: false, error: `Invalid checkpoint at index ${i}.` };
    }
    const cx = Number(c.x);
    const cy = Number(c.y ?? 320);
    const cz = Number(c.z);
    if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)) {
      return { ok: false, error: `Checkpoint ${i + 1} requires finite x/y/z coordinates.` };
    }
    checkpoints.push({
      id: typeof c.id === 'string' && c.id.trim() ? c.id.trim().slice(0, 32) : `cp_${i + 1}`,
      label: typeof c.label === 'string' && c.label.trim() ? c.label.trim().slice(0, 40) : `Gate ${i + 1}`,
      x: Math.max(-maxR, Math.min(maxR, cx)),
      y: Math.max(20, Math.min(12000, cy)),
      z: Math.max(-maxR, Math.min(maxR, cz)),
      radiusM: Number.isFinite(Number(c.radiusM)) ? Math.max(20, Math.min(200, Number(c.radiusM))) : 58,
    });
  }

  return {
    ok: true,
    scenario: {
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 48) : `custom_${Date.now()}`,
      name,
      description:
        typeof obj.description === 'string'
          ? obj.description.trim().slice(0, 240)
          : 'Custom Sector scenario profile.',
      theaterId,
      weatherId,
      utcHours,
      missionMode,
      spawnPos: { x: spawnX, y: spawnY, z: spawnZ },
      spawnHeadingDeg,
      checkpoints,
      windOverrideMs: Number.isFinite(Number(obj.windOverrideMs))
        ? Math.max(0, Math.min(60, Number(obj.windOverrideMs)))
        : undefined,
      turbulenceOverride: Number.isFinite(Number(obj.turbulenceOverride))
        ? Math.max(0, Math.min(1, Number(obj.turbulenceOverride)))
        : undefined,
    },
  };
}

export function parseScenarioJson(
  jsonText: string,
): { ok: true; scenario: ScenarioDefinition } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(jsonText);
    return validateScenarioDefinition(parsed);
  } catch {
    return { ok: false, error: 'Malformed JSON syntax in scenario definition.' };
  }
}

export function sampleReplayAtTime(keyframes: ReplayKeyframe[], tSec: number): ReplayKeyframe | null {
  if (keyframes.length === 0) return null;
  if (tSec <= keyframes[0].tSec) return keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (tSec >= last.tSec) return last;

  let lo = 0;
  let hi = keyframes.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keyframes[mid].tSec <= tSec) lo = mid;
    else hi = mid;
  }
  const a = keyframes[lo];
  const b = keyframes[hi];
  const span = Math.max(1e-5, b.tSec - a.tSec);
  const alpha = Math.max(0, Math.min(1, (tSec - a.tSec) / span));
  const lerp = (u: number, v: number) => u + (v - u) * alpha;
  return {
    tSec,
    x: lerp(a.x, b.x),
    y: lerp(a.y, b.y),
    z: lerp(a.z, b.z),
    pitch: lerp(a.pitch, b.pitch),
    yaw: lerp(a.yaw, b.yaw),
    roll: lerp(a.roll, b.roll),
    airspeedMs: lerp(a.airspeedMs, b.airspeedMs),
    hp: lerp(a.hp, b.hp),
    score: alpha < 0.5 ? a.score : b.score,
    missionPhase: alpha < 0.5 ? a.missionPhase : b.missionPhase,
    gearDeployed: alpha < 0.5 ? a.gearDeployed : b.gearDeployed,
    cameraEoirMode: alpha < 0.5 ? a.cameraEoirMode : b.cameraEoirMode,
  };
}
