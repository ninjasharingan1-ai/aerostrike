import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { THEATERS } from './src/sim/geoTheaters.ts';
import {
  clampFinite,
  createSocketRateLimiter,
  isValidAirframeId,
  isValidTheaterId,
  sanitizeCallsign,
  sanitizeCyberAttack,
  sanitizeDamageAmount,
  sanitizeEnvSync,
  sanitizeOrdnanceFire,
  sanitizePilotState,
} from './src/sim/netValidation.ts';
import type { AirframeId, TheaterId, WeatherId } from './src/sim/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface ServerPilot {
  id: string;
  callsign: string;
  theaterId: TheaterId;
  airframeId: AirframeId;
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
  maxHp: number;
  kills: number;
  team: 'alpha' | 'bravo';
  lastSeen: number;
}

interface ArenaRoomState {
  theaterId: TheaterId;
  weatherId: WeatherId;
  utcHours: number;
  targetHp: Record<string, number>;
}

const rooms = new Map<TheaterId, ArenaRoomState>();

function getOrCreateRoom(theaterId: TheaterId): ArenaRoomState {
  const existing = rooms.get(theaterId);
  if (existing) return existing;
  const spec = THEATERS[theaterId] ?? THEATERS.edwards;
  const targetHp: Record<string, number> = {};
  for (const lm of spec.landmarks) {
    targetHp[lm.id] = lm.maxHp;
  }
  const room: ArenaRoomState = {
    theaterId: spec.id,
    weatherId: spec.defaultWeather,
    utcHours: 19.0,
    targetHp,
  };
  rooms.set(spec.id, room);
  return room;
}

for (const id of Object.keys(THEATERS) as TheaterId[]) {
  getOrCreateRoom(id);
}

const pilots = new Map<string, ServerPilot>();
const clientSockets = new Map<WebSocket, string>();
const socketRateLimiter = createSocketRateLimiter(90);

