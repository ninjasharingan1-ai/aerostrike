import {
  AIRFRAMES,
  PROPULSION_MODULES,
  SENSOR_MODULES,
  WEAPONS,
  WEATHERS,
} from './arsenalData';
import { groundHeightAt, THEATERS } from './geoTheaters';
import { computeAtmosphericGravity, computeSolarState } from './solarGravity';
import {
  ActiveOrdnanceState,
  ComponentConditionState,
  DroneFlightState,
  LoadoutConfig,
  PilotSkillBonuses,
  PredictedImpact,
  SandboxConfig,
  TheaterId,
  TrajectoryPoint,
  WeaponId,
  WeatherId,
} from './types';
import type { FlightModelMode } from './settings';

export const DEFAULT_COMPONENT_CONDITIONS: ComponentConditionState = {
  body: 100,
  wingsRotor: 100,
  propulsion: 100,
  controls: 100,
  sensors: 100,
  landingGear: 100,
};

export interface FlightControlInput {
  pitchInput: number; // -1 (nose down) .. +1 (nose up)
  rollInput: number; // -1 (left) .. +1 (right)
  yawInput: number; // -1 (left) .. +1 (right)
  throttleDelta: number; // -1 .. +1
}

export interface FlightStepContext {
  theaterId: TheaterId;
  weatherId: WeatherId;
  utcHours: number;
  loadout: LoadoutConfig;
  sandbox: SandboxConfig;
  ordnanceMassKg: number;
  elapsedTimeSec: number;
  flightModel?: FlightModelMode;
  skillBonuses?: PilotSkillBonuses;
  kamikazeArmed?: boolean;
  gearDeployed?: boolean;
  disableFuelDepletion?: boolean;
}

export interface KamikazeImpactYield {
  damage: number;
  blastRadiusM: number;
  warheadKg: number;
}

/**
 * Computes total kinetic + HE-frag warhead yield when a drone dives into a target,
 * factoring in the airframe's internal warhead, unspent onboard munitions cook-off, and pilot skills.
 */
export function computeKamikazeImpactPayload(
  airframeId: LoadoutConfig['airframeId'],
  slots: LoadoutConfig['slots'],
  slotAmmo: [number, number, number, number],
  skillBonuses?: PilotSkillBonuses,
): KamikazeImpactYield {
  const af = AIRFRAMES[airframeId];
  let extraWarheadKg = 0;
  for (let i = 0; i < 4; i++) {
    const wId = slots[i];
    const w = wId ? WEAPONS[wId] : undefined;
    if (!w) continue;
    const count = Math.max(0, slotAmmo[i] ?? 0);
    extraWarheadKg += w.warheadKg * count * 0.28;
  }
  const totalWarheadKg = Math.round((af.kamikazeWarheadKg + extraWarheadKg) * 10) / 10;
  const ammoBoost = Math.min(1.65, 1 + extraWarheadKg / Math.max(30, af.kamikazeWarheadKg * 2.5));
  const dmgMult = skillBonuses?.damageMult ?? 1;
  const blastMult = skillBonuses?.blastRadiusMult ?? 1;
  return {
    warheadKg: totalWarheadKg,
    damage: Math.round(af.kamikazeDamage * ammoBoost * dmgMult),
    blastRadiusM: Math.round(af.kamikazeBlastRadiusM * (0.9 + ammoBoost * 0.12) * blastMult),
  };
}

export const MAX_AIM_PITCH_RAD = 1.28; // +-73.3 deg safe pitch envelope below gimbal lock

export function wrapAngleRad(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function clampAimPitchRad(pitch: number): number {
  return Math.max(-MAX_AIM_PITCH_RAD, Math.min(MAX_AIM_PITCH_RAD, pitch));
}

export function aimAnglesToDirection(yaw: number, pitch: number): { x: number; y: number; z: number } {
  const p = clampAimPitchRad(pitch);
  const cosP = Math.cos(p);
  return {
    x: -Math.sin(yaw) * cosP,
    y: Math.sin(p),
    z: -Math.cos(yaw) * cosP,
  };
}

export function directionToAimAngles(dir: { x: number; y: number; z: number }): { yaw: number; pitch: number } {
  const len = Math.max(1e-6, Math.hypot(dir.x, dir.y, dir.z));
  const nx = dir.x / len;
  const ny = Math.max(-0.958, Math.min(0.958, dir.y / len));
  const nz = dir.z / len;
  return {
    yaw: wrapAngleRad(Math.atan2(-nx, -nz)),
    pitch: clampAimPitchRad(Math.asin(ny)),
  };
}

export function computeDirectionAngularErrorRad(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  const lenA = Math.max(1e-6, Math.hypot(a.x, a.y, a.z));
  const lenB = Math.max(1e-6, Math.hypot(b.x, b.y, b.z));
  const dot = Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / (lenA * lenB)));
  return Math.acos(dot);
}

export interface InstructorManualOverride {
  pitchOverride: number;
  rollOverride: number;
  yawOverride: number;
  throttleDelta: number;
}

export interface InstructorOptions {
  autoLevel?: boolean;
  pitchRateRad?: number;
  rollRateRad?: number;
  yawRateRad?: number;
  handoffBlend?: number; // 0..1 smooth post-manual-override ramp
  maxBankRad?: number;
}

/**
 * Stabilized War Thunder-style Mouse Aim Flight Instructor:
 * Converts a persistent world-space aim direction vector into damped bank-to-turn roll,
 * pitch elevator, and coordinated rudder yaw. Suspends tracking cleanly during manual
 * keyboard overrides and blends back smoothly on release without overshoot or oscillation.
 */
