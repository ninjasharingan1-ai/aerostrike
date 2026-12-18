import { AIRFRAMES, WEAPONS, WEATHERS } from './arsenalData';
import { CYBER_PAYLOADS } from './cyberWarfare';
import { THEATERS } from './geoTheaters';
import type {
  AirframeId,
  CyberPayloadId,
  TheaterId,
  WeaponId,
  WeatherId,
} from './types';

export function isValidTheaterId(value: unknown): value is TheaterId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(THEATERS, value);
}

export function isValidAirframeId(value: unknown): value is AirframeId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(AIRFRAMES, value);
}

export function isValidWeaponId(value: unknown): value is WeaponId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WEAPONS, value);
}

export function isValidWeatherId(value: unknown): value is WeatherId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(WEATHERS, value);
}

export function isValidCyberPayloadId(value: unknown): value is CyberPayloadId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CYBER_PAYLOADS, value);
}

export function clampFinite(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof raw !== 'number' && typeof raw !== 'string') return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function sanitizeCallsign(raw: unknown, fallback = 'VANGUARD-1'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 18);
  return cleaned.length > 0 ? cleaned : fallback;
}

export interface SanitizedPilotState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  pitch: number;
  yaw: number;
  roll: number;
  hp: number;
  airframeId: AirframeId;
}

export function sanitizePilotState(
  raw: Record<string, unknown>,
  theaterId: TheaterId,
  prev: SanitizedPilotState & { maxHp: number },
): SanitizedPilotState {
  const radius = THEATERS[theaterId]?.worldRadiusM ?? 25000;
  let vx = clampFinite(raw.vx, -1800, 1800, prev.vx);
  let vy = clampFinite(raw.vy, -1800, 1800, prev.vy);
  let vz = clampFinite(raw.vz, -1800, 1800, prev.vz);
  const speed = Math.hypot(vx, vy, vz);
  if (speed > 1800 && speed > 0) {
    const scale = 1800 / speed;
    vx *= scale;
    vy *= scale;
    vz *= scale;
  }

  return {
    x: clampFinite(raw.x, -radius, radius, prev.x),
    y: clampFinite(raw.y, -50, 30000, prev.y),
    z: clampFinite(raw.z, -radius, radius, prev.z),
    vx,
    vy,
    vz,
    pitch: clampFinite(raw.pitch, -Math.PI, Math.PI, prev.pitch),
    yaw: clampFinite(raw.yaw, -Math.PI * 2, Math.PI * 2, prev.yaw),
    roll: clampFinite(raw.roll, -Math.PI * 2, Math.PI * 2, prev.roll),
    hp: clampFinite(raw.hp, 0, Math.max(1, prev.maxHp), prev.hp),
    airframeId: isValidAirframeId(raw.airframeId) ? raw.airframeId : prev.airframeId,
  };
}

export interface SanitizedOrdnanceFire {
  weaponId: WeaponId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  targetX: number;
  targetY: number;
  targetZ: number;
}

export function sanitizeOrdnanceFire(
  raw: Record<string, unknown>,
  theaterId: TheaterId,
  fallbackPos: { x: number; y: number; z: number; vx: number; vy: number; vz: number },
): SanitizedOrdnanceFire | null {
  if (!isValidWeaponId(raw.weaponId)) return null;
  const radius = THEATERS[theaterId]?.worldRadiusM ?? 25000;
  return {
    weaponId: raw.weaponId,
    x: clampFinite(raw.x, -radius, radius, fallbackPos.x),
    y: clampFinite(raw.y, -50, 30000, fallbackPos.y),
    z: clampFinite(raw.z, -radius, radius, fallbackPos.z),
    vx: clampFinite(raw.vx, -2500, 2500, fallbackPos.vx),
    vy: clampFinite(raw.vy, -2500, 2500, fallbackPos.vy),
    vz: clampFinite(raw.vz, -2500, 2500, fallbackPos.vz),
    targetX: clampFinite(raw.targetX, -radius * 1.5, radius * 1.5, 0),
    targetY: clampFinite(raw.targetY, -100, 30000, 0),
    targetZ: clampFinite(raw.targetZ, -radius * 1.5, radius * 1.5, 0),
  };
}

export function sanitizeDamageAmount(raw: unknown, maxDamage = 250): number {
  return clampFinite(raw, 0, maxDamage, 0);
}

export function sanitizeEnvSync(
  raw: Record<string, unknown>,
): { weatherId?: WeatherId; utcHours?: number } | null {
  const out: { weatherId?: WeatherId; utcHours?: number } = {};
  if (isValidWeatherId(raw.weatherId)) {
    out.weatherId = raw.weatherId;
  }
  if (typeof raw.utcHours === 'number' && Number.isFinite(raw.utcHours)) {
    out.utcHours = ((raw.utcHours % 24) + 24) % 24;
  }
  return out.weatherId !== undefined || out.utcHours !== undefined ? out : null;
}

export function sanitizeCyberAttack(
  raw: Record<string, unknown>,
  maxDamage = 150,
): { targetId: string; payloadId: CyberPayloadId; damageDealt: number } | null {
  if (!isValidCyberPayloadId(raw.payloadId)) return null;
  const targetId = typeof raw.targetId === 'string' ? raw.targetId.trim().slice(0, 64) : '';
  if (!targetId) return null;
  return {
    targetId,
    payloadId: raw.payloadId,
    damageDealt: clampFinite(raw.damageDealt, 0, maxDamage, 0),
  };
}

export function createSocketRateLimiter(maxPerSec = 90) {
  const buckets = new Map<string, number[]>();

  return {
    allow(clientId: string, nowMs = Date.now()): boolean {
      const cutoff = nowMs - 1000;
      let timestamps = buckets.get(clientId);
      if (!timestamps) {
        timestamps = [nowMs];
        buckets.set(clientId, timestamps);
        return true;
      }
      let firstValidIdx = 0;
      while (firstValidIdx < timestamps.length && timestamps[firstValidIdx] <= cutoff) {
        firstValidIdx++;
      }
      if (firstValidIdx > 0) {
        timestamps.splice(0, firstValidIdx);
      }
      if (timestamps.length >= maxPerSec) {
        return false;
      }
      timestamps.push(nowMs);
      return true;
    },
    clear(clientId: string): void {
      buckets.delete(clientId);
    },
  };
}
