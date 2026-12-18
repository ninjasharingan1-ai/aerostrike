export type GraphicsPreset = 'low' | 'balanced' | 'high' | 'ultra';
export type ControlScheme = 'mouse_aim' | 'direct_stick';
export type FlightModelMode = 'arcade' | 'realistic' | 'simulator';
export type HudUnitsMode = 'knots_m' | 'kmh_ft';
export type UiLanguage = 'en' | 'ar';

export type KeybindAction =
  | 'fire'
  | 'cycleTarget'
  | 'markRecon'
  | 'eoirMode'
  | 'flares'
  | 'gear'
  | 'kamikaze'
  | 'cyber'
  | 'cycleFireMode';

export type KeybindMap = Record<KeybindAction, string>;

export const DEFAULT_KEYBINDS: KeybindMap = {
  fire: 'Space',
  cycleTarget: 'Tab',
  markRecon: 'KeyT',
  eoirMode: 'KeyU',
  flares: 'KeyF',
  gear: 'KeyG',
  kamikaze: 'KeyK',
  cyber: 'KeyX',
  cycleFireMode: 'KeyR',
};

export interface GraphicsSettings {
  preset: GraphicsPreset;
  shadows: boolean;
  clouds: boolean;
  resolutionScale: number; // 0.6 .. 1.5
  fovDeg: number; // 54 .. 84
  exposure: number; // 0.85 .. 1.4
}

export interface ControlSettings {
  scheme: ControlScheme;
  mouseSensitivity: number; // 0.2 .. 3.0 (Mouse Aim sensitivity)
  freeLookSensitivity: number; // 0.2 .. 3.0 (Hold C Free-Look sensitivity)
  aimSmoothing: number; // 0.0 .. 1.0 (0 = raw 1:1 immediate aim, higher = smoothed slew)
  deadzonePx: number; // 0 .. 12 px deadzone before angular actuation
  responseCurve: number; // 1.0 .. 2.2 power exponent on mouse deflection
  invertX: boolean;
  invertY: boolean;
  instructorAutoLevel: boolean;
  keybinds: KeybindMap;
}

export interface GameplaySettings {
  flightModel: FlightModelMode;
  hudUnits: HudUnitsMode;
  showLeadIndicator: boolean;
  radarWarningAudio: boolean;
  reducedMotion: boolean;
  colorblindSafe: boolean;
  highContrastReticle: boolean;
  rtlUi: boolean;
  language: UiLanguage;
}

export interface GameSettings {
  schemaVersion: number;
  graphics: GraphicsSettings;
  controls: ControlSettings;
  gameplay: GameplaySettings;
}

export const SETTINGS_SCHEMA_VERSION = 2;
const STORAGE_KEY = 'aerostrike_settings_v1';

export const GRAPHICS_PRESETS: Record<GraphicsPreset, GraphicsSettings> = {
  low: {
    preset: 'low',
    shadows: false,
    clouds: false,
    resolutionScale: 0.75,
    fovDeg: 62,
    exposure: 1.05,
  },
  balanced: {
    preset: 'balanced',
    shadows: true,
    clouds: true,
    resolutionScale: 1.0,
    fovDeg: 64,
    exposure: 1.1,
  },
  high: {
    preset: 'high',
    shadows: true,
    clouds: true,
    resolutionScale: 1.0,
    fovDeg: 66,
    exposure: 1.15,
  },
  ultra: {
    preset: 'ultra',
    shadows: true,
    clouds: true,
    resolutionScale: 1.25,
    fovDeg: 68,
    exposure: 1.2,
  },
};

export const DEFAULT_SETTINGS: GameSettings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  graphics: { ...GRAPHICS_PRESETS.high },
  controls: {
    scheme: 'mouse_aim',
    mouseSensitivity: 1.0,
    freeLookSensitivity: 1.0,
    aimSmoothing: 0.0,
    deadzonePx: 0,
    responseCurve: 1.0,
    invertX: false,
    invertY: false,
    instructorAutoLevel: true,
    keybinds: { ...DEFAULT_KEYBINDS },
  },
  gameplay: {
    flightModel: 'arcade',
    hudUnits: 'knots_m',
    showLeadIndicator: true,
    radarWarningAudio: true,
    reducedMotion: false,
    colorblindSafe: false,
    highContrastReticle: true,
    rtlUi: false,
    language: 'en',
  },
};

export function applyGraphicsPreset(preset: GraphicsPreset): GraphicsSettings {
  return { ...GRAPHICS_PRESETS[preset] };
}

export function migrateSettings(rawParsed: unknown): GameSettings {
  if (!rawParsed || typeof rawParsed !== 'object') {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const parsed = rawParsed as Partial<GameSettings>;
  const rawFlight = parsed.gameplay?.flightModel;
  const validFlight: FlightModelMode =
    rawFlight === 'arcade' || rawFlight === 'realistic' || rawFlight === 'simulator'
      ? rawFlight
      : DEFAULT_SETTINGS.gameplay.flightModel;

  return {
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    graphics: { ...DEFAULT_SETTINGS.graphics, ...(parsed.graphics ?? {}) },
    controls: {
      ...DEFAULT_SETTINGS.controls,
      ...(parsed.controls ?? {}),
      deadzonePx: Math.max(0, Math.min(12, Number(parsed.controls?.deadzonePx ?? 0) || 0)),
      responseCurve: Math.max(1.0, Math.min(2.2, Number(parsed.controls?.responseCurve ?? 1.0) || 1.0)),
      keybinds: {
        ...DEFAULT_KEYBINDS,
        ...(parsed.controls?.keybinds ?? {}),
      },
    },
    gameplay: {
      ...DEFAULT_SETTINGS.gameplay,
      ...(parsed.gameplay ?? {}),
      flightModel: validFlight,
    },
  };
}

export function loadSettings(): GameSettings {
  if (typeof window === 'undefined' || !window.localStorage) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    return migrateSettings(JSON.parse(raw));
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export function saveSettings(settings: GameSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...settings, schemaVersion: SETTINGS_SCHEMA_VERSION }),
    );
  } catch {
    // Ignore storage quota errors
  }
}