export function computeInstructorControlInput(
  drone: DroneFlightState,
  aimDir: { x: number; y: number; z: number },
  manual: InstructorManualOverride,
  options: InstructorOptions = {},
): FlightControlInput {
  const autoLevel = options.autoLevel ?? true;
  const hasManualPitch = Math.abs(manual.pitchOverride) > 0.05;
  const hasManualRoll = Math.abs(manual.rollOverride) > 0.05;
  const hasManualYaw = Math.abs(manual.yawOverride) > 0.05;
  const manualActive = hasManualPitch || hasManualRoll || hasManualYaw;

  if (manualActive) {
    return {
      pitchInput: hasManualPitch ? manual.pitchOverride : 0,
      rollInput: hasManualRoll ? manual.rollOverride : 0,
      yawInput: hasManualYaw ? manual.yawOverride : 0,
      throttleDelta: manual.throttleDelta,
    };
  }

  const { yaw: desiredYaw, pitch: desiredPitch } = directionToAimAngles(aimDir);
  const dYaw = wrapAngleRad(desiredYaw - drone.yaw);
  const dPitch = desiredPitch - drone.pitch;

  const pitchRate = options.pitchRateRad ?? 0;
  const rollRate = options.rollRateRad ?? 0;
  const yawRate = options.yawRateRad ?? 0;
  const maxBankRad = options.maxBankRad ?? 0.96; // ~55 deg realistic UAV bank limit
  const handoffBlend = Math.max(0, Math.min(1, options.handoffBlend ?? 1));

  // Taper bank-to-turn smoothly toward 0 as dYaw shrinks so micro-aiming never rolls erratically
  const bankEnvelope = Math.min(1, Math.abs(dYaw) / 0.16);
  let desiredRoll = 0;
  if (Math.abs(dYaw) > 0.015) {
    desiredRoll = Math.max(-maxBankRad, Math.min(maxBankRad, dYaw * 2.15)) * bankEnvelope;
  } else if (!autoLevel) {
    desiredRoll = drone.roll;
  }

  const dRoll = desiredRoll - drone.roll;
  const instructorRoll = Math.max(-1, Math.min(1, dRoll * 2.55 - rollRate * 0.34)) * handoffBlend;
  const instructorYaw = Math.max(-1, Math.min(1, dYaw * 2.15 - yawRate * 0.30)) * handoffBlend;

  // Compensate pitch drop slightly during steep banks while damping angular rate
  const bankLiftComp = Math.min(0.28, Math.abs(dYaw) * 0.45) * Math.abs(Math.sin(drone.roll));
  const instructorPitch =
    Math.max(-1, Math.min(1, dPitch * 2.95 - pitchRate * 0.32 + bankLiftComp)) * handoffBlend;

  return {
    pitchInput: instructorPitch,
    rollInput: instructorRoll,
    yawInput: instructorYaw,
    throttleDelta: manual.throttleDelta,
  };
}

export interface MouseAimResult {
  aimYaw: number;
  aimPitch: number;
  targetDir: { x: number; y: number; z: number };
}

export interface MouseAimStepInput {
  aimYaw: number;
  aimPitch: number;
  aimDeltaYawRad: number;
  aimDeltaPitchRad: number;
  manualOverrideActive: boolean;
  freeLooking: boolean;
  droneYaw: number;
  dronePitch: number;
  scheme: 'mouse_aim' | 'direct_stick';
}

/**
 * Persistent World-Space Mouse Aim Updater:
 * - Only physical mouse angular deltas (aimDeltaYawRad, aimDeltaPitchRad) modify desired aim.
 * - Zero mouse movement keeps desired world-space aim direction invariant across ticks & cameras.
 * - Holding manual W/S/A/D/Q/E aligns aim smoothly to aircraft nose so release never snaps back.
 * - Holding Free-Look ('C') strictly freezes the world-space aim direction.
 */
export function stepWarThunderAimAngles(params: MouseAimStepInput): MouseAimResult {
  let nextYaw = wrapAngleRad(params.aimYaw);
  let nextPitch = clampAimPitchRad(params.aimPitch);

  if (params.scheme !== 'mouse_aim' || params.manualOverrideActive) {
    nextYaw = wrapAngleRad(params.droneYaw);
    nextPitch = clampAimPitchRad(params.dronePitch);
  } else if (!params.freeLooking) {
    const dy = Number.isFinite(params.aimDeltaYawRad) ? params.aimDeltaYawRad : 0;
    const dp = Number.isFinite(params.aimDeltaPitchRad) ? params.aimDeltaPitchRad : 0;
    if (dy !== 0 || dp !== 0) {
      nextYaw = wrapAngleRad(nextYaw + dy);
      nextPitch = clampAimPitchRad(nextPitch + dp);
    }
  }

  return {
    aimYaw: nextYaw,
    aimPitch: nextPitch,
    targetDir: aimAnglesToDirection(nextYaw, nextPitch),
  };
}

/**
 * Computes first-order ballistic/missile lead intercept point for moving aerial targets.
 */
export function computeLeadPoint(
  shooterPos: { x: number; y: number; z: number },
  targetPos: { x: number; y: number; z: number },
  targetVel: { vx: number; vy: number; vz: number },
  projectileSpeedMs: number,
): { x: number; y: number; z: number } {
  const dx = targetPos.x - shooterPos.x;
  const dy = targetPos.y - shooterPos.y;
  const dz = targetPos.z - shooterPos.z;
  const dist = Math.hypot(dx, dy, dz);
  const speed = Math.max(120, projectileSpeedMs);
  const tLead = Math.max(0.04, Math.min(4.0, dist / speed));
  return {
    x: targetPos.x + targetVel.vx * tLead,
    y: targetPos.y + targetVel.vy * tLead,
    z: targetPos.z + targetVel.vz * tLead,
  };
}

