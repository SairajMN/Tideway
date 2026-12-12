import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type HarborCameraPreset = 'vessel' | 'harbor' | 'coldhub';

interface PortCorridor3DProps {
  carrierName: string;
  containerCode: string;
  berthOrBay: string;
  tempBand: string;
  etaLabel: string;
  isRerouted: boolean;
  isEmergency: boolean;
  corridorName: string;
  fallbackPhotoUrl: string;
}

const CAMERA_PRESETS: Record<
  HarborCameraPreset,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  vessel: { pos: [13.6, 7.8, 14.2], target: [0.2, 2.9, -1.3] },
  harbor: { pos: [17.8, 11.2, 18.4], target: [0.4, 2.1, -2.0] },
  coldhub: { pos: [-9.8, 6.8, 9.6], target: [-1.4, 2.5, -4.8] },
};

// Scratch vectors allocated once (zero per-frame GC)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _dummyMatrix = new THREE.Matrix4();
const _containerTargetColor = new THREE.Color();

function createRippleBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 256; x += 8) {
        const wave = Math.sin((x / 256) * Math.PI * 8 + (y / 256) * Math.PI * 4);
        const shade = Math.floor(128 + wave * 28);
        ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
        ctx.fillRect(x, y, 8, 3);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

function createConcreteBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 3600; i++) {
      const x = (i * 59) % 256;
      const y = (i * 113) % 256;
      const v = 114 + ((i * 23) % 28);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
    ctx.strokeStyle = 'rgba(90,90,90,0.22)';
    for (let i = 0; i < 256; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 256);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 4);
  return tex;
}

