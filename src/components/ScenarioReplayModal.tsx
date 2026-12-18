import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  Film,
  Pause,
  Play,
  Sliders,
  Upload,
  X,
} from 'lucide-react';
import {
  BUILT_IN_SCENARIOS,
  parseScenarioJson,
  sampleReplayAtTime,
} from '../sim/scenarios';
import { MISSION_MODE_DESCRIPTIONS } from '../sim/core/missionDirector';
import { THEATERS } from '../sim/geoTheaters';
import { WEATHERS } from '../sim/arsenalData';
import {
  MissionModeId,
  ReplayKeyframe,
  ScenarioDefinition,
  TheaterId,
  WeatherId,
} from '../sim/types';

interface ScenarioReplayModalProps {
  open: boolean;
  initialTab?: 'scenarios' | 'replay';
  theaterId: TheaterId;
  missionMode: MissionModeId;
  activeScenario: ScenarioDefinition | null;
  replayKeyframes: ReplayKeyframe[];
  onApplyScenario: (scenario: ScenarioDefinition, launchNow: boolean) => void;
  onSelectMode: (mode: MissionModeId) => void;
  onClose: () => void;
}

export const ScenarioReplayModal: React.FC<ScenarioReplayModalProps> = ({
  open,
  initialTab,
  theaterId,
  missionMode,
  activeScenario,
  replayKeyframes,
  onApplyScenario,
  onSelectMode,
  onClose,
}) => {
  const [tab, setTab] = useState<'scenarios' | 'replay'>(
    initialTab ?? (replayKeyframes.length >= 2 ? 'replay' : 'scenarios'),
  );
  const [customName, setCustomName] = useState(
    activeScenario?.name ?? 'Custom Sortie Trial',
  );
  const [customTheater, setCustomTheater] = useState<TheaterId>(
    activeScenario?.theaterId ?? theaterId,
  );
  const [customWeather, setCustomWeather] = useState<WeatherId>(
    activeScenario?.weatherId ?? 'clear',
  );
  const [customMode, setCustomMode] = useState<MissionModeId>(
    activeScenario?.missionMode ?? missionMode,
  );
  const [customUtc, setCustomUtc] = useState<number>(
    activeScenario?.utcHours ?? 1.3,
  );
  const [spawnX, setSpawnX] = useState<number>(activeScenario?.spawnPos.x ?? 0);
  const [spawnY, setSpawnY] = useState<number>(
    activeScenario?.spawnPos.y ?? 420,
  );
  const [spawnZ, setSpawnZ] = useState<number>(
    activeScenario?.spawnPos.z ?? 950,
  );
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [jsonStatus, setJsonStatus] = useState<string | null>(null);

  const minTime = replayKeyframes[0]?.tSec ?? 0;
  const maxTime =
    replayKeyframes[replayKeyframes.length - 1]?.tSec ?? 0;
  const [playbackTime, setPlaybackTime] = useState<number>(minTime);
  const [playing, setPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab ?? (replayKeyframes.length >= 2 ? 'replay' : 'scenarios'));
    if (replayKeyframes.length >= 2) {
      setPlaybackTime(replayKeyframes[0].tSec);
      setPlaying(false);
    }
  }, [open, initialTab, replayKeyframes]);

  useEffect(() => {
    if (!open || !playing || maxTime <= minTime) return;
    let raf = 0;
    let prevMs = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - prevMs) / 1000));
      prevMs = now;
      setPlaybackTime((curr) => {
        const next = curr + dt * playbackSpeed;
        if (next >= maxTime) {
          setPlaying(false);
          return maxTime;
        }
        return next;
      });
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [open, playing, playbackSpeed, minTime, maxTime]);

  const sampled = useMemo(
    () => sampleReplayAtTime(replayKeyframes, playbackTime),
    [replayKeyframes, playbackTime],
  );

  const trackPoints = useMemo(() => {
    if (replayKeyframes.length === 0) return { polyline: '', cursor: null };
    const r = Math.max(2500, THEATERS[theaterId].worldRadiusM);
    const toX = (wx: number) => 150 + (wx / r) * 130;
    const toY = (wz: number) => 95 + (wz / r) * 80;
    const polyline = replayKeyframes
      .map((k) => `${toX(k.x).toFixed(1)},${toY(k.z).toFixed(1)}`)
      .join(' ');
    const cursor = sampled ? { cx: toX(sampled.x), cy: toY(sampled.z) } : null;
    return { polyline, cursor };
  }, [replayKeyframes, sampled, theaterId]);

  if (!open) return null;

  const handleApplyCustomForm = (launchNow: boolean) => {
    const scenario: ScenarioDefinition = {
      id: `custom_${Date.now()}`,
      name: customName.trim().length >= 3 ? customName.trim() : 'Custom Sortie',
      description: `${MISSION_MODE_DESCRIPTIONS[customMode].label} custom sortie in ${THEATERS[customTheater].name.split('/')[0]}.`,
      theaterId: customTheater,
      weatherId: customWeather,
      utcHours: customUtc,
      missionMode: customMode,
      spawnPos: { x: spawnX, y: spawnY, z: spawnZ },
      spawnHeadingDeg: 0,
      checkpoints:
        customMode === 'time_trial'
          ? BUILT_IN_SCENARIOS.find((s) => s.missionMode === 'time_trial')?.checkpoints ?? []
          : customMode === 'precision_landing'
            ? BUILT_IN_SCENARIOS.find((s) => s.missionMode === 'precision_landing')?.checkpoints ?? []
            : [],
    };
    onApplyScenario(scenario, launchNow);
  };

  const handleExportCustomJson = () => {
    const scenario: ScenarioDefinition = {
      id: `custom_${Date.now()}`,
      name: customName.trim().length >= 3 ? customName.trim() : 'Custom Sortie',
      description: `${MISSION_MODE_DESCRIPTIONS[customMode].label} scenario`,
      theaterId: customTheater,
      weatherId: customWeather,
      utcHours: customUtc,
      missionMode: customMode,
      spawnPos: { x: spawnX, y: spawnY, z: spawnZ },
      spawnHeadingDeg: 0,
      checkpoints: [],
    };
    setJsonText(JSON.stringify(scenario, null, 2));
    setJsonError(null);
    setJsonStatus('Exported current builder form to JSON below.');
  };

  const handleImportJson = (launchNow: boolean) => {
    const res = parseScenarioJson(jsonText);
    if (!res.ok) {
      setJsonError(res.error);
      setJsonStatus(null);
      return;
    }
    setJsonError(null);
    setJsonStatus(`Validated "${res.scenario.name}" (${res.scenario.missionMode}).`);
    onApplyScenario(res.scenario, launchNow);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
      <div className="w-full max-w-5xl bg-[#0b1118] border border-slate-700 rounded-lg shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <Film className="w-5 h-5 text-sky-400" />
            <div>
              <h2 className="font-display text-xl font-bold text-white">
                Scenario Studio &amp; Flight Replay
              </h2>
              <p className="text-xs text-slate-400">
                Launch curated modes, validate custom scenario JSON, or scrub recorded flight telemetry
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-900 rounded border border-slate-800">
              <button
                type="button"
                data-testid="tab-scenarios"
                onClick={() => setTab('scenarios')}
                className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer ${
                  tab === 'scenarios'
                    ? 'bg-sky-500 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Scenario Builder
              </button>
              <button
                type="button"
                data-testid="tab-replay"
                onClick={() => setTab('replay')}
                className={`px-3 py-1.5 rounded text-xs font-medium cursor-pointer ${
                  tab === 'replay'
                    ? 'bg-amber-500 text-slate-950 font-bold'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Replay Player ({replayKeyframes.length})
              </button>
            </div>
            <button
              type="button"
              aria-label="Close Scenario and Replay Modal"
              onClick={onClose}
              className="p-1.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto flex-1 space-y-6">
          {tab === 'scenarios' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left: Curated Scenarios + Modes */}
              <div className="lg:col-span-6 space-y-4">
                <h3 className="text-sm font-semibold text-white">Curated Mission Scenarios</h3>
                <div className="space-y-2.5">
                  {BUILT_IN_SCENARIOS.map((sc) => {
                    const active = activeScenario?.id === sc.id;
                    return (
                      <div
                        key={sc.id}
                        className={`p-3.5 rounded border transition-colors ${
                          active
                            ? 'bg-sky-500/15 border-sky-400'
                            : 'bg-slate-900/75 border-slate-800'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-mono-tabular uppercase text-amber-400 font-semibold">
                              {MISSION_MODE_DESCRIPTIONS[sc.missionMode].label} ·{' '}
                              {THEATERS[sc.theaterId].name.split('/')[0]}
                            </div>
                            <div className="text-sm font-bold text-white mt-0.5">{sc.name}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onApplyScenario(sc, true)}
                            className="px-3 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-xs inline-flex items-center gap-1 cursor-pointer shrink-0"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            Fly
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-400 mt-1.5 leading-snug">
                          {sc.description}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">Quick Sortie Mode Switch</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(Object.keys(MISSION_MODE_DESCRIPTIONS) as MissionModeId[]).map((mId) => (
                      <button
                        key={mId}
                        type="button"
                        onClick={() => onSelectMode(mId)}
                        className={`px-2.5 py-1 rounded border text-[11px] cursor-pointer ${
                          missionMode === mId
                            ? 'bg-sky-500/20 border-sky-400 text-sky-200 font-semibold'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        {MISSION_MODE_DESCRIPTIONS[mId].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Right: Custom Builder Form & Validated JSON */}
              <div className="lg:col-span-6 space-y-4">
                <div className="bg-slate-900/75 border border-slate-800 rounded p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                      <Sliders className="w-4 h-4 text-sky-400" />
                      Custom Scenario Builder
                    </h3>
                    <button
                      type="button"
                      onClick={handleExportCustomJson}
                      className="text-[11px] text-sky-300 hover:text-sky-200 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      Generate JSON
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="sm:col-span-2">
                      <label htmlFor="sc-name" className="block text-slate-400 mb-1">Scenario Name</label>
                      <input
                        id="sc-name"
                        type="text"
                        value={customName}
                        onChange={(e) => setCustomName(e.target.value)}
                        className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white"
                      />
                    </div>
                    <div>
                      <label htmlFor="sc-theater" className="block text-slate-400 mb-1">Theater</label>
                      <select
                        id="sc-theater"
                        value={customTheater}
                        onChange={(e) => setCustomTheater(e.target.value as TheaterId)}
                        className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white"
                      >
                        {(Object.keys(THEATERS) as TheaterId[]).map((id) => (
                          <option key={id} value={id}>{THEATERS[id].name.split('/')[0]}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sc-mode" className="block text-slate-400 mb-1">Mode</label>
                      <select
                        id="sc-mode"
                        value={customMode}
                        onChange={(e) => setCustomMode(e.target.value as MissionModeId)}
                        className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white"
                      >
                        {(Object.keys(MISSION_MODE_DESCRIPTIONS) as MissionModeId[]).map((id) => (
                          <option key={id} value={id}>{MISSION_MODE_DESCRIPTIONS[id].label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sc-weather" className="block text-slate-400 mb-1">Weather</label>
                      <select
                        id="sc-weather"
                        value={customWeather}
                        onChange={(e) => setCustomWeather(e.target.value as WeatherId)}
                        className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white"
                      >
                        {(Object.keys(WEATHERS) as WeatherId[]).map((id) => (
                          <option key={id} value={id}>{WEATHERS[id].name}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="sc-utc" className="block text-slate-400 mb-1">UTC Solar Time (hr)</label>
                      <input
                        id="sc-utc"
                        type="number"
                        step={0.1}
                        min={0}
                        max={23.9}
                        value={customUtc}
                        onChange={(e) => setCustomUtc(Number(e.target.value))}
                        className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono-tabular"
                      />
                    </div>
                    <div className="sm:col-span-2 grid grid-cols-3 gap-2">
                      <div>
                        <label htmlFor="sc-sx" className="block text-slate-400 mb-1">Spawn X (m)</label>
                        <input
                          id="sc-sx"
                          type="number"
                          value={spawnX}
                          onChange={(e) => setSpawnX(Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label htmlFor="sc-sy" className="block text-slate-400 mb-1">AGL (m)</label>
                        <input
                          id="sc-sy"
                          type="number"
                          value={spawnY}
                          onChange={(e) => setSpawnY(Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label htmlFor="sc-sz" className="block text-slate-400 mb-1">Spawn Z (m)</label>
                        <input
                          id="sc-sz"
                          type="number"
                          value={spawnZ}
                          onChange={(e) => setSpawnZ(Number(e.target.value))}
                          className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-white font-mono-tabular"
                        />
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleApplyCustomForm(true)}
                    className="w-full py-2 rounded bg-sky-500 hover:bg-sky-400 text-slate-950 font-display font-bold text-xs cursor-pointer"
                  >
                    Launch Custom Scenario
                  </button>
                </div>

                {/* Validated JSON Importer */}
                <div className="bg-slate-900/75 border border-slate-800 rounded p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-white">
                    <span className="inline-flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5 text-amber-400" />
                      Scenario JSON Import &amp; Validation
                    </span>
                  </div>
                  <textarea
                    data-testid="scenario-json-input"
                    rows={4}
                    value={jsonText}
                    onChange={(e) => setJsonText(e.target.value)}
                    placeholder='{"name":"Desert Canyon Run","theaterId":"edwards","weatherId":"clear","missionMode":"time_trial"}'
                    className="w-full bg-slate-950 border border-slate-700 rounded p-2 text-[11px] font-mono-tabular text-slate-200"
                  />
                  {jsonError && (
                    <div className="text-[11px] text-rose-300 font-mono-tabular">{jsonError}</div>
                  )}
                  {jsonStatus && (
                    <div className="text-[11px] text-emerald-300 font-mono-tabular flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" />
                      {jsonStatus}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => handleImportJson(true)}
                    className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs text-slate-100 font-medium cursor-pointer"
                  >
                    Validate &amp; Launch JSON Scenario
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'replay' && (
            <div className="space-y-4">
              {replayKeyframes.length < 2 ? (
                <div className="bg-slate-900/70 border border-slate-800 rounded p-8 text-center text-xs text-slate-400">
                  Launch and fly a sortie for at least 1 second to record 4 Hz flight replay keyframes.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                    <div className="lg:col-span-7 bg-[#05080d] border border-slate-800 rounded p-3">
                      <div className="flex items-center justify-between text-[11px] font-mono-tabular text-slate-400 mb-2">
                        <span>2D REPLAY FLIGHT TRACK ({replayKeyframes.length} KEYFRAMES)</span>
                        <span>t = {playbackTime.toFixed(2)}s / {maxTime.toFixed(2)}s</span>
                      </div>
                      <svg viewBox="0 0 300 190" className="w-full h-56 bg-[#04070b] rounded border border-slate-800">
                        <line x1="150" y1="0" x2="150" y2="190" stroke="#1e293b" strokeDasharray="3 3" strokeWidth="0.8" />
                        <line x1="0" y1="95" x2="300" y2="95" stroke="#1e293b" strokeDasharray="3 3" strokeWidth="0.8" />
                        {trackPoints.polyline && (
                          <polyline
                            points={trackPoints.polyline}
                            fill="none"
                            stroke="#38bdf8"
                            strokeWidth="2"
                            strokeLinejoin="round"
                          />
                        )}
                        {trackPoints.cursor && (
                          <circle
                            cx={trackPoints.cursor.cx}
                            cy={trackPoints.cursor.cy}
                            r="5"
                            fill="#f59e0b"
                            stroke="#ffffff"
                            strokeWidth="1.5"
                          />
                        )}
                      </svg>
                    </div>

                    <div className="lg:col-span-5 bg-slate-900/75 border border-slate-800 rounded p-4 flex flex-col justify-between font-mono-tabular text-xs">
                      <div className="space-y-2.5">
                        <div className="text-xs font-display font-bold text-amber-400 uppercase tracking-wider">
                          Interpolated Frame Telemetry
                        </div>
                        {sampled ? (
                          <div className="grid grid-cols-2 gap-2.5">
                            <div className="bg-slate-950/80 border border-slate-800 rounded p-2">
                              <div className="text-[10px] text-slate-400">Position (X,Z)</div>
                              <div className="text-sm font-bold text-white">
                                {Math.round(sampled.x)}, {Math.round(sampled.z)}
                              </div>
                            </div>
                            <div className="bg-slate-950/80 border border-slate-800 rounded p-2">
                              <div className="text-[10px] text-slate-400">Altitude Y</div>
                              <div className="text-sm font-bold text-sky-300">
                                {Math.round(sampled.y)} m
                              </div>
                            </div>
                            <div className="bg-slate-950/80 border border-slate-800 rounded p-2">
                              <div className="text-[10px] text-slate-400">Airspeed</div>
                              <div className="text-sm font-bold text-white">
                                {Math.round(sampled.airspeedMs * 1.94384)} kt
                              </div>
                            </div>
                            <div className="bg-slate-950/80 border border-slate-800 rounded p-2">
                              <div className="text-[10px] text-slate-400">Gear / Sensor</div>
                              <div className="text-sm font-bold text-amber-300">
                                {sampled.gearDeployed ? 'DN' : 'UP'} · {sampled.cameraEoirMode ? 'EO/IR' : 'OPT'}
                              </div>
                            </div>
                            <div className="bg-slate-950/80 border border-slate-800 rounded p-2">
                              <div className="text-[10px] text-slate-400">Hull HP</div>
                              <div className="text-sm font-bold text-emerald-300">{Math.round(sampled.hp)}</div>
                            </div>
                            <div className="bg-slate-950/80 border border-slate-800 rounded p-2">
                              <div className="text-[10px] text-slate-400">Score</div>
                              <div className="text-sm font-bold text-white">{Math.round(sampled.score)}</div>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Playback Scrubber Bar */}
                  <div className="bg-slate-900/80 border border-slate-800 rounded p-3.5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      data-testid="replay-play-pause"
                      onClick={() => {
                        if (playbackTime >= maxTime) setPlaybackTime(minTime);
                        setPlaying((p) => !p);
                      }}
                      className="px-3.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-display font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                      {playing ? 'Pause' : 'Play'}
                    </button>

                    <input
                      data-testid="replay-scrubber"
                      type="range"
                      min={minTime}
                      max={Math.max(minTime + 0.01, maxTime)}
                      step={0.05}
                      value={playbackTime}
                      onChange={(e) => {
                        setPlaying(false);
                        setPlaybackTime(Number(e.target.value));
                      }}
                      className="flex-1 min-w-[180px] accent-amber-400 cursor-pointer"
                    />

                    <div className="flex items-center gap-1">
                      {[0.5, 1, 2].map((spd) => (
                        <button
                          key={spd}
                          type="button"
                          onClick={() => setPlaybackSpeed(spd)}
                          className={`px-2 py-1 rounded text-[11px] font-mono-tabular border cursor-pointer ${
                            playbackSpeed === spd
                              ? 'bg-sky-500 text-slate-950 border-sky-400 font-bold'
                              : 'bg-slate-950 border-slate-700 text-slate-300'
                          }`}
                        >
                          {spd}x
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