/**
 * Advances 6-DOF aerodynamic drone physics with lift, induced drag, stall,
 * crosswind & turbulence, solar photovoltaic charging, WEP afterburner, and local Somigliana gravity.
 */
export function stepDroneFlight(
  state: DroneFlightState,
  input: FlightControlInput,
  ctx: FlightStepContext,
  dt: number,
): DroneFlightState {
  const airframe = AIRFRAMES[ctx.loadout.airframeId];
  const propulsion = PROPULSION_MODULES[ctx.loadout.propulsionId];
  const sensor = SENSOR_MODULES[ctx.loadout.sensorId];
  const weather = WEATHERS[ctx.weatherId];
  const theater = THEATERS[ctx.theaterId];
  const flightModel: FlightModelMode = ctx.flightModel ?? 'arcade';
  const isArcade = flightModel === 'arcade';
  const isSimulator = flightModel === 'simulator';
  const family = airframe.flightFamily;

  const cond: ComponentConditionState = state.conditions ?? DEFAULT_COMPONENT_CONDITIONS;
  const propulsionHealth = 0.25 + 0.75 * (Math.max(0, Math.min(100, cond.propulsion)) / 100);
  const wingHealth = 0.45 + 0.55 * (Math.max(0, Math.min(100, cond.wingsRotor)) / 100);
  const controlHealth = 0.35 + 0.65 * (Math.max(0, Math.min(100, cond.controls)) / 100);
  const gearDeployed = Boolean(ctx.gearDeployed ?? state.gearDeployed);

  const simDt = Math.min(0.05, Math.max(0.001, dt)) * ctx.sandbox.timeScale;

  // Clone mutable values cleanly
  let { x, y, z, vx, vy, vz, pitch, yaw, roll, throttle, fuelKg, hp } = state;

  const maxThrottle = isArcade ? 1.1 : 1.05;
  const minThrottle = family === 'multirotor' ? 0.12 : 0.05;
  throttle = Math.max(minThrottle, Math.min(maxThrottle, throttle + input.throttleDelta * 0.78 * simDt));

  // Solar + Gravitational environment at current position
  const solar = computeSolarState(theater.latDeg, theater.lonDeg, ctx.utcHours, 172, weather.cloudCover);
  const atmos = computeAtmosphericGravity(
    theater.latDeg,
    y + theater.baseElevationM,
    vx,
    vz,
    ctx.sandbox.enabled ? ctx.sandbox.gravityMultiplier : 1.0,
    ctx.sandbox.enabled ? ctx.sandbox.airDensityMultiplier : 1.0,
  );

  // Wind vector (m/s)
  const windRad = (weather.windHeadingDeg * Math.PI) / 180;
  const gust =
    weather.turbulenceIntensity *
    8.5 *
    Math.sin(ctx.elapsedTimeSec * 2.1 + x * 0.01) *
    Math.cos(ctx.elapsedTimeSec * 1.4 + z * 0.01);
  const windVx = Math.sin(windRad) * (weather.windSpeedMs + gust);
  const windVz = -Math.cos(windRad) * (weather.windSpeedMs + gust);
  const windVy = solar.thermalUpdraftMs + weather.turbulenceIntensity * 3.2 * Math.sin(ctx.elapsedTimeSec * 3.3);

  const vRelX = vx - windVx;
  const vRelY = vy - windVy;
  const vRelZ = vz - windVz;
  const airspeedMs = Math.max(0.5, Math.hypot(vRelX, vRelY, vRelZ));
  const skillAgility = ctx.skillBonuses?.agilityMult ?? 1.0;
  const kamikazeAgility = ctx.kamikazeArmed ? 1.24 : 1.0;

  const wingArea =
    airframe.wingAreaM2 * (ctx.sandbox.enabled ? ctx.sandbox.wingAreaMultiplier : 1.0) * wingHealth;
  const totalMassKg =
    (airframe.dryMassKg + propulsion.massKg + sensor.massKg + fuelKg + ctx.ordnanceMassKg) *
    (ctx.sandbox.enabled ? ctx.sandbox.massMultiplier : 1.0);

  const thrustMult =
    (ctx.sandbox.enabled ? ctx.sandbox.thrustMultiplier : 1.0) *
    (ctx.skillBonuses?.thrustMult ?? 1.0) *
    propulsionHealth;
  const hasFuel = ctx.disableFuelDepletion ? true : fuelKg > 0.5;
  const kamikazeBoost = ctx.kamikazeArmed ? 1.45 : 1.0;

  let aoaDeg = 0;
  let stalling = false;
  let gLoad = 1.0;
  let solarChargeRateW = 0;
  let onGround = false;

  if (family === 'multirotor') {
    // FAMILY 2: Heavy Multirotor (Hover, VTOL climb/descent, tilt-for-thrust, instant electric yaw)
    const maxTiltRad = isArcade ? 0.55 : isSimulator ? 0.78 : 0.68;
    const turbScale = isArcade ? 0.45 : isSimulator ? 1.25 : 0.85;
    const turbPitch = weather.turbulenceIntensity * 0.06 * turbScale * Math.sin(ctx.elapsedTimeSec * 5.7);
    const turbRoll = weather.turbulenceIntensity * 0.08 * turbScale * Math.cos(ctx.elapsedTimeSec * 4.9);

    const rotAuthority = (isArcade ? 1.15 : isSimulator ? 0.92 : 1.0) * skillAgility * controlHealth;
    roll += (input.rollInput * airframe.maxRollRateRad * rotAuthority + turbRoll) * simDt;
    pitch += (input.pitchInput * airframe.maxPitchRateRad * rotAuthority + turbPitch) * simDt;
    yaw = wrapAngleRad(yaw + input.yawInput * airframe.maxYawRateRad * rotAuthority * 1.2 * simDt);

    // Self-leveling damper (reduced in Simulator manual mode)
    const levelRate = isSimulator ? 0.45 : isArcade ? 3.2 : 2.1;
    if (Math.abs(input.rollInput) < 0.02) roll *= Math.exp(-levelRate * simDt);
    if (Math.abs(input.pitchInput) < 0.02) pitch *= Math.exp(-levelRate * simDt);

    roll = Math.max(-maxTiltRad, Math.min(maxTiltRad, roll));
    pitch = Math.max(-maxTiltRad, Math.min(maxTiltRad, pitch));

    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);

    // Collective rotor thrust sustains hover near ~55% throttle; >55% climbs vertically; <55% descends cleanly
    const hoverWeightN = totalMassKg * atmos.localGravityMs2;
    const rotorThrustN = hasFuel
      ? hoverWeightN * (0.45 + throttle * 1.15) * kamikazeBoost * thrustMult * wingHealth
      : 0;
    const horizDriveN = hoverWeightN * (isArcade ? 2.4 : 1.95) * thrustMult;
    const tiltFactorFwd = -Math.sin(pitch) * 1.35 + Math.max(0, throttle - 0.55) * 0.72;
    const tiltFactorLat = -Math.sin(roll) * 1.25;

    const dragCoef = 1.55 * (1 + (1 - wingHealth) * 0.5) * (ctx.skillBonuses?.dragMult ?? 1.0);
    const fx = (fwdX * tiltFactorFwd + rightX * tiltFactorLat) * horizDriveN - 0.5 * atmos.airDensityKgM3 * dragCoef * vRelX * airspeedMs;
    const fy = rotorThrustN * Math.cos(roll) * Math.cos(pitch) - hoverWeightN - 0.5 * atmos.airDensityKgM3 * 1.9 * vRelY * Math.abs(vRelY);
    const fz = (fwdZ * tiltFactorFwd + rightZ * tiltFactorLat) * horizDriveN - 0.5 * atmos.airDensityKgM3 * dragCoef * vRelZ * airspeedMs;

    vx += (fx / totalMassKg + atmos.coriolisAccelX) * simDt;
    vy += (fy / totalMassKg) * simDt;
    vz += (fz / totalMassKg + atmos.coriolisAccelZ) * simDt;

    stalling = false;
    aoaDeg = (pitch * 180) / Math.PI;
    gLoad = Math.max(0.15, Math.min(airframe.maxG, rotorThrustN / Math.max(1, hoverWeightN)));
  } else {
    // FAMILIES 1, 3, 4: Fixed-Wing Prop, Jet-Powered Stealth/Interceptor, Loitering UAV
    const stallFloor =
      family === 'jet_fixed_wing' ? 62 : family === 'loitering_uav' ? 38 : 44;
    const familyBias =
      family === 'jet_fixed_wing'
        ? 1.18
        : family === 'loitering_uav'
          ? ctx.kamikazeArmed
            ? 1.32
            : 0.94
          : 1.0;

    const minAuthorityFloor = isArcade ? 0.55 : isSimulator ? 0.24 : 0.36;
    const presetAgility = isArcade ? 1.25 : isSimulator ? 0.92 : 1.0;
    const authority =
      Math.min(1.0, Math.max(minAuthorityFloor, airspeedMs / stallFloor)) *
      presetAgility *
      familyBias *
      skillAgility *
      kamikazeAgility *
      controlHealth;

    const turbScale = isArcade ? 0.5 : isSimulator ? 1.35 : 1.0;
    const turbPitch = weather.turbulenceIntensity * 0.09 * turbScale * Math.sin(ctx.elapsedTimeSec * 5.7);
    const turbRoll = weather.turbulenceIntensity * 0.14 * turbScale * Math.cos(ctx.elapsedTimeSec * 4.9);

    // Subtle propeller torque / P-factor in Simulator mode for fixed-wing props
    const propTorqueRoll =
      isSimulator && family === 'fixed_wing_prop' ? (throttle - 0.65) * 0.12 : 0;

    roll += (input.rollInput * airframe.maxRollRateRad * authority + turbRoll + propTorqueRoll) * simDt;
    if (Math.abs(input.rollInput) < 0.02 && !isSimulator) {
      roll *= Math.exp(-(isArcade ? 2.1 : 1.15) * simDt);
    }
    const maxRoll = family === 'jet_fixed_wing' ? Math.PI * 0.85 : Math.PI * 0.72;
    roll = Math.max(-maxRoll, Math.min(maxRoll, roll));

    pitch += (input.pitchInput * airframe.maxPitchRateRad * authority + turbPitch) * simDt;
    if (Math.abs(input.pitchInput) < 0.012 && !isSimulator) {
      pitch *= Math.exp(-(isArcade ? 0.16 : 0.1) * simDt);
    }
    pitch = Math.max(-Math.PI * 0.45, Math.min(Math.PI * 0.45, pitch));

    const bankTurnMult = isArcade ? 2.45 : isSimulator ? 1.72 : 1.95;
    const bankTurnRate = Math.sin(roll) * (atmos.localGravityMs2 / Math.max(35, airspeedMs)) * bankTurnMult;
    yaw = wrapAngleRad(yaw + (input.yawInput * airframe.maxYawRateRad * authority + bankTurnRate) * simDt);

    const cosP = Math.cos(pitch);
    const fwdX = -Math.sin(yaw) * cosP;
    const fwdY = Math.sin(pitch);
    const fwdZ = -Math.cos(yaw) * cosP;

    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const sinR = Math.sin(roll);
    const cosR = Math.cos(roll);

    const upBaseX = Math.sin(yaw) * Math.sin(pitch);
    const upBaseY = Math.cos(pitch);
    const upBaseZ = Math.cos(yaw) * Math.sin(pitch);

    const wingUpX = upBaseX * cosR - rightX * sinR;
    const wingUpY = upBaseY * cosR;
    const wingUpZ = upBaseZ * cosR - rightZ * sinR;

    const dirX = vRelX / airspeedMs;
    const dirY = vRelY / airspeedMs;
    const dirZ = vRelZ / airspeedMs;
    const upDot = dirX * wingUpX + dirY * wingUpY + dirZ * wingUpZ;
    const aoaRad = Math.atan2(-upDot, Math.max(0.1, dirX * fwdX + dirY * fwdY + dirZ * fwdZ));
    aoaDeg = (aoaRad * 180) / Math.PI;

    const stallRad = (airframe.stallAngleDeg * Math.PI) / 180;
    const minStallSpeedMs =
      family === 'jet_fixed_wing'
        ? isSimulator
          ? 56
          : 44
        : Math.min(isArcade ? 38 : isSimulator ? 52 : 46, 16 + Math.sqrt(airframe.dryMassKg / Math.max(1, airframe.wingAreaM2)) * 2.8);
    stalling = Math.abs(aoaRad) > stallRad && airspeedMs < minStallSpeedMs;

    const clSlope = (2 * Math.PI * airframe.aspectRatio) / (airframe.aspectRatio + 2);
    const clBase = isArcade ? 0.34 : isSimulator ? 0.22 : 0.28;
    let cl = clBase + clSlope * aoaRad;
    if (Math.abs(aoaRad) > stallRad) {
      cl *= isArcade ? 0.72 : isSimulator ? 0.42 : 0.55;
    }
    cl = Math.max(-airframe.clMax * 0.65, Math.min(airframe.clMax * (isArcade ? 1.15 : 1.0), cl));

    const eOswald = family === 'jet_fixed_wing' ? 0.88 : family === 'loitering_uav' ? 0.79 : 0.84;
    const turnBleed = 1 + Math.min(0.45, Math.abs(aoaRad) * (isSimulator ? 0.8 : 0.65));
    const cdInduced = ((cl * cl) / (Math.PI * airframe.aspectRatio * eOswald)) * turnBleed;
    const mach = airspeedMs / atmos.speedOfSoundMs;
    const waveDrag = mach > 0.88 ? Math.pow(mach - 0.88, 2) * (family === 'jet_fixed_wing' ? 0.085 : 0.14) : 0;
    const gearDragPenalty = gearDeployed ? 0.022 : 0;
    const wingDamageDrag = (1 - wingHealth) * 0.045;
    const skillDragMult = ctx.skillBonuses?.dragMult ?? 1.0;
    const cd =
      airframe.cd0 * (isArcade ? 0.82 : isSimulator ? 1.08 : 1.0) * skillDragMult +
      cdInduced +
      waveDrag +
      gearDragPenalty +
      wingDamageDrag;

    const dynamicPressure = 0.5 * atmos.airDensityKgM3 * airspeedMs * airspeedMs;
    let liftN = dynamicPressure * wingArea * cl;
    const dragN = dynamicPressure * wingArea * cd;

    // Ground effect cushion within 1 wingspan above ground
    const preGroundY = Math.max(theater.waterLevelM, groundHeightAt(ctx.theaterId, x, z));
    const preAgl = Math.max(0, y - preGroundY);
    if (preAgl < airframe.wingspanM) {
      liftN *= 1 + 0.18 * (1 - preAgl / Math.max(1, airframe.wingspanM));
    }

    const airframeThrustScale =
      family === 'jet_fixed_wing'
        ? 1.08
        : airframe.dryMassKg < 550
          ? Math.min(1.0, Math.max(0.24, (airframe.dryMassKg + 140) / 840))
          : 1.0;
    const propMachRolloff =
      family === 'fixed_wing_prop' && mach > propulsion.optimalMach
        ? Math.max(0.22, 1 - (mach - propulsion.optimalMach) * 2.1)
        : 1.0;
    const machFactor =
      (mach > propulsion.maxMach ? Math.max(0.18, 1 - (mach - propulsion.maxMach) * 1.35) : 1.0) * propMachRolloff;
    const airDensityThrustFactor = Math.min(1.15, Math.pow(atmos.airDensityKgM3 / 1.225, 0.55));
    const wepThrustMult = throttle > 1.0 ? 1.0 + (throttle - 1.0) * (family === 'jet_fixed_wing' ? 3.2 : 2.8) : 1.0;
    const thrustN = hasFuel
      ? propulsion.maxThrustN *
        airframeThrustScale *
        kamikazeBoost *
        Math.min(1.0, throttle) *
        wepThrustMult *
        thrustMult *
        machFactor *
        airDensityThrustFactor *
        (isArcade ? 1.15 : 1.0)
      : 0;

    if (!ctx.disableFuelDepletion) {
      solarChargeRateW =
        solar.irradianceWm2 *
        airframe.solarWingAreaM2 *
        0.24 *
        sensor.solarEfficiencyBonus *
        (ctx.skillBonuses?.solarChargeMult ?? 1.0);
      const wepBurnMult = throttle > 1.0 ? 1.65 : 1.0;
      const skillFuelBurnMult = ctx.skillBonuses?.fuelBurnMult ?? 1.0;
      const fuelBurnKg = thrustN * propulsion.specificFuelConsumption * wepBurnMult * skillFuelBurnMult * 1e-5 * simDt;
      const solarFuelEquivalent = (solarChargeRateW / 45000) * simDt;
      fuelKg = Math.max(0, Math.min(airframe.maxFuelKg, fuelKg - fuelBurnKg + solarFuelEquivalent));
    }

    const fx = thrustN * fwdX + liftN * wingUpX - dragN * dirX + totalMassKg * atmos.coriolisAccelX;
    const fy = thrustN * fwdY + liftN * wingUpY - dragN * dirY - totalMassKg * atmos.localGravityMs2;
    const fz = thrustN * fwdZ + liftN * wingUpZ - dragN * dirZ + totalMassKg * atmos.coriolisAccelZ;

    vx += (fx / totalMassKg) * simDt;
    vy += (fy / totalMassKg) * simDt;
    vz += (fz / totalMassKg) * simDt;

    // Weathercock alignment damping (reduced in Simulator for realistic slip/drift)
    const speed = Math.hypot(vx, vy, vz);
    const alignCoef = isArcade ? 3.85 : isSimulator ? 1.35 : 2.35;
    const alignRate = Math.min(1, alignCoef * simDt);
    vx += (fwdX * speed - vx) * alignRate;
    vy += (fwdY * speed - vy) * alignRate * (isSimulator ? 0.25 : 0.42);
    vz += (fwdZ * speed - vz) * alignRate;

    // Stall nose-drop torque in Simulator / Realistic when airspeed collapses
    if (stalling && isSimulator) {
      pitch = Math.max(-0.55, pitch - 0.55 * simDt);
    }

    gLoad = Math.max(-3, Math.min(airframe.maxG + 2, liftN / (totalMassKg * 9.80665)));
  }

  x += vx * simDt;
  y += vy * simDt;
  z += vz * simDt;

  // Soft perimeter boundary
  const maxRadius = theater.worldRadiusM * 0.96;
  const distFromCenter = Math.hypot(x, z);
  if (distFromCenter > maxRadius) {
    const scale = maxRadius / distFromCenter;
    x *= scale;
    z *= scale;
    const inwardYaw = Math.atan2(x, z);
    yaw = yaw + Math.sin(inwardYaw - yaw) * 0.15;
  }

  // Terrain contact, gear rollout, multirotor hover landing, or automatic recovery cushion
  const groundY = Math.max(theater.waterLevelM, groundHeightAt(ctx.theaterId, x, z));
  let aglMeters = y - groundY;
  const gearClearance = family === 'multirotor' ? 0.75 : 1.1;

  if (ctx.kamikazeArmed) {
    if (aglMeters < 0.5) {
      y = groundY + 0.5;
      aglMeters = 0.5;
    }
  } else if (family === 'multirotor' || gearDeployed || isSimulator) {
    if (aglMeters <= gearClearance) {
      const hardSinkThreshold = gearDeployed ? -7.5 : family === 'multirotor' ? -6.5 : -4.0;
      if (vy < hardSinkThreshold) {
        const gearFactor = 0.55 + 0.45 * (cond.landingGear / 100);
        hp = Math.max(0, hp - (Math.abs(vy) - Math.abs(hardSinkThreshold)) * (2.1 / gearFactor));
      }
      y = groundY + gearClearance;
      aglMeters = gearClearance;
      onGround = true;
      vy = Math.max(0, vy);
      roll *= Math.exp(-6.0 * simDt);
      pitch = Math.max(-0.04, Math.min(0.16, pitch));
      const brakeDrag = Math.exp(-(throttle < 0.22 ? 0.85 : 0.22) * simDt);
      vx *= brakeDrag;
      vz *= brakeDrag;
    }
  } else if (aglMeters < 6) {
    // Terrain scrape / automatic terrain-following recovery cushion (airborne fixed-wing combat mode)
    if (vy < -22) {
      hp = Math.max(0, hp - Math.abs(vy) * 0.85);
    }
    y = groundY + 6;
    vy = Math.max(4, Math.abs(vy) * 0.25);
    pitch = Math.max(0.08, pitch);
    aglMeters = 6;
  }

  y = Math.min(28000, y);

  const postRelVx = vx - windVx;
  const postRelVy = vy - windVy;
  const postRelVz = vz - windVz;
  const postAirspeedMs = Math.hypot(postRelVx, postRelVy, postRelVz);
  const groundSpeedMs = Math.hypot(vx, vy, vz);
  const postMach = postAirspeedMs / atmos.speedOfSoundMs;

  return {
    ...state,
    x,
    y,
    z,
    vx,
    vy,
    vz,
    pitch,
    yaw,
    roll,
    throttle,
    airspeedMs: postAirspeedMs,
    groundSpeedMs,
    mach: postMach,
    aglMeters,
    aoaDeg,
    gLoad,
    stalling,
    hp,
    fuelKg,
    solarChargeRateW,
    gearDeployed,
    onGround,
    conditions: cond,
  };
}