function broadcastToRoom(theaterId: TheaterId, payload: unknown, excludeWs?: WebSocket) {
  const msg = JSON.stringify(payload);
  for (const [ws, pilotId] of clientSockets.entries()) {
    if (ws === excludeWs || ws.readyState !== WebSocket.OPEN) continue;
    const pilot = pilots.get(pilotId);
    if (pilot && pilot.theaterId === theaterId) {
      ws.send(msg);
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', pilotsOnline: pilots.size });
  });

  app.get('/api/arenas', (_req, res) => {
    const summary = (Object.keys(THEATERS) as TheaterId[]).map((theaterId) => {
      const room = getOrCreateRoom(theaterId);
      const roomPilots = Array.from(pilots.values()).filter((p) => p.theaterId === theaterId);
      return {
        theaterId,
        name: THEATERS[theaterId].name,
        region: THEATERS[theaterId].region,
        weatherId: room.weatherId,
        pilotCount: roomPilots.length,
        pilots: roomPilots.map((p) => ({
          id: p.id,
          callsign: p.callsign,
          airframeId: p.airframeId,
          kills: p.kills,
          team: p.team,
        })),
      };
    });
    res.json({ arenas: summary });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });

  wss.on('connection', (ws) => {
    const assignedId = `pilot-${Math.random().toString(36).slice(2, 9)}`;
    clientSockets.set(ws, assignedId);

    ws.on('message', (raw) => {
      if (!socketRateLimiter.allow(assignedId)) {
        return;
      }
      let data: Record<string, unknown>;
      try {
        const parsed = JSON.parse(String(raw));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
        data = parsed as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof data.type === 'string' ? data.type : '';

      if (type === 'arena:join') {
        const theaterId: TheaterId = isValidTheaterId(data.theaterId) ? data.theaterId : 'edwards';
        const airframeId: AirframeId = isValidAirframeId(data.airframeId) ? data.airframeId : 'mq9x';
        const room = getOrCreateRoom(theaterId);
        const radius = THEATERS[theaterId].worldRadiusM;
        const maxHp = clampFinite(data.maxHp, 30, 1200, 120);
        const existing = pilots.get(assignedId);
        if (existing && existing.theaterId !== theaterId) {
          broadcastToRoom(existing.theaterId, { type: 'pilot:left', id: assignedId }, ws);
        }

        const roomPilots = Array.from(pilots.values()).filter(
          (p) => p.theaterId === theaterId && p.id !== assignedId,
        );
        const team: 'alpha' | 'bravo' = roomPilots.length % 2 === 0 ? 'alpha' : 'bravo';

        const pilot: ServerPilot = {
          id: assignedId,
          callsign: sanitizeCallsign(data.callsign, 'VANGUARD-1'),
          theaterId,
          airframeId,
          x: clampFinite(data.x, -radius, radius, 0),
          y: clampFinite(data.y, -50, 30000, 420),
          z: clampFinite(data.z, -radius, radius, 500),
          vx: 0,
          vy: 0,
          vz: -80,
          pitch: 0,
          yaw: 0,
          roll: 0,
          hp: maxHp,
          maxHp,
          kills: existing?.kills ?? 0,
          team,
          lastSeen: Date.now(),
        };
        pilots.set(assignedId, pilot);

        ws.send(
          JSON.stringify({
            type: 'arena:init',
            selfId: assignedId,
            theaterId,
            weatherId: room.weatherId,
            utcHours: room.utcHours,
            targetHp: room.targetHp,
            pilots: roomPilots,
          }),
        );

        broadcastToRoom(theaterId, { type: 'pilot:joined', pilot }, ws);
        return;
      }

      const self = pilots.get(assignedId);
      if (!self) return;
      self.lastSeen = Date.now();

      if (type === 'pilot:state') {
        const sanitized = sanitizePilotState(data, self.theaterId, self);
        self.x = sanitized.x;
        self.y = sanitized.y;
        self.z = sanitized.z;
        self.vx = sanitized.vx;
        self.vy = sanitized.vy;
        self.vz = sanitized.vz;
        self.pitch = sanitized.pitch;
        self.yaw = sanitized.yaw;
        self.roll = sanitized.roll;
        self.hp = sanitized.hp;
        self.airframeId = sanitized.airframeId;

        broadcastToRoom(
          self.theaterId,
          {
            type: 'pilot:state',
            id: self.id,
            x: self.x,
            y: self.y,
            z: self.z,
            vx: self.vx,
            vy: self.vy,
            vz: self.vz,
            pitch: self.pitch,
            yaw: self.yaw,
            roll: self.roll,
            hp: self.hp,
            airframeId: self.airframeId,
          },
          ws,
        );
      } else if (type === 'ordnance:fire') {
        const sanitizedOrd = sanitizeOrdnanceFire(data, self.theaterId, self);
        if (!sanitizedOrd) return;
        broadcastToRoom(
          self.theaterId,
          {
            type: 'ordnance:fire',
            ownerId: self.id,
            callsign: self.callsign,
            ...sanitizedOrd,
          },
          ws,
        );
      } else if (type === 'target:damage') {
        const room = getOrCreateRoom(self.theaterId);
        const targetId = typeof data.targetId === 'string' ? data.targetId.slice(0, 64) : '';
        const dmg = sanitizeDamageAmount(data.damage, 250);
        if (targetId && dmg > 0 && targetId in room.targetHp && room.targetHp[targetId] > 0) {
          room.targetHp[targetId] = Math.max(0, room.targetHp[targetId] - dmg);
          if (room.targetHp[targetId] === 0) {
            self.kills += 1;
          }
          broadcastToRoom(self.theaterId, {
            type: 'target:hp',
            targetId,
            hp: room.targetHp[targetId],
            attackerCallsign: self.callsign,
          });
        }
      } else if (type === 'arena:reset_targets') {
        const room = getOrCreateRoom(self.theaterId);
        for (const lm of THEATERS[self.theaterId].landmarks) {
          room.targetHp[lm.id] = lm.maxHp;
        }
        broadcastToRoom(self.theaterId, {
          type: 'target:reset',
          targetHp: room.targetHp,
        });
      } else if (type === 'env:sync') {
        const sanitizedEnv = sanitizeEnvSync(data);
        if (!sanitizedEnv) return;
        const room = getOrCreateRoom(self.theaterId);
        if (sanitizedEnv.weatherId !== undefined) {
          room.weatherId = sanitizedEnv.weatherId;
        }
        if (sanitizedEnv.utcHours !== undefined) {
          room.utcHours = sanitizedEnv.utcHours;
        }
        broadcastToRoom(
          self.theaterId,
          {
            type: 'env:sync',
            weatherId: room.weatherId,
            utcHours: room.utcHours,
            byCallsign: self.callsign,
          },
          ws,
        );
      } else if (type === 'cyber:attack') {
        const sanitizedCyber = sanitizeCyberAttack(data, 150);
        if (!sanitizedCyber) return;
        const room = getOrCreateRoom(self.theaterId);
        if (
          sanitizedCyber.targetId in room.targetHp &&
          sanitizedCyber.damageDealt > 0 &&
          room.targetHp[sanitizedCyber.targetId] > 0
        ) {
          room.targetHp[sanitizedCyber.targetId] = Math.max(
            0,
            room.targetHp[sanitizedCyber.targetId] - sanitizedCyber.damageDealt,
          );
          if (room.targetHp[sanitizedCyber.targetId] === 0) {
            self.kills += 1;
          }
          broadcastToRoom(self.theaterId, {
            type: 'target:hp',
            targetId: sanitizedCyber.targetId,
            hp: room.targetHp[sanitizedCyber.targetId],
            attackerCallsign: self.callsign,
          });
        }
        broadcastToRoom(
          self.theaterId,
          {
            type: 'cyber:attack',
            attackerId: self.id,
            attackerCallsign: self.callsign,
            targetId: sanitizedCyber.targetId,
            payloadId: sanitizedCyber.payloadId,
          },
          ws,
        );
      }
    });

    ws.on('close', () => {
      const pilotId = clientSockets.get(ws);
      clientSockets.delete(ws);
      socketRateLimiter.clear(assignedId);
      if (pilotId) {
        const pilot = pilots.get(pilotId);
        pilots.delete(pilotId);
        if (pilot) {
          broadcastToRoom(pilot.theaterId, { type: 'pilot:left', id: pilotId });
        }
      }
    });
  });

  // Periodic stale-pilot cleanup
  setInterval(() => {
    const cutoff = Date.now() - 20000;
    for (const [id, pilot] of pilots.entries()) {
      if (pilot.lastSeen < cutoff) {
        pilots.delete(id);
        broadcastToRoom(pilot.theaterId, { type: 'pilot:left', id });
      }
    }
  }, 5000);

  let viteMiddleware: express.RequestHandler | null = null;
  let viteReadyPromise: Promise<void> | null = null;

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite').then((m) => m);
    viteReadyPromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    }).then((vite) => {
      viteMiddleware = vite.middlewares;
    });

    app.use(async (req, res, next) => {
      if (!viteMiddleware && viteReadyPromise) {
        await viteReadyPromise;
      }
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      return next();
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT ?? 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`AEROSTRIKE Tactical Server listening on port ${port}`);
  });

  if (viteReadyPromise) {
    await viteReadyPromise;
  }
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
