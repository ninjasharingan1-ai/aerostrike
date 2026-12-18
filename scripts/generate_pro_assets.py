#!/usr/bin/env python3
"""
AeroStrike Procedural Texture & Audio Asset Studio (Pure Python stdlib + ffmpeg)
Generates high-resolution PBR surface maps, volumetric VFX sprites, mastered combat
gun/avionics stems, and dedicated jet/hexacopter propulsion loops.
"""

import math
import os
import random
import struct
import subprocess
import wave
import zlib

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
PUBLIC = os.path.join(ROOT, 'public')
TEX_AIRCRAFT = os.path.join(PUBLIC, 'assets', 'textures', 'aircraft_pbr')
TEX_STRUCTURES = os.path.join(PUBLIC, 'assets', 'textures', 'structures')
TEX_VFX = os.path.join(PUBLIC, 'assets', 'textures', 'vfx')
AUDIO_MAIN = os.path.join(PUBLIC, 'assets', 'audio')
AUDIO_FX = os.path.join(PUBLIC, 'assets', 'audio_fx')

for d in (TEX_AIRCRAFT, TEX_STRUCTURES, TEX_VFX, AUDIO_MAIN, AUDIO_FX):
    os.makedirs(d, exist_ok=True)


# ---------------------------------------------------------------------------
# Fast Pure-Python PNG Encoder & Tileable Multi-Octave Value Noise
# ---------------------------------------------------------------------------

def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', crc)


def write_png(path: str, width: int, height: int, pixels: bytearray, has_alpha: bool = False) -> None:
    color_type = 6 if has_alpha else 2
    stride = width * (4 if has_alpha else 3)
    raw = bytearray((stride + 1) * height)
    for y in range(height):
        dst_off = y * (stride + 1)
        src_off = y * stride
        raw[dst_off] = 0
        raw[dst_off + 1 : dst_off + 1 + stride] = pixels[src_off : src_off + stride]

    ihdr = struct.pack('>IIBBBBB', width, height, 8, color_type, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=6)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(_png_chunk(b'IHDR', ihdr))
        f.write(_png_chunk(b'IDAT', idat))
        f.write(_png_chunk(b'IEND', b''))


def build_noise_grid(period: int, seed: int) -> list[float]:
    rng = random.Random(seed)
    return [rng.random() for _ in range(period * period)]


def sample_tile_noise(grid: list[float], period: int, x: float, y: float) -> float:
    fx = (x * period) % period
    fy = (y * period) % period
    ix = int(fx)
    iy = int(fy)
    tx = fx - ix
    ty = fy - iy
    # Quintic smoothstep for artifact-free gradients
    ux = tx * tx * (3.0 - 2.0 * tx)
    uy = ty * ty * (3.0 - 2.0 * ty)
    ix1 = (ix + 1) % period
    iy1 = (iy + 1) % period
    row0 = iy * period
    row1 = iy1 * period
    a = grid[row0 + ix]
    b = grid[row0 + ix1]
    c = grid[row1 + ix]
    d = grid[row1 + ix1]
    ab = a + (b - a) * ux
    cd = c + (d - c) * ux
    return ab + (cd - ab) * uy


def fbm_tile(grids: list[tuple[list[float], int, float]], x: float, y: float) -> float:
    val = 0.0
    for g, p, w in grids:
        val += w * sample_tile_noise(g, p, x, y)
    return val