/**
 * Advances a fired missile, glide bomb, ballistic missile, cruise missile, or cannon projectile
 * using real boost-glide-ballistic equations, L/D lift, proportional navigation, wind, and Coriolis.
 */
export function stepOrdnance(
  ord: ActiveOrdnanceState,
  ctx: {
    theaterId: TheaterId;
    weatherId: WeatherId;
    sandbox: SandboxConfig;
    targetPos?: { x: number; y: number; z: number } | null;
    skillBonuses?: PilotSkillBonuses;
  },
  dt: number,
): ActiveOrdnanceState {
  const spec = WEAPONS[ord.weaponId];
  const weather = WEATHERS[ctx.weatherId];
  const theater = THEATERS[ctx.theaterId];
  const simDt = Math.min(0.05, Math.max(0.001, dt)) * ctx.sandbox.timeScale;

  let { x, y, z, vx, vy, vz, ageSec, wingDeployed, phase } = ord;
  ageSec += simDt;

  if (ctx.targetPos) {
    ord.targetX = ctx.targetPos.x;
    ord.targetY = ctx.targetPos.y;
    ord.targetZ = ctx.targetPos.z;
  }

  const atmos = computeAtmosphericGravity(
    theater.latDeg,
    y + theater.baseElevationM,
    vx,
    vz,
    ctx.sandbox.enabled ? ctx.sandbox.gravityMultiplier : 1.0,
    ctx.sandbox.enabled ? ctx.sandbox.airDensityMultiplier : 1.0,
  );

  const windRad = (weather.windHeadingDeg * Math.PI) / 180;
  const windVx = Math.sin(windRad) * weather.windSpeedMs;
  const windVz = -Math.cos(windRad) * weather.windSpeedMs;

  const vRelX = vx - windVx;
  const vRelY = vy;
  const vRelZ = vz - windVz;
  const speed = Math.max(1, Math.hypot(vRelX, vRelY, vRelZ));

  let ax = atmos.coriolisAccelX;
  let ay = -atmos.localGravityMs2;
  let az = atmos.coriolisAccelZ;

  const guidanceMult =
    (ctx.sandbox.enabled ? ctx.sandbox.guidanceGainMultiplier : 1.0) *
    (ord.ownerId === 'player' ? (ctx.skillBonuses?.guidanceGainMult ?? 1.0) : 1.0);

  if (spec.category === 'cannon') {
    phase = 'bullet';
    // Pure ballistic drop + aerodynamic drag + wind drift
    const dragDecel = 0.00045 * (atmos.airDensityKgM3 / 1.225) * speed;
    ax -= (vRelX / speed) * dragDecel;
    ay -= (vRelY / speed) * dragDecel;
    az -= (vRelZ / speed) * dragDecel;
  } else if (spec.category === 'drop_bomb') {
    phase = 'glide';
    wingDeployed = true;
    // Free-fall shaped-charge drop bomb with fin stabilization + minor optical wind-correction trim
    const dragDecel = 0.00062 * (atmos.airDensityKgM3 / 1.225) * speed;
    ax -= (vRelX / speed) * dragDecel;
    ay -= (vRelY / speed) * dragDecel;
    az -= (vRelZ / speed) * dragDecel;

    const dx = ord.targetX - x;
    const dz = ord.targetZ - z;
    const horizDist = Math.hypot(dx, dz);
    if (horizDist > 4 && horizDist < 1200 && spec.guidanceGain > 0) {
      const trim = spec.guidanceGain * guidanceMult * 0.16;
      ax += (dx / horizDist) * trim * 8;
      az += (dz / horizDist) * trim * 8;
    }
  } else if (spec.category === 'glide_bomb') {
    // Wing deployment 0.35s after release -> high L/D aerodynamic glide
    wingDeployed = ageSec > 0.35;
    phase = 'glide';

    if (wingDeployed) {
      // Lift opposes gravity scaled by glide ratio L/D and air density
      const densityScale = Math.min(1.2, atmos.airDensityKgM3 / 1.0);
      const liftRatio = Math.min(0.92, (spec.glideLiftToDrag / 15.0) * densityScale);
      ay += atmos.localGravityMs2 * liftRatio;
      // Gentle forward glide sustain when descending
      const horizSpeed = Math.hypot(vx, vz);
      if (horizSpeed > 1) {
        const dragDecel = (atmos.localGravityMs2 / Math.max(4, spec.glideLiftToDrag)) * 0.35;
        ax -= (vRelX / speed) * dragDecel;
        az -= (vRelZ / speed) * dragDecel;
      }

      // Terminal GPS/INS/Laser steering toward target
      const dx = ord.targetX - x;
      const dy = ord.targetY - y;
      const dz = ord.targetZ - z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 5 && dist < 4500) {
        const gain = spec.guidanceGain * guidanceMult;
        const desiredVx = (dx / dist) * speed;
        const desiredVy = (dy / dist) * speed;
        const desiredVz = (dz / dist) * speed;
        ax += (desiredVx - vx) * gain * 0.45;
        ay += (desiredVy - vy) * gain * 0.35;
        az += (desiredVz - vz) * gain * 0.45;
      }
    }
  } else if (spec.category === 'ballistic_missile') {
    const isBoosting = ageSec < spec.boostDurationSec;
    if (isBoosting) {
      phase = 'ballistic_ascent';
      // Lofted 52-degree climb toward target bearing
      const dx = ord.targetX - x;
      const dz = ord.targetZ - z;
      const horizDist = Math.max(1, Math.hypot(dx, dz));
      const loftAngle = 0.88; // ~50 deg boost trajectory
      const dirX = (dx / horizDist) * Math.cos(loftAngle);
      const dirY = Math.sin(loftAngle);
      const dirZ = (dz / horizDist) * Math.cos(loftAngle);
      const thrustAccel = spec.boostThrustN / spec.massKg;
      ax += dirX * thrustAccel;
      ay += dirY * thrustAccel;
      az += dirZ * thrustAccel;
    } else {
      phase = vy > 0 ? 'ballistic_ascent' : 'ballistic_terminal';
      // Atmospheric drag in lower altitudes only
      const dragDecel = 0.00018 * (atmos.airDensityKgM3 / 1.225) * speed;
      ax -= (vRelX / speed) * dragDecel;
      ay -= (vRelY / speed) * dragDecel;
      az -= (vRelZ / speed) * dragDecel;

      // Terminal INS/MaRV correction in final 2.5 seconds / descent
      if (vy < 0) {
        const dx = ord.targetX - x;
        const dy = ord.targetY - y;
        const dz = ord.targetZ - z;
        const dist = Math.max(1, Math.hypot(dx, dy, dz));
        const gain = spec.guidanceGain * guidanceMult * 0.6;
        ax += ((dx / dist) * speed - vx) * gain;
        az += ((dz / dist) * speed - vz) * gain;
      }
    }
  } else {
    // ATGM, AAM, or Cruise Missile with boost/cruise thrust + proportional navigation
    const isBoosting = ageSec < spec.boostDurationSec;
    phase = spec.category === 'cruise_missile' ? 'cruise' : isBoosting ? 'boost' : 'glide';
    const dx = ord.targetX - x;
    const dy = ord.targetY - y;
    const dz = ord.targetZ - z;
    const dist = Math.max(1, Math.hypot(dx, dy, dz));

    if (isBoosting) {
      const thrustAccel = spec.boostThrustN / spec.massKg;
      const maxSpeed = spec.machMax * atmos.speedOfSoundMs;
      if (speed < maxSpeed) {
        ax += (dx / dist) * thrustAccel;
        ay += (dy / dist) * thrustAccel;
        az += (dz / dist) * thrustAccel;
      }
    }

    // Aerodynamic lift balances gravity during powered cruise/homing
    ay += atmos.localGravityMs2 * 0.95;

    const gain = spec.guidanceGain * guidanceMult;
    const desiredSpeed = Math.max(speed, spec.initialSpeedMs + 140);
    const steerScale = Math.min(3.5, gain * 0.85);
    ax += ((dx / dist) * desiredSpeed - vx) * steerScale;
    ay += ((dy / dist) * desiredSpeed - vy) * steerScale;
    az += ((dz / dist) * desiredSpeed - vz) * steerScale;
  }

  vx += ax * simDt;
  vy += ay * simDt;
  vz += az * simDt;

  x += vx * simDt;
  y += vy * simDt;
  z += vz * simDt;

  return {
    ...ord,
    x,
    y,
    z,
    vx,
    vy,
    vz,
    ageSec,
    wingDeployed,
    phase,
  };
}