function createVesselHullGeometry(length: number, beam: number, depth: number) {
  const shape = new THREE.Shape();
  const halfL = length / 2;
  const halfB = beam / 2;

  // Plan-view ship hull contour (bow at +X, flat transom stern at -X)
  shape.moveTo(-halfL, -halfB * 0.86);
  shape.lineTo(halfL * 0.42, -halfB);
  shape.quadraticCurveTo(halfL * 0.86, -halfB * 0.72, halfL, 0);
  shape.quadraticCurveTo(halfL * 0.86, halfB * 0.72, halfL * 0.42, halfB);
  shape.lineTo(-halfL, halfB * 0.86);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  // Extrude builds along +Z; rotate so extrusion rises along +Y
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function PortCorridor3D({
  carrierName,
  containerCode,
  berthOrBay,
  tempBand,
  etaLabel,
  isRerouted,
  isEmergency,
  corridorName,
  fallbackPhotoUrl,
}: PortCorridor3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [cameraPreset, setCameraPreset] = useState<HarborCameraPreset>('vessel');
  const [isPlaying, setIsPlaying] = useState(true);
  const [webglFailed, setWebglFailed] = useState(false);

  const stateRef = useRef({
    cameraPreset: 'vessel' as HarborCameraPreset,
    transitionActive: false,
    isPlaying: true,
    isRerouted,
    isEmergency,
  });

  useEffect(() => {
    stateRef.current.isRerouted = isRerouted;
    stateRef.current.isEmergency = isEmergency;
  }, [isRerouted, isEmergency]);

  useEffect(() => {
    stateRef.current.cameraPreset = cameraPreset;
    stateRef.current.transitionActive = true;
  }, [cameraPreset]);

  useEffect(() => {
    stateRef.current.isPlaying = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    let lastW = Math.max(container.clientWidth, 320);
    let lastH = Math.max(container.clientHeight, 320);
    renderer.setSize(lastW, lastH, false);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => setWebglFailed(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    const mistColor = 0xe3e7ea;
    scene.background = new THREE.Color(mistColor);
    scene.fog = new THREE.FogExp2(mistColor, 0.017);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(36, lastW / lastH, 0.1, 180);
    camera.position.set(...CAMERA_PRESETS.vessel.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...CAMERA_PRESETS.vessel.target);
    controls.enablePan = false;
    controls.minDistance = 7;
    controls.maxDistance = 32;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.addEventListener('start', () => {
      stateRef.current.transitionActive = false;
    });
    controls.update();

    // Balanced Nordic coastal lighting rig
    const hemiLight = new THREE.HemisphereLight(0xe4eff8, 0x7b8994, 0.92);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff2e0, 2.05);
    sunLight.position.set(14, 21, 13);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 55;
    sunLight.shadow.camera.left = -20;
    sunLight.shadow.camera.right = 20;
    sunLight.shadow.camera.top = 16;
    sunLight.shadow.camera.bottom = -16;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xd2e5f5, 0.58);
    rimLight.position.set(-15, 10, -14);
    scene.add(rimLight);

    // Procedural textures & PBR materials
    const rippleBump = createRippleBumpTexture();
    rippleBump.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const concreteBump = createConcreteBumpTexture();
    concreteBump.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x6f8794,
      roughness: 0.24,
      metalness: 0.16,
      bumpMap: rippleBump,
      bumpScale: 0.035,
    });
    const quayConcreteMat = new THREE.MeshStandardMaterial({
      color: 0xd8d7d2,
      roughness: 0.85,
      metalness: 0.02,
      bumpMap: concreteBump,
      bumpScale: 0.02,
    });
    const quayWaterlineMat = new THREE.MeshStandardMaterial({
      color: 0x878b8c,
      roughness: 0.9,
      metalness: 0.04,
    });
    const warehouseMat = new THREE.MeshStandardMaterial({
      color: 0xe8eaec,
      roughness: 0.72,
      metalness: 0.14,
      bumpMap: concreteBump,
      bumpScale: 0.015,
    });
    const hullNavyMat = new THREE.MeshStandardMaterial({
      color: 0x223340,
      roughness: 0.46,
      metalness: 0.24,
    });
    const hullOxideMat = new THREE.MeshStandardMaterial({
      color: 0x8e3626,
      roughness: 0.62,
      metalness: 0.1,
    });
    const whiteSteelMat = new THREE.MeshStandardMaterial({
      color: 0xf1f2f0,
      roughness: 0.44,
      metalness: 0.12,
    });
    const reeferUnitMat = new THREE.MeshStandardMaterial({
      color: 0xbac0c5,
      roughness: 0.32,
      metalness: 0.68,
    });
    const craneSteelMat = new THREE.MeshStandardMaterial({
      color: 0xd3d7da,
      roughness: 0.42,
      metalness: 0.45,
    });
    const accentOrangeMat = new THREE.MeshStandardMaterial({
      color: 0xc84b1f,
      roughness: 0.38,
      metalness: 0.16,
    });
    const darkSteelMat = new THREE.MeshStandardMaterial({
      color: 0x353c42,
      roughness: 0.5,
      metalness: 0.62,
    });
    const bridgeGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x16222c,
      roughness: 0.08,
      metalness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    });
    const trackedContainerMat = new THREE.MeshStandardMaterial({
      color: isRerouted || isEmergency ? 0xc84b1f : 0x2d5a6e,
      roughness: 0.34,
      metalness: 0.18,
    });

    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometriesToDispose.push(g);
      return g;
    };

    // 1. Calm North Sea Harbor Water
    const waterPlane = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(180, 180)),
      waterMat
    );
    waterPlane.rotation.x = -Math.PI / 2;
    waterPlane.receiveShadow = true;
    scene.add(waterPlane);

    // 2. Concrete Port Quay & Cold-Storage Terminal (z <= -2.1)
    const quayGroup = new THREE.Group();
    const quayLength = 42;
    const quayDepth = 16;

    const quayBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(quayLength, 0.35, quayDepth)),
      quayWaterlineMat
    );
    quayBase.position.set(0, 0.16, -2.2 - quayDepth / 2);
    quayGroup.add(quayBase);

    const quayDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(quayLength, 0.92, quayDepth)),
      quayConcreteMat
    );
    quayDeck.position.set(0, 0.78, -2.2 - quayDepth / 2);
    quayDeck.castShadow = true;
    quayDeck.receiveShadow = true;
    quayGroup.add(quayDeck);

    // Subtle safety curb along berth edge
    const curb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(quayLength, 0.08, 0.18)),
      accentOrangeMat
    );
    curb.position.set(0, 1.28, -2.3);
    quayGroup.add(curb);

    // Recessed crane rails along the quay
    const craneRailGeo = trackGeo(new THREE.BoxGeometry(28, 0.05, 0.1));
    for (const rz of [-3.0, -5.6]) {
      const rail = new THREE.Mesh(craneRailGeo, darkSteelMat);
      rail.position.set(0, 1.265, rz);
      quayGroup.add(rail);
    }

    // Rubber quay fenders & mooring bollards (InstancedMesh)
    const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.28, 10));
    const bollardCount = 12;
    const bollards = new THREE.InstancedMesh(bollardGeo, darkSteelMat, bollardCount);
    for (let i = 0; i < bollardCount; i++) {
      _dummyMatrix.makeTranslation(-14 + i * 2.55, 1.38, -2.48);
      bollards.setMatrixAt(i, _dummyMatrix);
    }
    bollards.instanceMatrix.needsUpdate = true;
    bollards.computeBoundingSphere();
    quayGroup.add(bollards);

    const fenderGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.5, 0.18));
    for (let x = -11; x <= 11; x += 2.75) {
      const fender = new THREE.Mesh(fenderGeo, darkSteelMat);
      fender.position.set(x, 0.78, -2.14);
      quayGroup.add(fender);
    }

    // Cold-Storage Hub Vault (Back-Left of quay, x = -4.2, z = -9.6)
    const coldHubGroup = new THREE.Group();
    const vaultBody = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(10.5, 3.1, 4.8)),
      warehouseMat
    );
    vaultBody.position.set(-4.2, 2.78, -9.8);
    vaultBody.castShadow = true;
    vaultBody.receiveShadow = true;
    coldHubGroup.add(vaultBody);

    const vaultGlass = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(9.6, 0.55, 0.08)),
      bridgeGlassMat
    );
    vaultGlass.position.set(-4.2, 3.65, -7.38);
    coldHubGroup.add(vaultGlass);

    // Insulated cold loading bays
    const bayDoorGeo = trackGeo(new THREE.BoxGeometry(1.25, 1.5, 0.1));
    for (const bx of [-7.2, -5.2, -3.2, -1.2]) {
      const door = new THREE.Mesh(bayDoorGeo, darkSteelMat);
      door.position.set(bx, 1.98, -7.38);
      coldHubGroup.add(door);
    }

    // Roof thermal chiller units
    const chillerGeo = trackGeo(new THREE.BoxGeometry(1.7, 0.55, 1.1));
    for (const cx of [-6.8, -4.2, -1.6]) {
      const chiller = new THREE.Mesh(chillerGeo, reeferUnitMat);
      chiller.position.set(cx, 4.6, -9.8);
      chiller.castShadow = true;
      coldHubGroup.add(chiller);
    }

    // Cold-Hub accent fascia stripe
    const fascia = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(10.54, 0.16, 4.84)),
      accentOrangeMat
    );
    fascia.position.set(-4.2, 4.25, -9.8);
    coldHubGroup.add(fascia);
    quayGroup.add(coldHubGroup);

    // Quay Reefer Container Yard Stacks (neat white refrigerated units)
    const containerGeo = trackGeo(new THREE.BoxGeometry(2.1, 0.86, 0.88));
    const reeferCapGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.72, 0.76));
    const addQuayReefer = (x: number, y: number, z: number) => {
      const unit = new THREE.Mesh(containerGeo, whiteSteelMat);
      unit.position.set(x, y, z);
      unit.castShadow = true;
      unit.receiveShadow = true;
      quayGroup.add(unit);

      const cap = new THREE.Mesh(reeferCapGeo, reeferUnitMat);
      cap.position.set(x + 1.04, y, z);
      quayGroup.add(cap);
    };

    const yardXs = [3.6, 6.1, 8.6];
    const yardZs = [-7.6, -8.8, -10.0];
    yardXs.forEach((yx, xi) => {
      yardZs.forEach((yz, zi) => {
        addQuayReefer(yx, 1.68, yz);
        if ((xi + zi) % 2 === 0) {
          addQuayReefer(yx, 2.55, yz);
        }
      });
    });

    scene.add(quayGroup);

    // 3. Composite Multi-Part Ship-to-Shore Gantry Crane (THREE.Group)
    const craneGroup = new THREE.Group();
    const legGeo = trackGeo(new THREE.BoxGeometry(0.24, 5.8, 0.24));
    const legPositions: [number, number][] = [
      [-1.35, -3.0],
      [1.35, -3.0],
      [-1.35, -5.6],
      [1.35, -5.6],
    ];
    legPositions.forEach(([lx, lz]) => {
      const leg = new THREE.Mesh(legGeo, craneSteelMat);
      leg.position.set(lx, 4.15, lz);
      leg.castShadow = true;
      craneGroup.add(leg);
    });

    // Cross portal beams
    const portalBeamX = trackGeo(new THREE.BoxGeometry(2.94, 0.26, 0.28));
    for (const pz of [-3.0, -5.6]) {
      const b1 = new THREE.Mesh(portalBeamX, craneSteelMat);
      b1.position.set(0, 3.3, pz);
      craneGroup.add(b1);

      const b2 = new THREE.Mesh(portalBeamX, craneSteelMat);
      b2.position.set(0, 6.9, pz);
      craneGroup.add(b2);
    }

    // Horizontal cantilever boom extending over vessel berth (+Z)
    const boomBeam = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.42, 0.36, 11.4)),
      accentOrangeMat
    );
    boomBeam.position.set(0, 6.65, -2.1);
    boomBeam.castShadow = true;
    craneGroup.add(boomBeam);

    // A-frame apex & stay cables
    const apexFrame = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.6, 0.24, 0.24)),
      accentOrangeMat
    );
    apexFrame.position.set(0, 8.65, -4.3);
    craneGroup.add(apexFrame);

    const stayGeo = trackGeo(new THREE.CylinderGeometry(0.03, 0.03, 5.2, 6));
    const stayFront = new THREE.Mesh(stayGeo, darkSteelMat);
    stayFront.position.set(0, 7.65, -0.65);
    stayFront.rotation.x = 1.18;
    craneGroup.add(stayFront);

    const stayRear = new THREE.Mesh(stayGeo, darkSteelMat);
    stayRear.position.set(0, 7.65, -6.2);
    stayRear.rotation.x = -0.92;
    craneGroup.add(stayRear);

    // Machinery house atop gantry
    const machineHouse = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.75, 0.95, 2.3)),
      whiteSteelMat
    );
    machineHouse.position.set(0, 7.32, -4.8);
    machineHouse.castShadow = true;
    craneGroup.add(machineHouse);

    // Suspended spreader hoist trolley (slides gently over cargo)
    const trolleyGroup = new THREE.Group();
    const trolleyCab = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.8, 0.42, 0.95)),
      darkSteelMat
    );
    trolleyCab.position.set(0, 6.26, 0);
    trolleyGroup.add(trolleyCab);

    const cableGeo = trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 2.1, 6));
    for (const cx of [-0.65, 0.65]) {
      const cable = new THREE.Mesh(cableGeo, darkSteelMat);
      cable.position.set(cx, 5.15, 0);
      trolleyGroup.add(cable);
    }

    const spreader = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.05, 0.16, 0.84)),
      accentOrangeMat
    );
    spreader.position.set(0, 4.1, 0);
    trolleyGroup.add(spreader);

    trolleyGroup.position.set(0, 0, 1.35);
    craneGroup.add(trolleyGroup);

    craneGroup.position.set(1.2, 0, 0);
    scene.add(craneGroup);

    // 4. Composite Multi-Part Coastal Reefer Vessel (THREE.Group)
    const vesselGroup = new THREE.Group();

    // Lower oxide-red waterline hull + upper maritime navy freeboard hull
    const lowerHull = new THREE.Mesh(
      trackGeo(createVesselHullGeometry(12.2, 2.85, 0.45)),
      hullOxideMat
    );
    lowerHull.position.y = -0.1;
    vesselGroup.add(lowerHull);

    const upperHull = new THREE.Mesh(
      trackGeo(createVesselHullGeometry(12.4, 2.95, 0.92)),
      hullNavyMat
    );
    upperHull.position.y = 0.35;
    upperHull.castShadow = true;
    upperHull.receiveShadow = true;
    vesselGroup.add(upperHull);

    // White deck coaming rim
    const deckFloor = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(9.4, 0.1, 2.68)),
      quayConcreteMat
    );
    deckFloor.position.set(-0.6, 1.32, 0);
    deckFloor.receiveShadow = true;
    vesselGroup.add(deckFloor);

    // Stepped Nordic white bridge superstructure (aft at x = -4.2)
    const bridgeBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.1, 1.55, 2.45)),
      whiteSteelMat
    );
    bridgeBase.position.set(-4.35, 2.08, 0);
    bridgeBase.castShadow = true;
    vesselGroup.add(bridgeBase);

    const bridgeMid = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.65, 0.72, 2.1)),
      whiteSteelMat
    );
    bridgeMid.position.set(-4.4, 3.15, 0);
    bridgeMid.castShadow = true;
    vesselGroup.add(bridgeMid);

    // Bridge wings & panoramic navigation glass
    const bridgeDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.15, 0.56, 2.95)),
      whiteSteelMat
    );
    bridgeDeck.position.set(-4.2, 3.74, 0);
    bridgeDeck.castShadow = true;
    vesselGroup.add(bridgeDeck);

    const bridgeGlass = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.2, 0.28, 2.2)),
      bridgeGlassMat
    );
    bridgeGlass.position.set(-4.18, 3.78, 0);
    vesselGroup.add(bridgeGlass);

    // Maritime funnel & radar mast
    const funnel = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.65, 1.1, 0.58)),
      hullNavyMat
    );
    funnel.position.set(-5.15, 3.85, 0);
    funnel.rotation.z = 0.14;
    funnel.castShadow = true;
    vesselGroup.add(funnel);

    const funnelCollar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.68, 0.18, 0.61)),
      accentOrangeMat
    );
    funnelCollar.position.set(-5.19, 4.18, 0);
    funnelCollar.rotation.z = 0.14;
    vesselGroup.add(funnelCollar);

    const radarMast = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.035, 0.055, 1.25, 8)),
      whiteSteelMat
    );
    radarMast.position.set(-4.15, 4.6, 0);
    vesselGroup.add(radarMast);

    const radarBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.12, 0.08, 0.85)),
      whiteSteelMat
    );
    radarBar.position.set(-4.15, 5.15, 0);
    vesselGroup.add(radarBar);

    // Deck Reefer Containers (2 rows x 3 bays, 2 tiers high)
    const bayXs = [-1.4, 0.9, 3.2];
    const rowZs = [-0.54, 0.54];
    bayXs.forEach((bx, bi) => {
      rowZs.forEach((rz, ri) => {
        // Bottom tier white reefer
        const c1 = new THREE.Mesh(containerGeo, whiteSteelMat);
        c1.position.set(bx, 1.8, rz);
        c1.castShadow = true;
        c1.receiveShadow = true;
        vesselGroup.add(c1);

        const cap1 = new THREE.Mesh(reeferCapGeo, reeferUnitMat);
        cap1.position.set(bx + 1.04, 1.8, rz);
        vesselGroup.add(cap1);

        // Top tier: center-front bay holds the Tracked Shipment Container!
        const isTrackedSlot = bi === 1 && ri === 1;
        if (bi < 2 || ri === 0) {
          const c2 = new THREE.Mesh(
            containerGeo,
            isTrackedSlot ? trackedContainerMat : whiteSteelMat
          );
          c2.position.set(bx, 2.68, rz);
          c2.castShadow = true;
          c2.receiveShadow = true;
          vesselGroup.add(c2);

          const cap2 = new THREE.Mesh(reeferCapGeo, reeferUnitMat);
          cap2.position.set(bx + 1.04, 2.68, rz);
          vesselGroup.add(cap2);
        }
      });
    });

    // Bow mast on forecastle
    const bowMast = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.03, 0.045, 1.35, 8)),
      whiteSteelMat
    );
    bowMast.position.set(5.2, 1.95, 0);
    vesselGroup.add(bowMast);

    vesselGroup.position.set(0.5, 0, 1.35);
    scene.add(vesselGroup);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let resizeRafId = 0;
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const w = Math.max(Math.floor(entry.contentRect.width), 280);
      const h = Math.max(Math.floor(entry.contentRect.height), 260);
      if (w === lastW && h === lastH) return;
      lastW = w;
      lastH = h;
      cancelAnimationFrame(resizeRafId);
      resizeRafId = requestAnimationFrame(() => {
        if (disposed) return;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
      });
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      if (stateRef.current.isPlaying) {
        elapsed += dt;
        // Subtle calm harbor swell & radar spin
        vesselGroup.position.y = Math.sin(elapsed * 1.15) * 0.045;
        vesselGroup.rotation.z = Math.sin(elapsed * 0.85) * 0.008;
        vesselGroup.rotation.x = Math.cos(elapsed * 0.95) * 0.006;
        radarBar.rotation.y += dt * 1.4;
        rippleBump.offset.x = (elapsed * 0.015) % 1;
      }

      // Smoothly position vessel & gantry crane for Primary Berth vs Cold-Hub Divert
      const targetVesselX =
        stateRef.current.isRerouted || stateRef.current.isEmergency ? -2.2 : 0.8;
      const targetCraneX =
        stateRef.current.isRerouted || stateRef.current.isEmergency ? -1.4 : 1.7;
      const targetTrolleyZ =
        stateRef.current.isRerouted || stateRef.current.isEmergency ? -0.45 : 1.45;

      const smooth = 1 - Math.exp(-3.2 * dt);
      vesselGroup.position.x = THREE.MathUtils.lerp(
        vesselGroup.position.x,
        targetVesselX,
        smooth
      );
      craneGroup.position.x = THREE.MathUtils.lerp(
        craneGroup.position.x,
        targetCraneX,
        smooth
      );
      trolleyGroup.position.z = THREE.MathUtils.lerp(
        trolleyGroup.position.z,
        targetTrolleyZ,
        smooth
      );

      // Smooth tracked container tint (Sea-Slate on primary, Maritime Orange on reroute/emergency)
      _containerTargetColor.setHex(
        stateRef.current.isRerouted || stateRef.current.isEmergency ? 0xc84b1f : 0x2d5a6e
      );
      trackedContainerMat.color.lerp(_containerTargetColor, 1 - Math.exp(-5 * dt));

      if (stateRef.current.transitionActive) {
        const preset = CAMERA_PRESETS[stateRef.current.cameraPreset];
        _targetPos.set(...preset.pos);
        _targetLook.set(...preset.target);
        const camFactor = 1 - Math.exp(-4.8 * dt);
        camera.position.lerp(_targetPos, camFactor);
        controls.target.lerp(_targetLook, camFactor);
        if (
          camera.position.distanceToSquared(_targetPos) < 0.002 &&
          controls.target.distanceToSquared(_targetLook) < 0.002
        ) {
          stateRef.current.transitionActive = false;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      cancelAnimationFrame(resizeRafId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      geometriesToDispose.forEach((g) => g.dispose());
      [
        waterMat,
        quayConcreteMat,
        quayWaterlineMat,
        warehouseMat,
        hullNavyMat,
        hullOxideMat,
        whiteSteelMat,
        reeferUnitMat,
        craneSteelMat,
        accentOrangeMat,
        darkSteelMat,
        bridgeGlassMat,
        trackedContainerMat,
      ].forEach((m) => m.dispose());
      rippleBump.dispose();
      concreteBump.dispose();
      envTex.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      data-testid="port-3d-stage"
      data-mode={isEmergency ? 'emergency' : isRerouted ? 'rerouted' : 'primary'}
      className="relative h-full min-h-[390px] w-full overflow-hidden rounded-xl border border-[#DAD8D1] bg-[#E3E7EA]"
    >
      {webglFailed ? (
        <img
          src={fallbackPhotoUrl}
          alt={`${carrierName} cold-chain maritime terminal`}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          ref={mountRef}
          aria-label={`Interactive 3D harbor view for ${containerCode} on ${carrierName}`}
          className="absolute inset-0 cursor-grab active:cursor-grabbing"
        />
      )}

      {/* Quiet top-left container readout (solid backing, zero backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-4 left-4 rounded-md bg-[#F5F4F0]/95 px-3 py-1.5 text-xs text-[#14191E] border border-[#D8D6CE]">
        <span className="font-mono font-semibold tabular-nums">{containerCode}</span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span>{tempBand}</span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span className="font-medium text-[#2D4F5E]">{berthOrBay}</span>
      </div>

      {/* Quiet top-right route readout */}
      <div className="pointer-events-none absolute top-4 right-4 hidden sm:block rounded-md bg-[#F5F4F0]/95 px-3 py-1.5 text-xs text-[#4C535A] border border-[#D8D6CE]">
        <span>{corridorName}</span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">{etaLabel}</span>
      </div>

      {/* Unified bottom-center camera dock */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-lg bg-[#F5F4F0]/95 p-1 border border-[#D4D2CA] shadow-sm">
        {(
          [
            { id: 'vessel', label: 'Vessel' },
            { id: 'harbor', label: 'Harbor' },
            { id: 'coldhub', label: 'Cold Hub' },
          ] as const
        ).map((view) => (
          <button
            key={view.id}
            type="button"
            onClick={() => setCameraPreset(view.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              cameraPreset === view.id
                ? 'bg-[#14191E] text-[#F5F4F0]'
                : 'text-[#50575E] hover:text-[#14191E]'
            }`}
          >
            {view.label}
          </button>
        ))}

        <div className="mx-1 h-4 w-px bg-[#D4D2CA]" aria-hidden="true" />

        <button
          type="button"
          onClick={() => setIsPlaying((prev) => !prev)}
          className="px-3 py-1.5 text-xs font-medium rounded-md text-[#50575E] hover:text-[#14191E] transition-colors whitespace-nowrap shrink-0"
        >
          {isPlaying ? 'Pause' : 'Resume'}
        </button>
      </div>
    </div>
  );
}