def generate_aircraft_pbr_maps() -> None:
    w = h = 512
    g16 = build_noise_grid(16, 101)
    g32 = build_noise_grid(32, 202)
    g64 = build_noise_grid(64, 303)
    streak_g = build_noise_grid(32, 404)

    heights = [0.0] * (w * h)
    diff = bytearray(w * h * 3)
    rough = bytearray(w * h * 3)

    # Precompute panel seams (64px chordwise, staggered 128px spanwise) & rivets
    for y in range(h):
        ny = y / h
        stagger = 64 if (y // 128) % 2 == 1 else 0
        dy_seam = min(y % 128, 128 - (y % 128))
        for x in range(w):
            nx = x / w
            sx = (x + stagger) % 128
            dx_seam = min(sx, 128 - sx)

            # Base aerospace composite micro-grain & airflow streaks
            n_macro = sample_tile_noise(g16, 16, nx, ny)
            n_mid = sample_tile_noise(g32, 32, nx, ny)
            n_fine = sample_tile_noise(g64, 64, nx, ny)
            n_streak = sample_tile_noise(streak_g, 32, nx * 2.0, ny * 0.25)

            base_h = 0.56 + (n_macro - 0.5) * 0.06 + (n_fine - 0.5) * 0.04

            # Panel seam V-groove
            seam_dist = min(dx_seam, dy_seam)
            seam_factor = 0.0
            if seam_dist < 2:
                seam_factor = 1.0 - seam_dist * 0.45
                base_h -= 0.36 * seam_factor

            # Flush rivets parallel to panel edges (every 16px along perimeter)
            rivet_boost = 0.0
            if dy_seam == 5 and (sx % 16 == 8) and dx_seam > 4:
                rivet_boost = 0.22
            elif dx_seam == 5 and (y % 16 == 8) and dy_seam > 4:
                rivet_boost = 0.22
            elif (dy_seam in (4, 6)) and (sx % 16 in (7, 8, 9)) and dx_seam > 4:
                rivet_boost = 0.10
            elif (dx_seam in (4, 6)) and (y % 16 in (7, 8, 9)) and dy_seam > 4:
                rivet_boost = 0.10
            base_h += rivet_boost

            # Panel-to-panel tonal tint variation (real military maintenance panels)
            panel_id = ((x + stagger) // 128) * 7 + (y // 128) * 13
            panel_tone = ((panel_id * 37) % 19 - 9) * 0.008

            idx = y * w + x
            heights[idx] = base_h

            # Albedo stays neutral high-value (~210) so Three.js material color tints cleanly
            lum = 0.84 + panel_tone + (n_macro - 0.5) * 0.05 + (n_streak - 0.5) * 0.05
            lum -= seam_factor * 0.26
            lum += rivet_boost * 0.16
            # Subtle soot / aerodynamic edge wear right after panel seam
            if 2 <= dy_seam <= 10:
                lum -= (10 - dy_seam) * 0.007 * n_mid

            r_val = max(0, min(255, int(lum * 246)))
            g_val = max(0, min(255, int(lum * 248)))
            b_val = max(0, min(255, int(lum * 252)))
            p3 = idx * 3
            diff[p3] = r_val
            diff[p3 + 1] = g_val
            diff[p3 + 2] = b_val

            # Roughness: higher inside seams/oil streaks, lower polished metal on rivets/edges
            rgh = 0.56 + (n_mid - 0.5) * 0.14 + seam_factor * 0.34 - rivet_boost * 0.48
            rgh_byte = max(28, min(245, int(rgh * 255)))
            rough[p3] = rgh_byte
            rough[p3 + 1] = rgh_byte
            rough[p3 + 2] = rgh_byte

    # OpenGL Normal Map via toroidal Sobel/central difference
    nor = bytearray(w * h * 3)
    strength = 4.2
    for y in range(h):
        ym = (y - 1) % h
        yp = (y + 1) % h
        row = y * w
        row_m = ym * w
        row_p = yp * w
        for x in range(w):
            xm = (x - 1) % w
            xp = (x + 1) % w
            dx = (heights[row + xp] - heights[row + xm]) * strength
            dy = (heights[row_p + x] - heights[row_m + x]) * strength
            # OpenGL tangent-space (+X right, +Y up -> image Y flips, +Z out)
            nx = -dx
            ny = dy
            nz = 1.0
            inv_len = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            p3 = (row + x) * 3
            nor[p3] = max(0, min(255, int((nx * inv_len * 0.5 + 0.5) * 255)))
            nor[p3 + 1] = max(0, min(255, int((ny * inv_len * 0.5 + 0.5) * 255)))
            nor[p3 + 2] = max(0, min(255, int((nz * inv_len * 0.5 + 0.5) * 255)))

    write_png(os.path.join(TEX_AIRCRAFT, 'panel_diff.png'), w, h, diff, has_alpha=False)
    write_png(os.path.join(TEX_AIRCRAFT, 'panel_nor.png'), w, h, nor, has_alpha=False)
    write_png(os.path.join(TEX_AIRCRAFT, 'panel_rough.png'), w, h, rough, has_alpha=False)


def generate_hangar_concrete_maps() -> None:
    w = h = 512
    g16 = build_noise_grid(16, 511)
    g48 = build_noise_grid(48, 612)
    heights = [0.0] * (w * h)
    diff = bytearray(w * h * 3)

    for y in range(h):
        ny = y / h
        seam_y = min(y % 128, 128 - (y % 128))
        for x in range(w):
            nx = x / w
            seam_x = min(x % 64, 64 - (x % 64))
            # Corrugated architectural ribs + weathered concrete pores
            rib = 0.5 + 0.5 * math.sin(nx * math.pi * 32.0)
            n1 = sample_tile_noise(g16, 16, nx, ny)
            n2 = sample_tile_noise(g48, 48, nx, ny)
            seam = 1.0 if min(seam_x, seam_y) < 2 else 0.0
            h_val = 0.5 + rib * 0.16 + (n1 - 0.5) * 0.12 + (n2 - 0.5) * 0.09 - seam * 0.28
            idx = y * w + x
            heights[idx] = h_val

            base = 0.72 + rib * 0.07 + (n1 - 0.5) * 0.11 + (n2 - 0.5) * 0.08 - seam * 0.22
            p3 = idx * 3
            diff[p3] = max(0, min(255, int(base * 228)))
            diff[p3 + 1] = max(0, min(255, int(base * 221)))
            diff[p3 + 2] = max(0, min(255, int(base * 210)))

    nor = bytearray(w * h * 3)
    strength = 3.8
    for y in range(h):
        row = y * w
        row_m = ((y - 1) % h) * w
        row_p = ((y + 1) % h) * w
        for x in range(w):
            xm = (x - 1) % w
            xp = (x + 1) % w
            dx = (heights[row + xp] - heights[row + xm]) * strength
            dy = (heights[row_p + x] - heights[row_m + x]) * strength
            nx, ny, nz = -dx, dy, 1.0
            inv_len = 1.0 / math.sqrt(nx * nx + ny * ny + nz * nz)
            p3 = (row + x) * 3
            nor[p3] = max(0, min(255, int((nx * inv_len * 0.5 + 0.5) * 255)))
            nor[p3 + 1] = max(0, min(255, int((ny * inv_len * 0.5 + 0.5) * 255)))
            nor[p3 + 2] = max(0, min(255, int((nz * inv_len * 0.5 + 0.5) * 255)))

    write_png(os.path.join(TEX_STRUCTURES, 'concrete_hangar_diff.png'), w, h, diff, has_alpha=False)
    write_png(os.path.join(TEX_STRUCTURES, 'concrete_hangar_nor.png'), w, h, nor, has_alpha=False)


def generate_vfx_sprites() -> None:
    # 1. Volumetric Cumulus Cloud Puff (256x256 RGBA)
    w = h = 256
    grids = [
        (build_noise_grid(6, 701), 6, 0.50),
        (build_noise_grid(12, 702), 12, 0.30),
        (build_noise_grid(24, 703), 24, 0.20),
    ]
    cloud = bytearray(w * h * 4)
    for y in range(h):
        ny = (y / (h - 1)) * 2.0 - 1.0
        for x in range(w):
            nx = (x / (w - 1)) * 2.0 - 1.0
            # Multi-lobe cumulus envelope
            r1 = math.hypot(nx * 0.95, ny * 1.15)
            r2 = math.hypot((nx + 0.34) * 1.25, (ny - 0.08) * 1.35)
            r3 = math.hypot((nx - 0.32) * 1.25, (ny - 0.04) * 1.35)
            r4 = math.hypot(nx * 1.2, (ny + 0.24) * 1.3)
            env = max(0.0, 1.0 - min(r1, r2, r3, r4))
            turb = fbm_tile(grids, x / w, y / h)
            density = max(0.0, min(1.0, (env * 1.28 + (turb - 0.45) * 0.78) * (1.0 - min(1.0, math.hypot(nx, ny)) ** 2.6)))
            alpha = max(0, min(255, int((density ** 1.05) * 245)))
            # Crisp sunlit upper cumulus lobes with soft silver-blue base bounce
            sun_shade = max(0.76, min(1.0, 0.92 - ny * 0.16 + (turb - 0.48) * 0.14))
            p4 = (y * w + x) * 4
            cloud[p4] = max(0, min(255, int(255 * sun_shade)))
            cloud[p4 + 1] = max(0, min(255, int(253 * sun_shade)))
            cloud[p4 + 2] = max(0, min(255, int(250 * min(1.0, sun_shade + 0.03))))
            cloud[p4 + 3] = alpha
    write_png(os.path.join(TEX_VFX, 'cloud_puffy.png'), w, h, cloud, has_alpha=True)

    # 2. Billowy Explosion / Smoke Puff (256x256 RGBA)
    exp_grids = [
        (build_noise_grid(8, 801), 8, 0.48),
        (build_noise_grid(16, 802), 16, 0.32),
        (build_noise_grid(32, 803), 32, 0.20),
    ]
    exp_px = bytearray(w * h * 4)
    for y in range(h):
        ny = (y / (h - 1)) * 2.0 - 1.0
        for x in range(w):
            nx = (x / (w - 1)) * 2.0 - 1.0
            dist = math.hypot(nx, ny)
            radial = max(0.0, 1.0 - dist)
            n = fbm_tile(exp_grids, x / w, y / h)
            # Ridge curl-like billows
            ridge = 1.0 - abs(n * 2.0 - 1.0)
            density = max(0.0, min(1.0, (radial * 1.15) * (0.45 + 0.72 * ridge)))
            alpha = max(0, min(255, int((density ** 1.1) * 255)))
            core = min(1.0, radial * 0.7 + ridge * 0.35)
            p4 = (y * w + x) * 4
            val = max(0, min(255, int((0.55 + 0.45 * core) * 255)))
            exp_px[p4] = val
            exp_px[p4 + 1] = val
            exp_px[p4 + 2] = val
            exp_px[p4 + 3] = alpha
    write_png(os.path.join(TEX_VFX, 'explosion_puff.png'), w, h, exp_px, has_alpha=True)

    # 3. Supersonic Afterburner Shock-Diamond Plume (128x256 RGBA)
    pw, ph = 128, 256
    plume = bytearray(pw * ph * 4)
    for y in range(ph):
        v = y / (ph - 1)  # 0 = nozzle exit, 1 = tail tip
        # Tapering cone profile + standing Mach shock diamonds
        half_w = max(0.08, (1.0 - v * 0.72) * (0.85 + 0.15 * math.sin(v * math.pi * 7.5)))
        axial_fade = max(0.0, 1.0 - v ** 1.35)
        shock = 0.5 + 0.5 * math.cos(v * math.pi * 8.0)
        for x in range(pw):
            u = ((x / (pw - 1)) * 2.0 - 1.0) / half_w
            r_dist = abs(u)
            if r_dist >= 1.0:
                alpha = 0
                r = g = b = 0
            else:
                core = max(0.0, 1.0 - r_dist) ** 1.5
                diamond = (core ** 2.2) * (0.55 + 0.45 * shock) * (1.0 - v * 0.65)
                intensity = max(0.0, min(1.0, core * axial_fade))
                # White-cyan hot core -> golden amber outer sheath -> violet tail
                r = max(0, min(255, int(255 * min(1.0, 0.72 + diamond * 0.4 + (1.0 - core) * 0.28))))
                g = max(0, min(255, int(255 * min(1.0, diamond * 0.92 + (1.0 - v) * 0.42))))
                b = max(0, min(255, int(255 * min(1.0, diamond * 1.05 + (1.0 - v) * 0.22))))
                alpha = max(0, min(255, int(intensity * 245)))
            p4 = (y * pw + x) * 4
            plume[p4] = r
            plume[p4 + 1] = g
            plume[p4 + 2] = b
            plume[p4 + 3] = alpha
    write_png(os.path.join(TEX_VFX, 'afterburner_plume.png'), pw, ph, plume, has_alpha=True)


# ---------------------------------------------------------------------------
# Python + ffmpeg Multi-Layered Combat & Propulsion Audio Synthesis
# ---------------------------------------------------------------------------

SR = 44100


def write_wav_raw(path: str, samples: list[float]) -> None:
    peak = max((abs(s) for s in samples), default=1.0)
    scale = 32760.0 / max(1.0, peak) if peak > 0.98 else 32760.0
    pcm = bytearray(len(samples) * 2)
    for i, s in enumerate(samples):
        v = max(-32767, min(32767, int(s * scale)))
        struct.pack_into('<h', pcm, i * 2, v)
    with wave.open(path, 'wb') as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(SR)
        wf.writeframes(bytes(pcm))


def master_with_ffmpeg(raw_path: str, out_path: str, af_chain: str) -> None:
    cmd = [
        'ffmpeg', '-y', '-loglevel', 'error',
        '-i', raw_path,
        '-af', af_chain,
        '-ar', str(SR), '-ac', '1', '-c:a', 'pcm_s16le',
        out_path,
    ]
    subprocess.run(cmd, check=True)
    if os.path.exists(raw_path) and raw_path != out_path:
        os.remove(raw_path)


def make_crossfade_loop(samples: list[float], fade_sec: float = 0.35) -> list[float]:
    n_fade = min(len(samples) // 4, int(fade_sec * SR))
    if n_fade <= 16:
        return samples
    out_len = len(samples) - n_fade
    out = [0.0] * out_len
    for i in range(out_len):
        if i < n_fade:
            # Equal-power crossfade between tail and head
            t = i / n_fade
            g_in = math.sin(t * math.pi * 0.5)
            g_out = math.cos(t * math.pi * 0.5)
            out[i] = samples[i] * g_in + samples[out_len + i] * g_out
        else:
            out[i] = samples[i]
    return out


def generate_pro_audio() -> None:
    rng = random.Random(1337)

    # One-pole filter helper
    def lpf(sig: list[float], cutoff: float) -> list[float]:
        rc = 1.0 / (2.0 * math.pi * cutoff)
        dt = 1.0 / SR
        a = dt / (rc + dt)
        y = 0.0
        out = [0.0] * len(sig)
        for i, x in enumerate(sig):
            y = y + a * (x - y)
            out[i] = y
        return out

    def hpf(sig: list[float], cutoff: float) -> list[float]:
        rc = 1.0 / (2.0 * math.pi * cutoff)
        dt = 1.0 / SR
        a = rc / (rc + dt)
        out = [0.0] * len(sig)
        prev_x = 0.0
        prev_y = 0.0
        for i, x in enumerate(sig):
            y = a * (prev_y + x - prev_x)
            prev_x = x
            prev_y = y
            out[i] = y
        return out

    # 1. cannon_transient.wav — Supersonic ballistic snap + crisp firing pin crack
    n = int(0.18 * SR)
    raw = [0.0] * n
    for i in range(n):
        t = i / SR
        env_snap = math.exp(-t * 140.0)
        env_crack = math.exp(-t * 48.0)
        sweep = math.sin(2.0 * math.pi * (2800.0 * math.exp(-t * 85.0) + 180.0) * t)
        white = rng.uniform(-1.0, 1.0)
        raw[i] = math.tanh((sweep * 0.85 * env_snap + white * 0.9 * env_crack) * 2.1)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_ctrans.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_MAIN, 'cannon_transient.wav'),
        'highpass=f=420,acompressor=threshold=-14dB:ratio=6:attack=1:release=40,alimiter=limit=0.95',
    )

    # 2. cannon_body.wav — Punchy low-mid chest thump + chamber expansion
    n = int(0.24 * SR)
    raw = [0.0] * n
    noise_lp = lpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 580.0)
    for i in range(n):
        t = i / SR
        env = math.exp(-t * 22.0)
        f_inst = 195.0 * math.exp(-t * 36.0) + 52.0
        punch = math.sin(2.0 * math.pi * f_inst * t)
        raw[i] = math.tanh((punch * 0.95 + noise_lp[i] * 1.45) * env * 1.8)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_cbody.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_MAIN, 'cannon_body.wav'),
        'lowpass=f=2400,acompressor=threshold=-12dB:ratio=5:attack=2:release=70,alimiter=limit=0.95',
    )

    # 3. cannon_tail.wav — Desert canyon slap-back reflection tail
    n = int(0.95 * SR)
    raw = [rng.uniform(-1.0, 1.0) * math.exp(-(i / SR) * 5.2) for i in range(n)]
    raw = lpf(hpf(raw, 140.0), 1850.0)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_ctail.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_MAIN, 'cannon_tail.wav'),
        'aecho=0.8:0.78:45|95|160:0.42|0.28|0.18,lowpass=f=1700,alimiter=limit=0.9',
    )

    # 4. gun_rotary.wav — M61 Vulcan / M134 Minigun heavy rotary bark + mechanical drive
    n = int(0.24 * SR)
    raw = [0.0] * n
    nz = hpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 300.0)
    for i in range(n):
        t = i / SR
        atk = min(1.0, t / 0.002)
        env = math.exp(-t * 28.0) * atk
        sub = math.sin(2.0 * math.pi * (240.0 * math.exp(-t * 48.0) + 88.0) * t)
        buzz = math.sin(2.0 * math.pi * 620.0 * t) * math.exp(-t * 65.0)
        raw[i] = math.tanh((sub * 0.8 + buzz * 0.35 + nz[i] * 1.1) * env * 2.2)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_rotary.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_MAIN, 'gun_rotary.wav'),
        'aecho=0.8:0.6:18|38:0.22|0.12,acompressor=threshold=-10dB:ratio=6:attack=1:release=50,alimiter=limit=0.95',
    )

    # 5. gun_enclosed.wav — Shrouded/suppressed LMG tight bolt & muzzle report
    n = int(0.22 * SR)
    raw = [0.0] * n
    nz = lpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 1400.0)
    for i in range(n):
        t = i / SR
        env = math.exp(-t * 32.0)
        bolt = math.sin(2.0 * math.pi * 410.0 * t) * math.exp(-t * 110.0)
        thump = math.sin(2.0 * math.pi * (175.0 * math.exp(-t * 45.0) + 64.0) * t)
        raw[i] = math.tanh((thump * 0.85 + bolt * 0.4 + nz[i] * 0.9) * env * 1.7)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_encl.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_MAIN, 'gun_enclosed.wav'),
        'lowpass=f=2100,acompressor=threshold=-12dB:ratio=5:attack=1:release=45,alimiter=limit=0.94',
    )

    # 6. glide_release.wav — Pneumatic pylon shackle clunk + aerodynamic drop whistle
    n = int(0.42 * SR)
    raw = [0.0] * n
    air = lpf(hpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 250.0), 2200.0)
    for i in range(n):
        t = i / SR
        clunk = math.sin(2.0 * math.pi * (190.0 * math.exp(-t * 35.0) + 75.0) * t) * math.exp(-t * 48.0)
        latch = math.sin(2.0 * math.pi * 920.0 * t) * math.exp(-t * 140.0)
        whoosh = air[i] * math.sin(min(1.0, t / 0.35) * math.pi) * 0.55
        raw[i] = math.tanh((clunk * 1.1 + latch * 0.45 + whoosh) * 1.4)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_glide.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_MAIN, 'glide_release.wav'), 'alimiter=limit=0.92')

    # 7. flare_pop.wav — Pyrotechnic mortar pop + hot magnesium sizzle
    n = int(0.55 * SR)
    raw = [0.0] * n
    fizz = hpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 1800.0)
    for i in range(n):
        t = i / SR
        pop = math.sin(2.0 * math.pi * (380.0 * math.exp(-t * 70.0) + 95.0) * t) * math.exp(-t * 52.0)
        sizzle = fizz[i] * math.exp(-max(0.0, t - 0.015) * 6.8) * 0.75
        raw[i] = math.tanh((pop * 1.2 + sizzle) * 1.5)
    tmp = os.path.join(AUDIO_MAIN, '_tmp_flare.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_MAIN, 'flare_pop.wav'), 'aecho=0.8:0.5:35:0.18,alimiter=limit=0.92')

    # 8. hit_confirm.wav — Crisp tactical metallic impact tick (zero cheesy arcade beep)
    n = int(0.16 * SR)
    raw = [0.0] * n
    nz = hpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 2200.0)
    for i in range(n):
        t = i / SR
        tick1 = math.sin(2.0 * math.pi * 1680.0 * t) * math.exp(-t * 95.0)
        tick2 = math.sin(2.0 * math.pi * 2520.0 * t) * math.exp(-t * 115.0)
        snap = nz[i] * math.exp(-t * 140.0) * 0.55
        raw[i] = (tick1 * 0.55 + tick2 * 0.4 + snap) * 0.9
    tmp = os.path.join(AUDIO_MAIN, '_tmp_hit.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_MAIN, 'hit_confirm.wav'), 'alimiter=limit=0.92')

    # 9. rwr_chirp.wav — Authentic fighter radar-warning pulse chime
    n = int(0.20 * SR)
    raw = [0.0] * n
    for i in range(n):
        t = i / SR
        pulse1 = 1.0 if t < 0.065 else 0.0
        pulse2 = 1.0 if 0.085 <= t < 0.165 else 0.0
        f = 1320.0 if pulse1 else 1760.0
        sig = math.sin(2.0 * math.pi * f * t) + 0.25 * math.sin(2.0 * math.pi * f * 2.0 * t)
        env = min(1.0, (t % 0.085) / 0.005) * (pulse1 + pulse2)
        raw[i] = sig * env * 0.42
    tmp = os.path.join(AUDIO_MAIN, '_tmp_rwr.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_MAIN, 'rwr_chirp.wav'), 'alimiter=limit=0.9')

    # 10. cyber_alert.wav — Tactical dual-tone EW intrusion warning
    n = int(0.32 * SR)
    raw = [0.0] * n
    for i in range(n):
        t = i / SR
        step = 0 if t < 0.15 else 1
        f = 740.0 if step == 0 else 560.0
        fm = math.sin(2.0 * math.pi * 42.0 * t) * 28.0
        sig = math.sin(2.0 * math.pi * (f + fm) * t)
        env = min(1.0, (t % 0.15) / 0.008) * math.exp(-((t % 0.15)) * 7.5)
        raw[i] = sig * env * 0.55
    tmp = os.path.join(AUDIO_MAIN, '_tmp_cyber.wav')
    write_wav_raw(tmp, raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_MAIN, 'cyber_alert.wav'), 'alimiter=limit=0.9')

    # -----------------------------------------------------------------------
    # Extra Dedicated Stems (public/assets/audio_fx/)
    # -----------------------------------------------------------------------

    # 11. jet_afterburner_loop.wav — 3.4s seamless turbofan + afterburner roar loop
    raw_len = int(3.75 * SR)
    white = [rng.uniform(-1.0, 1.0) for _ in range(raw_len)]
    roar_low = lpf(white, 420.0)
    hiss_mid = hpf(lpf(white, 3600.0), 650.0)
    jet_raw = [0.0] * raw_len
    for i in range(raw_len):
        t = i / SR
        # Turbine N1/N2 shaft whine + broadband jet efflux rumble
        turbine = (
            0.14 * math.sin(2.0 * math.pi * 465.0 * t)
            + 0.10 * math.sin(2.0 * math.pi * 930.0 * t)
            + 0.06 * math.sin(2.0 * math.pi * 1860.0 * t)
        )
        crackle = 1.0 + 0.18 * math.sin(2.0 * math.pi * 11.5 * t) * math.cos(2.0 * math.pi * 3.7 * t)
        jet_raw[i] = math.tanh((roar_low[i] * 2.1 * crackle + hiss_mid[i] * 0.65 + turbine) * 0.85)
    jet_loop = make_crossfade_loop(jet_raw, 0.35)
    tmp = os.path.join(AUDIO_FX, '_tmp_jet.wav')
    write_wav_raw(tmp, jet_loop)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_FX, 'jet_afterburner_loop.wav'),
        'acompressor=threshold=-14dB:ratio=4:attack=5:release=90,lowpass=f=4800,alimiter=limit=0.92',
    )

    # 12. hex_rotor_loop.wav — 3.0s seamless heavy 6-rotor chop + ESC whine loop
    raw_len = int(3.35 * SR)
    white = [rng.uniform(-1.0, 1.0) for _ in range(raw_len)]
    wash = lpf(white, 920.0)
    hex_raw = [0.0] * raw_len
    for i in range(raw_len):
        t = i / SR
        # 6-blade chop ~28 Hz blade-passing frequency + harmonic buzz + 145 Hz ESC whine
        blade_mod = 0.52 + 0.48 * math.sin(2.0 * math.pi * 28.0 * t)
        blade_sub = 0.28 * math.sin(2.0 * math.pi * 28.0 * t) + 0.18 * math.sin(2.0 * math.pi * 56.0 * t)
        esc = 0.12 * math.sin(2.0 * math.pi * 196.0 * t) + 0.08 * math.sin(2.0 * math.pi * 392.0 * t)
        hex_raw[i] = math.tanh((wash[i] * 1.45 * blade_mod + blade_sub + esc) * 0.9)
    hex_loop = make_crossfade_loop(hex_raw, 0.35)
    tmp = os.path.join(AUDIO_FX, '_tmp_hex.wav')
    write_wav_raw(tmp, hex_loop)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_FX, 'hex_rotor_loop.wav'),
        'lowpass=f=2600,acompressor=threshold=-14dB:ratio=4:attack=4:release=80,alimiter=limit=0.92',
    )

    # 13. sonic_boom.wav — Double-impulse N-wave transonic crack + sky canyon rumble
    n = int(1.35 * SR)
    nz = lpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 1100.0)
    boom_raw = [0.0] * n
    for i in range(n):
        t = i / SR
        # Leading bow shock + trailing tail shock 55ms later
        p1 = math.exp(-t * 44.0) * math.sin(2.0 * math.pi * 78.0 * t)
        t2 = max(0.0, t - 0.055)
        p2 = (math.exp(-t2 * 38.0) * math.sin(2.0 * math.pi * 64.0 * t2)) if t >= 0.055 else 0.0
        rumble = nz[i] * math.exp(-t * 3.1) * 1.25
        boom_raw[i] = math.tanh((p1 * 1.4 + p2 * 1.2 + rumble) * 1.4)
    tmp = os.path.join(AUDIO_FX, '_tmp_boom.wav')
    write_wav_raw(tmp, boom_raw)
    master_with_ffmpeg(
        tmp,
        os.path.join(AUDIO_FX, 'sonic_boom.wav'),
        'aecho=0.8:0.75:80|190|340:0.42|0.28|0.16,acompressor=threshold=-10dB:ratio=5:attack=2:release=120,alimiter=limit=0.95',
    )

    # 14. gear_hydraulic.wav — Actuator servo whine + hydraulic hiss + heavy strut lock
    n = int(0.88 * SR)
    hiss = hpf(lpf([rng.uniform(-1.0, 1.0) for _ in range(n)], 4200.0), 1100.0)
    gear_raw = [0.0] * n
    for i in range(n):
        t = i / SR
        servo_env = math.sin(min(1.0, t / 0.65) * math.pi)
        servo = (
            0.28 * math.sin(2.0 * math.pi * (280.0 + t * 140.0) * t)
            + 0.14 * math.sin(2.0 * math.pi * (560.0 + t * 280.0) * t)
        ) * servo_env
        clunk_t = max(0.0, t - 0.56)
        clunk = (
            math.sin(2.0 * math.pi * (140.0 * math.exp(-clunk_t * 35.0) + 48.0) * clunk_t)
            * math.exp(-clunk_t * 28.0)
            * 0.9
        ) if t >= 0.56 else 0.0
        gear_raw[i] = math.tanh((servo + hiss[i] * 0.45 * servo_env + clunk) * 1.25)
    tmp = os.path.join(AUDIO_FX, '_tmp_gear.wav')
    write_wav_raw(tmp, gear_raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_FX, 'gear_hydraulic.wav'), 'alimiter=limit=0.92')

    # 15. recon_ping.wav — Crisp EO/IR laser designator rangefinder lock chime
    n = int(0.35 * SR)
    recon_raw = [0.0] * n
    for i in range(n):
        t = i / SR
        t1 = math.exp(-t * 28.0) * math.sin(2.0 * math.pi * 1560.0 * t)
        t2 = (math.exp(-(t - 0.09) * 22.0) * math.sin(2.0 * math.pi * 2080.0 * (t - 0.09))) if t >= 0.09 else 0.0
        recon_raw[i] = (t1 * 0.55 + t2 * 0.65)
    tmp = os.path.join(AUDIO_FX, '_tmp_recon.wav')
    write_wav_raw(tmp, recon_raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_FX, 'recon_ping.wav'), 'aecho=0.8:0.5:45:0.2,alimiter=limit=0.9')

    # 16. cyber_fx.wav — Crisp digital EW packet burst & telemetry confirm
    n = int(0.38 * SR)
    cyber_raw = [0.0] * n
    freqs = [980.0, 1420.0, 1860.0, 2240.0]
    for i in range(n):
        t = i / SR
        slot = min(3, int(t / 0.065))
        if t < 0.30:
            lt = t - slot * 0.065
            env = math.exp(-lt * 22.0)
            f = freqs[slot]
            cyber_raw[i] = (math.sin(2.0 * math.pi * f * t) + 0.3 * math.sin(2.0 * math.pi * f * 1.5 * t)) * env * 0.48
    tmp = os.path.join(AUDIO_FX, '_tmp_cyberfx.wav')
    write_wav_raw(tmp, cyber_raw)
    master_with_ffmpeg(tmp, os.path.join(AUDIO_FX, 'cyber_fx.wav'), 'aecho=0.8:0.5:35:0.18,alimiter=limit=0.9')


if __name__ == '__main__':
    print('Generating PBR aircraft & structure textures...')
    generate_aircraft_pbr_maps()
    generate_hangar_concrete_maps()
    print('Generating volumetric VFX sprites...')
    generate_vfx_sprites()
    print('Synthesizing & mastering combat + propulsion audio stems...')
    generate_pro_audio()
    print('All pro assets generated cleanly.')
