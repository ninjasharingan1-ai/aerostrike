import * as THREE from 'three';
import { STAGE_A_PATHS } from '../assets/assetManifest';
import { groundHeightAt, THEATERS } from '../sim/geoTheaters';
import { TheaterId } from '../sim/types';
import { sharedAssetPipeline } from './assetPipeline';

function createTerrainAlbedoDetailTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ece6dc';
    ctx.fillRect(0, 0, 512, 512);

    for (let i = 0; i < 1600; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const w = 4 + Math.random() * 24;
      const h = 2 + Math.random() * 8;
      const shade = 212 + Math.floor(Math.random() * 40);
      ctx.fillStyle = `rgb(${shade},${shade - 4},${shade - 10})`;
      ctx.fillRect(x, y, w, h);
    }

    for (let c = 0; c < 14; c++) {
      const cx = Math.random() * 512;
      const cy = Math.random() * 512;
      const r = 6 + Math.random() * 14;
      const grad = ctx.createRadialGradient(cx, cy, r * 0.15, cx, cy, r);
      grad.addColorStop(0, 'rgba(65, 55, 44, 0.24)');
      grad.addColorStop(0.65, 'rgba(95, 82, 66, 0.10)');
      grad.addColorStop(1, 'rgba(95, 82, 66, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(110, 96, 78, 0.14)';
    ctx.lineWidth = 1;
    for (let y = 0; y < 512; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 512; x += 16) {
        ctx.lineTo(x, y + Math.sin(x * 0.04 + y * 0.02) * 3);
      }
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(42, 42);
  return tex;
}

function createTerrainBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(256, 256);
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const idx = (y * 256 + x) * 4;
        const ridge = Math.sin(x * 0.09) * Math.cos(y * 0.07) * 24;
        const v = Math.max(0, Math.min(255, Math.floor(126 + ridge + (Math.random() - 0.5) * 38)));
        img.data[idx] = v;
        img.data[idx + 1] = v;
        img.data[idx + 2] = v;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(52, 52);
  return tex;
}

function createCloudTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 256, 256);
    const puffs = [
      [128, 128, 102, 0.42],
      [82, 136, 74, 0.36],
      [174, 130, 76, 0.34],
      [118, 88, 66, 0.3],
      [148, 162, 64, 0.28],
    ];
    for (const [cx, cy, r, alpha] of puffs) {
      const grad = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
      grad.addColorStop(0, `rgba(255, 252, 245, ${alpha})`);
      grad.addColorStop(0.52, `rgba(236, 242, 249, ${alpha * 0.52})`);
      grad.addColorStop(1, 'rgba(236, 242, 249, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface TheaterTerrainBuild {
  terrainMesh: THREE.Mesh;
  waterMesh: THREE.Mesh | null;
  cloudGroup: THREE.Group;
  propGroup: THREE.Group;
  disposeToken: { disposed: boolean };
}

function findFirstMesh(root: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  root.traverse((obj) => {
    if (!found && (obj as THREE.Mesh).isMesh) {
      found = obj as THREE.Mesh;
    }
  });
  return found;
}

/**
 * Generates hypsometrically + slope-shaded 3D DEM terrain matching groundHeightAt(theaterId, x, z) 1-to-1.
 * Stage A upgrades Sector 04 ('edwards') with Poly Haven CC0 1K PBR sand/rock/asphalt maps,
 * slope-splatted cliff rock shader injection, instanced Barrel_01 drums, and bounded boulder_01 outcrops.
 */
export function buildTheaterTerrain(
  theaterId: TheaterId,
  maxAnisotropy: number,
  isSoftwareGl = false,
): TheaterTerrainBuild {
  const theater = THEATERS[theaterId];
  const size = theater.worldRadiusM * 2;
  const segments = theaterId === 'edwards' ? 144 : 144;
  const disposeToken = { disposed: false };

  const geo = new THREE.PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, groundHeightAt(theaterId, x, z));
  }
  geo.computeVertexNormals();

  const normals = geo.attributes.normal as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const cliffColor = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const ny = Math.max(0, Math.min(1, normals.getY(i)));
    const slopeFactor = Math.max(0, 1 - ny);

    if (theaterId === 'edwards') {
      if (y < 6) {
        c.setHex(0xd4be9b); // Sunlit alkali lakebed
      } else if (y < 75) {
        c.setHex(0xc29e72); // Desert alluvial basin sand
      } else if (y < 190) {
        c.setHex(0x9a714d); // Sandstone mid-ridges
      } else {
        c.setHex(0x745845); // High basalt crests
      }
      cliffColor.setHex(0x5d4434);
    } else if (theaterId === 'alps') {
      if (y < 45) c.setHex(0x3f7547);
      else if (y < 190) c.setHex(0x475e43);
      else if (y < 360) c.setHex(0x6c747e);
      else c.setHex(0xeef4fa);
      cliffColor.setHex(0x525a64);
    } else if (theaterId === 'hormuz') {
      if (y < 2) c.setHex(0x9a8866);
      else if (y < 65) c.setHex(0xc7a372);
      else c.setHex(0x916746);
      cliffColor.setHex(0x694832);
    } else {
      if (y < 3) c.setHex(0x9b9479);
      else if (y < 32) c.setHex(0x376646);
      else c.setHex(0x547052);
      cliffColor.setHex(0x4a554c);
    }

    c.lerp(cliffColor, Math.min(0.85, slopeFactor * 2.1));

    const shade = 0.92 + Math.sin(x * 0.014) * Math.cos(z * 0.014) * 0.08;
    colors[i * 3] = c.r * shade;
    colors[i * 3 + 1] = c.g * shade;
    colors[i * 3 + 2] = c.b * shade;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const detailTex = createTerrainAlbedoDetailTexture();
  detailTex.anisotropy = maxAnisotropy;
  const bumpTex = createTerrainBumpTexture();
  bumpTex.anisotropy = maxAnisotropy;

  const mat = new THREE.MeshStandardMaterial({
    map: detailTex,
    vertexColors: true,
    roughness: theaterId === 'edwards' ? 0.9 : 0.86,
    metalness: 0.03,
    bumpMap: bumpTex,
    bumpScale: theaterId === 'edwards' ? 1.8 : 2.6,
  });

  const terrainMesh = new THREE.Mesh(geo, mat);
  terrainMesh.receiveShadow = true;

  const propGroup = new THREE.Group();

  // Stage A Sector 04 Poly Haven CC0 1K PBR Texture & Scanned Prop Upgrades
  if (theaterId === 'edwards') {
    Promise.all([
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.sandDiff, { srgb: true, repeatX: 46, repeatY: 46 }),
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.sandNor, { srgb: false, repeatX: 46, repeatY: 46 }),
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.sandRough, { srgb: false, repeatX: 46, repeatY: 46 }),
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.rockDiff, { srgb: true, repeatX: 38, repeatY: 38 }),
    ])
      .then(([sandDiff, sandNor, sandRough, rockDiff]) => {
        if (disposeToken.disposed) return;

        mat.map = sandDiff;
        mat.normalMap = sandNor;
        mat.normalScale.set(1.75, 1.75);
        mat.roughnessMap = sandRough;
        mat.bumpMap = null;
        mat.roughness = 0.92;
        mat.onBeforeCompile = (shader) => {
          shader.uniforms.uRockMap = { value: rockDiff };
          shader.vertexShader = shader.vertexShader
            .replace(
              '#include <common>',
              '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNorm;',
            )
            .replace(
              '#include <begin_vertex>',
              '#include <begin_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWorldNorm = normalize(mat3(modelMatrix) * objectNormal);',
            );
          shader.fragmentShader = shader.fragmentShader
            .replace(
              '#include <common>',
              '#include <common>\nuniform sampler2D uRockMap;\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNorm;',
            )
            .replace(
              '#include <map_fragment>',
              `#include <map_fragment>
               vec2 sandMacroUv = mat2(0.8, -0.6, 0.6, 0.8) * (vWorldPos.xz * 0.0024) + vec2(0.37, 0.71);
               vec4 sandMacro = texture2D(map, sandMacroUv);
               float sandBlend = 0.5 + 0.5 * sin(vWorldPos.x * 0.0027) * cos(vWorldPos.z * 0.0031);
               diffuseColor.rgb = mix(diffuseColor.rgb, sandMacro.rgb, 0.36 + 0.24 * sandBlend);

               vec2 rockUvA = vWorldPos.xz * 0.011;
               vec2 rockUvB = mat2(0.8, -0.6, 0.6, 0.8) * (vWorldPos.xz * 0.0041) + vec2(0.19, 0.43);
               vec4 rockTexelA = texture2D(uRockMap, rockUvA);
               vec4 rockTexelB = texture2D(uRockMap, rockUvB);
               vec4 rockTexel = mix(rockTexelA, rockTexelB, 0.45);
               float slopeMix = smoothstep(0.08, 0.34, 1.0 - max(0.0, vWorldNorm.y));
               float elevMix = smoothstep(45.0, 180.0, vWorldPos.y) * 0.65;
               float rockWeight = clamp(max(slopeMix, elevMix), 0.0, 0.88);
               vec3 surfaceRgb = mix(diffuseColor.rgb, rockTexel.rgb * 1.15, rockWeight);
               float ridgeShade = mix(0.84, 1.08, clamp(vWorldNorm.y, 0.0, 1.0));
               diffuseColor.rgb = surfaceRgb * ridgeShade;`,
            );
        };
        mat.customProgramCacheKey = () => 'aerostrike-sector04-splat-v3';
        mat.needsUpdate = true;

        // Clean local procedural detail/bump once Poly Haven maps are active
        detailTex.dispose();
        bumpTex.dispose();
      })
      .catch(() => {
        // Fallback procedural canvas textures remain valid
      });

    // Marked Mesa Dry Lake Runway & Tarmac Apron with Poly Haven Asphalt PBR
    const runwayGroup = new THREE.Group();
    const apronBaseY = groundHeightAt(theaterId, 0, -200);
    const asphaltMat = new THREE.MeshStandardMaterial({
      color: 0x3b3f46,
      roughness: 0.85,
      metalness: 0.08,
    });
    const runwaySlab = new THREE.Mesh(new THREE.BoxGeometry(34, 0.6, 360), asphaltMat);
    runwaySlab.position.set(0, apronBaseY + 0.3, -200);
    runwaySlab.receiveShadow = true;
    runwayGroup.add(runwaySlab);

    const apronPad = new THREE.Mesh(new THREE.BoxGeometry(88, 0.55, 110), asphaltMat);
    apronPad.position.set(-46, apronBaseY + 0.28, -200);
    apronPad.receiveShadow = true;
    runwayGroup.add(apronPad);

    const taxiwaySlab = new THREE.Mesh(new THREE.BoxGeometry(14, 0.45, 360), asphaltMat);
    taxiwaySlab.position.set(-76, apronBaseY + 0.22, -200);
    taxiwaySlab.receiveShadow = true;
    runwayGroup.add(taxiwaySlab);

    for (const cz of [-340, -200, -60]) {
      const connector = new THREE.Mesh(new THREE.BoxGeometry(62, 0.45, 16), asphaltMat);
      connector.position.set(-42, apronBaseY + 0.22, cz);
      connector.receiveShadow = true;
      runwayGroup.add(connector);
    }

    const markMat = new THREE.MeshBasicMaterial({
      color: 0xf1f5f9,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const taxiLineMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    for (let z = -340; z <= -60; z += 24) {
      const dash = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 10), markMat);
      dash.position.set(0, apronBaseY + 0.65, z);
      runwayGroup.add(dash);
    }
    const taxiStripe = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.06, 344), taxiLineMat);
    taxiStripe.position.set(-76, apronBaseY + 0.49, -200);
    runwayGroup.add(taxiStripe);

    for (let t = -3; t <= 3; t++) {
      if (t === 0) continue;
      for (const tz of [-366, -34]) {
        const piano = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 12), markMat);
        piano.position.set(t * 4.2, apronBaseY + 0.65, tz);
        runwayGroup.add(piano);
      }
    }

    // Glowing runway edge, threshold & taxiway edge lights (bloom cleanly at golden hour)
    const rwyEdgeGeo = new THREE.SphereGeometry(0.32, 6, 6);
    const rwyEdgeMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xfbbf24,
      emissiveIntensity: 2.2,
      roughness: 0.2,
    });
    const rwyEdgeInst = new THREE.InstancedMesh(rwyEdgeGeo, rwyEdgeMat, 28);
    const edgeDummy = new THREE.Object3D();
    let edgeIdx = 0;
    for (let z = -360; z <= -36; z += 27) {
      for (const sideX of [-17.4, 17.4]) {
        if (edgeIdx >= 28) break;
        edgeDummy.position.set(sideX, apronBaseY + 0.68, z);
        edgeDummy.updateMatrix();
        rwyEdgeInst.setMatrixAt(edgeIdx++, edgeDummy.matrix);
      }
    }
    rwyEdgeInst.count = edgeIdx;
    rwyEdgeInst.instanceMatrix.needsUpdate = true;
    runwayGroup.add(rwyEdgeInst);

    const papiMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 2.1,
      roughness: 0.2,
    });
    for (let p = 0; p < 4; p++) {
      const papiLight = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.55, 0.65), papiMat);
      papiLight.position.set(-22 - p * 2.2, apronBaseY + 0.65, -34);
      runwayGroup.add(papiLight);
    }

    // Hardened airfield shelters, ops tower, windsock mast & perimeter posts with Python Concrete PBR
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8b867d, roughness: 0.88, metalness: 0.08 });
    const hangarRoofMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.55, metalness: 0.42 });
    Promise.all([
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.textures.concreteHangarDiff, { srgb: true, repeatX: 2, repeatY: 2 }),
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.textures.concreteHangarNor, { srgb: false, repeatX: 2, repeatY: 2 }),
    ])
      .then(([cDiff, cNor]) => {
        if (disposeToken.disposed) return;
        concreteMat.map = cDiff;
        concreteMat.normalMap = cNor;
        concreteMat.normalScale.set(1.25, 1.25);
        concreteMat.color.setHex(0xbab3a6);
        concreteMat.needsUpdate = true;
      })
      .catch(() => {});

    for (const hz of [-242, -158]) {
      const hangar = new THREE.Mesh(new THREE.BoxGeometry(26, 9, 32), concreteMat);
      hangar.position.set(-108, apronBaseY + 4.5, hz);
      hangar.castShadow = !isSoftwareGl;
      hangar.receiveShadow = true;
      runwayGroup.add(hangar);
      const roof = new THREE.Mesh(new THREE.CylinderGeometry(13, 13, 32, 14, 1, false, 0, Math.PI), hangarRoofMat);
      roof.rotation.z = Math.PI / 2;
      roof.rotation.y = Math.PI / 2;
      roof.position.set(-108, apronBaseY + 9, hz);
      runwayGroup.add(roof);
      const doorBay = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 7.2, 20),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.6 }),
      );
      doorBay.position.set(-94.9, apronBaseY + 3.6, hz);
      runwayGroup.add(doorBay);
    }

    const towerShaft = new THREE.Mesh(new THREE.BoxGeometry(6.5, 21, 6.5), concreteMat);
    towerShaft.position.set(-96, apronBaseY + 10.5, -104);
    runwayGroup.add(towerShaft);
    const towerCab = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 4.4, 4.2, 8),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.18, metalness: 0.72 }),
    );
    towerCab.position.set(-96, apronBaseY + 23, -104);
    runwayGroup.add(towerCab);
    const towerBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.65, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xef4444, emissiveIntensity: 2.6 }),
    );
    towerBeacon.position.set(-96, apronBaseY + 26.2, -104);
    runwayGroup.add(towerBeacon);

    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.22, 9, 6),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.5, metalness: 0.5 }),
    );
    pole.position.set(25, apronBaseY + 4.5, -48);
    runwayGroup.add(pole);
    const windsock = new THREE.Mesh(
      new THREE.ConeGeometry(0.95, 4.2, 8, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.8, side: THREE.DoubleSide }),
    );
    windsock.rotation.z = -Math.PI / 2;
    windsock.position.set(27.2, apronBaseY + 8.6, -48);
    windsock.name = 'airfieldWindsock';
    runwayGroup.add(windsock);

    // Desert dirt supply road connecting Mesa Apron toward tactical sectors
    const roadMat = new THREE.MeshStandardMaterial({
      color: 0x877057,
      roughness: 0.96,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const roadSegments: Array<[number, number, number, number]> = [
      [180, -340, 200, -1420],
      [200, -1420, 1140, -1930],
      [-92, -340, -820, -1620],
    ];
    for (const [x1, z1, x2, z2] of roadSegments) {
      const len = Math.hypot(x2 - x1, z2 - z1);
      const midX = (x1 + x2) * 0.5;
      const midZ = (z1 + z2) * 0.5;
      const roadY = groundHeightAt(theaterId, midX, midZ);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(8.5, 0.14, len), roadMat);
      strip.position.set(midX, roadY + 0.06, midZ);
      strip.rotation.y = Math.atan2(x2 - x1, z2 - z1);
      strip.receiveShadow = true;
      runwayGroup.add(strip);
    }

    // Living 10-part airfield fuel tanker & maintenance truck along taxiway apron
    const serviceTruck = new THREE.Group();
    serviceTruck.name = 'airfieldServiceTruck';
    const truckShadow = new THREE.Mesh(
      new THREE.CircleGeometry(4.4, 14),
      new THREE.MeshBasicMaterial({ color: 0x090b0f, transparent: true, opacity: 0.36, depthWrite: false }),
    );
    truckShadow.rotation.x = -Math.PI / 2;
    truckShadow.position.y = 0.03;
    const truckChassis = new THREE.Mesh(
      new THREE.BoxGeometry(2.7, 0.55, 8.8),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.5 }),
    );
    truckChassis.position.y = 0.72;
    const truckTank = new THREE.Mesh(
      new THREE.CylinderGeometry(1.18, 1.18, 5.4, 12),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.36, metalness: 0.45 }),
    );
    truckTank.rotation.x = Math.PI / 2;
    truckTank.position.set(0, 1.85, -0.9);
    const truckTankStripe = new THREE.Mesh(
      new THREE.CylinderGeometry(1.2, 1.2, 1.2, 12),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.45, metalness: 0.2 }),
    );
    truckTankStripe.rotation.x = Math.PI / 2;
    truckTankStripe.position.set(0, 1.85, -0.9);
    const truckCab = new THREE.Mesh(
      new THREE.BoxGeometry(2.7, 1.65, 2.2),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.48, metalness: 0.25 }),
    );
    truckCab.position.set(0, 1.55, 3.1);
    const truckWindshield = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.65, 0.2),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.8 }),
    );
    truckWindshield.position.set(0, 1.82, 4.18);
    const truckBeacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 8, 8),
      new THREE.MeshStandardMaterial({ color: 0xfef3c7, emissive: 0xf59e0b, emissiveIntensity: 2.5 }),
    );
    truckBeacon.position.set(0, 2.55, 3.0);
    const truckTireMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.9, metalness: 0.08 });
    const truckTireGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.42, 10);
    truckTireGeo.rotateZ(Math.PI / 2);
    for (const sx of [-1.42, 1.42]) {
      for (const sz of [-2.8, -0.7, 3.0]) {
        const w = new THREE.Mesh(truckTireGeo, truckTireMat);
        w.position.set(sx, 0.55, sz);
        serviceTruck.add(w);
      }
    }
    serviceTruck.add(truckShadow, truckChassis, truckTank, truckTankStripe, truckCab, truckWindshield, truckBeacon);
    serviceTruck.position.set(-64, apronBaseY + 0.45, -200);
    runwayGroup.add(serviceTruck);

    propGroup.add(runwayGroup);

    Promise.all([
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.asphaltDiff, { srgb: true, repeatX: 4, repeatY: 16 }),
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.asphaltNor, { srgb: false, repeatX: 4, repeatY: 16 }),
      sharedAssetPipeline.loadTexture(STAGE_A_PATHS.asphaltRough, { srgb: false, repeatX: 4, repeatY: 16 }),
    ])
      .then(([aDiff, aNor, aRough]) => {
        if (disposeToken.disposed) return;
        asphaltMat.map = aDiff;
        asphaltMat.normalMap = aNor;
        asphaltMat.roughnessMap = aRough;
        asphaltMat.color.setHex(0xffffff);
        asphaltMat.needsUpdate = true;
      })
      .catch(() => {});

    // Instanced Poly Haven Barrel_01 drums around Mesa Airfield & Logistics Depot
    sharedAssetPipeline
      .loadModel(STAGE_A_PATHS.propBarrel)
      .then((sceneRoot) => {
        if (disposeToken.disposed) return;
        const barrelSrc = findFirstMesh(sceneRoot);
        if (!barrelSrc) return;
        barrelSrc.geometry.computeBoundingSphere();

        const barrelCount = 20;
        const barrelInst = new THREE.InstancedMesh(barrelSrc.geometry, barrelSrc.material, barrelCount);
        barrelInst.castShadow = !isSoftwareGl;
        barrelInst.receiveShadow = true;

        const anchors: [number, number][] = [
          [-26, -210], [-27.5, -211], [-26, -212.5], [-28, -208],
          [-25, -184], [-26.5, -185], [-27, -182.5],
          [22, -196], [23.4, -197], [21.8, -198.2],
          [1160, -1942], [1161.5, -1940.5], [1158.5, -1943], [1163, -1942.5],
          [1198, -1962], [1199.4, -1960.8], [1197, -1963.5],
          [-1230, -2090], [-1228.5, -2091.5], [-1232, -2089],
        ];
        const dummy = new THREE.Object3D();
        for (let i = 0; i < barrelCount; i++) {
          const [bx, bz] = anchors[i];
          const by = groundHeightAt(theaterId, bx, bz);
          dummy.position.set(bx, by, bz);
          dummy.rotation.set(0, (i * 1.17) % (Math.PI * 2), 0);
          dummy.scale.setScalar(1.45);
          dummy.updateMatrix();
          barrelInst.setMatrixAt(i, dummy.matrix);
        }
        barrelInst.instanceMatrix.needsUpdate = true;
        propGroup.add(barrelInst);
      })
      .catch(() => {});

    // Bounded Poly Haven Scanned boulder_01 outcrops (~66k tris -> capped strictly at 10 hero outcrops)
    sharedAssetPipeline
      .loadModel(STAGE_A_PATHS.propBoulder)
      .then((sceneRoot) => {
        if (disposeToken.disposed) return;
        const boulderSrc = findFirstMesh(sceneRoot);
        if (!boulderSrc) return;
        boulderSrc.geometry.computeBoundingSphere();

        const boulderCount = isSoftwareGl ? 2 : 5;
        const boulderInst = new THREE.InstancedMesh(boulderSrc.geometry, boulderSrc.material, boulderCount);
        boulderInst.castShadow = false;
        boulderInst.receiveShadow = true;

        const sites: [number, number, number][] = [
          [-240, 260, 4.2],
          [290, 180, 5.4],
          [-410, -480, 6.0],
          [480, -640, 5.8],
          [-640, -1180, 7.2],
        ];
        const dummy = new THREE.Object3D();
        for (let i = 0; i < boulderCount; i++) {
          const [rx, rz, sc] = sites[i];
          const ry = groundHeightAt(theaterId, rx, rz);
          dummy.position.set(rx, ry - sc * 0.25, rz);
          dummy.rotation.set(0.08 * (i % 3), i * 1.37, 0);
          dummy.scale.set(sc, sc * 0.72, sc * 0.9);
          dummy.updateMatrix();
          boulderInst.setMatrixAt(i, dummy.matrix);
        }
        boulderInst.instanceMatrix.needsUpdate = true;
        propGroup.add(boulderInst);
      })
      .catch(() => {});
  }

  let waterMesh: THREE.Mesh | null = null;
  if (theater.waterLevelM > -100) {
    const waterGeo = new THREE.PlaneGeometry(size, size, 1, 1);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshStandardMaterial({
      color: theaterId === 'hormuz' ? 0x0e5a6d : 0x16465e,
      roughness: 0.12,
      metalness: 0.68,
      transparent: true,
      opacity: 0.9,
    });
    waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = theater.waterLevelM;
    waterMesh.receiveShadow = true;
  }

  // Non-Stage-A procedural cover (pines/rocks) on Alps/Hormuz/Baltic, plus craters across theaters
  const isArid = theaterId === 'edwards' || theaterId === 'hormuz';
  const dummy = new THREE.Object3D();

  if (theaterId === 'edwards') {
    const scrubCount = 96;
    const scrubGeo = new THREE.DodecahedronGeometry(3.4, 0);
    scrubGeo.translate(0, 1.2, 0);
    const scrubMat = new THREE.MeshStandardMaterial({
      color: 0x6f7349,
      roughness: 0.94,
      metalness: 0.02,
    });
    const scrubInst = new THREE.InstancedMesh(scrubGeo, scrubMat, scrubCount);
    scrubInst.frustumCulled = false;

    let scrubPlaced = 0;
    for (let i = 0; i < 240 && scrubPlaced < scrubCount; i++) {
      const px = Math.sin(i * 19.31 + 2.1) * theater.worldRadiusM * 0.62;
      const pz = Math.cos(i * 61.17 + 0.4) * theater.worldRadiusM * 0.62;
      if (Math.abs(px + 42) < 140 && pz > -450 && pz < 40) continue; // keep Mesa airfield clear
      const nearLandmark = theater.landmarks.some((l) => Math.hypot(l.x - px, l.z - pz) < 95);
      if (nearLandmark) continue;
      const py = groundHeightAt(theaterId, px, pz);
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, (i * 2.1) % (Math.PI * 2), 0);
      const sc = 0.65 + ((i * 29) % 100) / 110;
      dummy.scale.set(sc, sc * 0.55, sc);
      dummy.updateMatrix();
      scrubInst.setMatrixAt(scrubPlaced++, dummy.matrix);
    }
    scrubInst.count = scrubPlaced;
    scrubInst.instanceMatrix.needsUpdate = true;
    propGroup.add(scrubInst);
  } else {
    const coverCount = 120;
    const coverGeo = isArid
      ? new THREE.DodecahedronGeometry(6.5, 0)
      : new THREE.ConeGeometry(5.5, 22, 6);
    if (!isArid) {
      coverGeo.translate(0, 11, 0);
    } else {
      coverGeo.translate(0, 2.5, 0);
    }
    const coverMat = new THREE.MeshStandardMaterial({
      color: isArid ? 0x7c6348 : 0x264b34,
      roughness: 0.9,
      metalness: 0.04,
    });
    const coverInst = new THREE.InstancedMesh(coverGeo, coverMat, coverCount);
    coverInst.frustumCulled = false;

    let coverPlaced = 0;
    for (let i = 0; i < 240 && coverPlaced < coverCount; i++) {
      const px = Math.sin(i * 12.9898 + 1.4) * theater.worldRadiusM * 0.72;
      const pz = Math.cos(i * 78.233 + 0.7) * theater.worldRadiusM * 0.72;
      const py = groundHeightAt(theaterId, px, pz);
      if (py <= theater.waterLevelM + 2) continue;
      const nearLandmark = theater.landmarks.some((l) => Math.hypot(l.x - px, l.z - pz) < 95);
      if (nearLandmark) continue;
      dummy.position.set(px, py, pz);
      dummy.rotation.set(0, (i * 1.7) % (Math.PI * 2), 0);
      const sc = 0.7 + ((i * 37) % 100) / 90;
      dummy.scale.set(sc, sc * (isArid ? 0.65 : 1.1), sc);
      dummy.updateMatrix();
      coverInst.setMatrixAt(coverPlaced++, dummy.matrix);
    }
    coverInst.count = coverPlaced;
    coverInst.instanceMatrix.needsUpdate = true;
    propGroup.add(coverInst);
  }

  // Battlefield impact craters
  const craterCount = 32;
  const craterGeo = new THREE.RingGeometry(4.5, 11.5, 12);
  craterGeo.rotateX(-Math.PI / 2);
  const craterMat = new THREE.MeshStandardMaterial({
    color: 0x3b3026,
    roughness: 0.96,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const craterInst = new THREE.InstancedMesh(craterGeo, craterMat, craterCount);
  craterInst.frustumCulled = false;

  let cratersPlaced = 0;
  for (let i = 0; i < 80 && cratersPlaced < craterCount; i++) {
    const cx = Math.sin(i * 45.12 + 3.1) * 1650;
    const cz = -950 + Math.cos(i * 29.7 + 1.2) * 1450;
    const cy = groundHeightAt(theaterId, cx, cz);
    if (cy <= theater.waterLevelM + 1.5) continue;
    const nearRunway = theaterId === 'edwards' && Math.abs(cx) < 120 && cz > -420 && cz < 40;
    if (nearRunway) continue;
    dummy.position.set(cx, cy + 0.28, cz);
    dummy.rotation.set(0, i * 0.8, 0);
    const sc = 0.75 + ((i * 19) % 10) * 0.14;
    dummy.scale.set(sc, 1, sc);
    dummy.updateMatrix();
    craterInst.setMatrixAt(cratersPlaced++, dummy.matrix);
  }
  craterInst.count = cratersPlaced;
  craterInst.instanceMatrix.needsUpdate = true;
  propGroup.add(craterInst);

  // Volumetric billboarded cumulus cloud clusters + multi-tier backlit deck
  const cloudGroup = new THREE.Group();
  const cloudTex = createCloudTexture();
  const isSector04 = theaterId === 'edwards';
  const cloudUnderMat = new THREE.SpriteMaterial({
    map: cloudTex,
    color: isSector04 ? 0xc9d3df : 0xb2c0d2,
    transparent: true,
    opacity: isSector04 ? 0.5 : 0.48,
    depthWrite: false,
  });
  const cloudMidMat = new THREE.SpriteMaterial({
    map: cloudTex,
    color: isSector04 ? 0xfff6ea : 0xeff4f9,
    transparent: true,
    opacity: isSector04 ? 0.72 : 0.68,
    depthWrite: false,
  });
  const cloudTopMat = new THREE.SpriteMaterial({
    map: cloudTex,
    color: 0xffffff,
    transparent: true,
    opacity: isSector04 ? 0.78 : 0.74,
    depthWrite: false,
  });

  sharedAssetPipeline
    .loadTexture(STAGE_A_PATHS.textures.cloudPuffy, { srgb: true, repeatX: 1, repeatY: 1 })
    .then((puffyTex) => {
      if (disposeToken.disposed) return;
      puffyTex.wrapS = THREE.ClampToEdgeWrapping;
      puffyTex.wrapT = THREE.ClampToEdgeWrapping;
      cloudUnderMat.map = puffyTex;
      cloudMidMat.map = puffyTex;
      cloudTopMat.map = puffyTex;
      cloudUnderMat.needsUpdate = true;
      cloudMidMat.needsUpdate = true;
      cloudTopMat.needsUpdate = true;
      cloudTex.dispose();
    })
    .catch(() => {});

  const spread = theater.worldRadiusM * 1.45;
  for (let i = 0; i < 36; i++) {
    const angle = i * 2.39996;
    const rad = Math.sqrt((i + 0.5) / 36) * spread;
    const baseY = 780 + (i % 6) * 145;
    const sc = 1.0 + (i % 4) * 0.28;
    const cx = Math.cos(angle) * rad;
    const cz = Math.sin(angle) * rad;

    const under = new THREE.Sprite(cloudUnderMat);
    under.position.set(cx - 55 * sc, baseY - 38 * sc, cz + 40 * sc);
    under.scale.set(660 * sc, 210 * sc, 1);
    cloudGroup.add(under);

    const midL = new THREE.Sprite(cloudMidMat);
    midL.position.set(cx - 125 * sc, baseY, cz - 25 * sc);
    midL.scale.set(520 * sc, 250 * sc, 1);
    cloudGroup.add(midL);

    const midR = new THREE.Sprite(cloudMidMat);
    midR.position.set(cx + 120 * sc, baseY + 12 * sc, cz + 35 * sc);
    midR.scale.set(500 * sc, 240 * sc, 1);
    cloudGroup.add(midR);

    const crown = new THREE.Sprite(cloudTopMat);
    crown.position.set(cx + 15 * sc, baseY + 62 * sc, cz - 10 * sc);
    crown.scale.set(560 * sc, 290 * sc, 1);
    cloudGroup.add(crown);
  }

  return { terrainMesh, waterMesh, cloudGroup, propGroup, disposeToken };
}

/**
 * Animates living non-combat airfield props (service vehicle shuttle + windsock flutter).
 */
export function stepTerrainProps(propGroup: THREE.Group | null, elapsedSec: number, windHeadingDeg: number): void {
  if (!propGroup) return;
  const truck = propGroup.getObjectByName('airfieldServiceTruck');
  if (truck) {
    const cycle = (elapsedSec * 0.045) % 2;
    const pingPong = cycle <= 1 ? cycle : 2 - cycle;
    truck.position.z = -320 + pingPong * 240;
    truck.rotation.y = cycle <= 1 ? 0 : Math.PI;
  }
  const windsock = propGroup.getObjectByName('airfieldWindsock');
  if (windsock) {
    const rad = (windHeadingDeg * Math.PI) / 180;
    windsock.rotation.y = rad + Math.sin(elapsedSec * 4.2) * 0.14;
  }
}