/**
 * Predicts the full 3D flight trajectory, apogee, flight time, and ground impact
 * coordinates for the selected ordnance (for CCRP/CCIP HUD trajectory arc).
 */
export function predictOrdnanceTrajectory(
  drone: DroneFlightState,
  weaponId: WeaponId,
  targetPos: { x: number; y: number; z: number },
  ctx: {
    theaterId: TheaterId;
    weatherId: WeatherId;
    sandbox: SandboxConfig;
    skillBonuses?: PilotSkillBonuses;
  },
): PredictedImpact {
  const spec = WEAPONS[weaponId];
  const cosP = Math.cos(drone.pitch);
  const fwdX = -Math.sin(drone.yaw) * cosP;
  const fwdY = Math.sin(drone.pitch);
  const fwdZ = -Math.cos(drone.yaw) * cosP;

  let sim: ActiveOrdnanceState = {
    id: 'preview',
    ownerId: 'player',
    weaponId,
    x: drone.x,
    y: drone.y - 1.5,
    z: drone.z,
    vx: drone.vx + fwdX * spec.initialSpeedMs,
    vy: drone.vy + fwdY * spec.initialSpeedMs,
    vz: drone.vz + fwdZ * spec.initialSpeedMs,
    ageSec: 0,
    maxLifetimeSec: 45,
    targetId: null,
    targetX: targetPos.x,
    targetY: targetPos.y,
    targetZ: targetPos.z,
    wingDeployed: false,
    phase: 'glide',
  };

  const points: TrajectoryPoint[] = [{ x: sim.x, y: sim.y, z: sim.z, t: 0 }];
  let apogeeM = sim.y;
  let maxMach = drone.mach;

  // Use a 0.05s integration step aligned with stepOrdnance's stability bound and
  // normalize timeScale to 1.0 so CCRP/CCIP prediction arcs are invariant to slow-motion.
  const stepDt = 0.05;
  const maxSteps = spec.category === 'cannon' ? 80 : 480;
  const sampleStride = spec.category === 'cannon' ? 4 : 10;
  const previewCtx = {
    ...ctx,
    sandbox: { ...ctx.sandbox, timeScale: 1.0 },
    targetPos,
  };
  const theater = THEATERS[ctx.theaterId];
  const densityMult = ctx.sandbox.enabled ? ctx.sandbox.airDensityMultiplier : 1.0;
  const gravMult = ctx.sandbox.enabled ? ctx.sandbox.gravityMultiplier : 1.0;

  for (let i = 0; i < maxSteps; i++) {
    sim = stepOrdnance(sim, previewCtx, stepDt);
    apogeeM = Math.max(apogeeM, sim.y);
    const atmos = computeAtmosphericGravity(
      theater.latDeg,
      sim.y + theater.baseElevationM,
      sim.vx,
      sim.vz,
      gravMult,
      densityMult,
    );
    maxMach = Math.max(maxMach, Math.hypot(sim.vx, sim.vy, sim.vz) / atmos.speedOfSoundMs);

    if (i % sampleStride === 0) {
      points.push({ x: sim.x, y: sim.y, z: sim.z, t: sim.ageSec });
    }

    const groundY = Math.max(
      theater.waterLevelM,
      groundHeightAt(ctx.theaterId, sim.x, sim.z),
    );
    if (sim.y <= groundY) {
      points.push({ x: sim.x, y: groundY, z: sim.z, t: sim.ageSec });
      return {
        points,
        impactX: sim.x,
        impactY: groundY,
        impactZ: sim.z,
        flightTimeSec: sim.ageSec,
        apogeeM,
        maxMach,
      };
    }
  }

  return {
    points,
    impactX: sim.x,
    impactY: sim.y,
    impactZ: sim.z,
    flightTimeSec: sim.ageSec,
    apogeeM,
    maxMach,
  };
}
