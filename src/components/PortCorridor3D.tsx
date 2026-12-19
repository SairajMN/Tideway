import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type HarborCameraPreset = 'follow' | 'map' | 'origin' | 'coldhub' | 'dest';

interface PortCorridor3DProps {
  carrierName: string;
  containerCode: string;
  berthOrBay: string;
  tempBand: string;
  etaLabel: string;
  isRerouted: boolean;
  isEmergency: boolean;
  portDelayHours?: number;
  corridorName: string;
  originPort?: string;
  destinationPort?: string;
  backupName?: string;
  fallbackPhotoUrl: string;
  requestedPreset?: HarborCameraPreset | null;
  onPresetApplied?: () => void;
}

const STATIC_CAMERA_PRESETS: Record<
  Exclude<HarborCameraPreset, 'follow'>,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  map: { pos: [0.0, 30.5, 36.5], target: [1.0, 0.8, -2.0] },
  origin: { pos: [-9.2, 8.5, 11.2], target: [-18.5, 2.2, -2.5] },
  coldhub: { pos: [-3.5, 8.8, 3.0], target: [0.0, 2.2, -12.6] },
  dest: { pos: [8.8, 10.2, 16.5], target: [17.2, 2.0, 0.8] },
};

// Scratch math objects allocated once (zero per-frame GC)
const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();
const _shipPos = new THREE.Vector3();
const _shipTangent = new THREE.Vector3();
const _followOffset = new THREE.Vector3();
const _dummyMatrix = new THREE.Matrix4();
const _markerScale = new THREE.Vector3();
const _markerQuat = new THREE.Quaternion();
const _markerEuler = new THREE.Euler();
const _markerPos = new THREE.Vector3();
const _containerTargetColor = new THREE.Color();
const _primaryLaneTargetColor = new THREE.Color();
const _divertLaneTargetColor = new THREE.Color();
const _destBeaconTargetColor = new THREE.Color();
const _projVec = new THREE.Vector3();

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
  tex.repeat.set(24, 24);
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
  portDelayHours = 2,
  corridorName,
  originPort = 'Origin Port',
  destinationPort = 'Destination Port',
  backupName = 'Cold Hub',
  fallbackPhotoUrl,
  requestedPreset,
  onPresetApplied,
}: PortCorridor3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const divertLabelRef = useRef<HTMLDivElement | null>(null);
  const primaryLabelRef = useRef<HTMLDivElement | null>(null);
  const [cameraPreset, setCameraPreset] = useState<HarborCameraPreset>('map');
  const [isPlaying, setIsPlaying] = useState(true);
  const [speedMultiplier, setSpeedMultiplier] = useState<1 | 2>(1);
  const [voyageProgress, setVoyageProgress] = useState(0.22);
  const [webglFailed, setWebglFailed] = useState(false);

  const stateRef = useRef({
    cameraPreset: 'map' as HarborCameraPreset,
    transitionActive: false,
    isPlaying: true,
    speedMultiplier: 1 as 1 | 2,
    isRerouted,
    isEmergency,
    portDelayHours,
    voyageProgress: 0.22,
    manualProgressOverride: null as number | null,
  });

  useEffect(() => {
    const prevRerouted = stateRef.current.isRerouted;
    stateRef.current.isRerouted = isRerouted;
    stateRef.current.isEmergency = isEmergency;
    stateRef.current.portDelayHours = portDelayHours;
    // When diversion state flips mid-voyage, cue the vessel right before the mid-sea decision buoy
    // so the user watches it change destination at sea toward the empty Cold Hub.
    if (prevRerouted !== isRerouted && !isEmergency && stateRef.current.voyageProgress > 0.48) {
      stateRef.current.manualProgressOverride = 0.32;
    }
  }, [isRerouted, isEmergency, portDelayHours]);

  useEffect(() => {
    stateRef.current.cameraPreset = cameraPreset;
    stateRef.current.transitionActive = true;
  }, [cameraPreset]);

  useEffect(() => {
    if (requestedPreset) {
      setCameraPreset(requestedPreset);
      onPresetApplied?.();
    }
  }, [requestedPreset, onPresetApplied]);

  useEffect(() => {
    stateRef.current.isPlaying = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    stateRef.current.speedMultiplier = speedMultiplier;
  }, [speedMultiplier]);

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
    scene.fog = new THREE.FogExp2(mistColor, 0.011);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(38, lastW / lastH, 0.1, 240);
    camera.position.set(...STATIC_CAMERA_PRESETS.map.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...STATIC_CAMERA_PRESETS.map.target);
    controls.enablePan = true;
    controls.minDistance = 7;
    controls.maxDistance = 62;
    controls.minPolarAngle = 0.22;
    controls.maxPolarAngle = Math.PI / 2 - 0.08;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.addEventListener('start', () => {
      stateRef.current.transitionActive = false;
    });
    controls.update();

    // Lighting rig
    const hemiLight = new THREE.HemisphereLight(0xe4eff8, 0x7b8994, 0.94);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(0xfff2e0, 2.0);
    sunLight.position.set(18, 28, 18);
    sunLight.castShadow = !isSoftwareGl;
    sunLight.shadow.mapSize.set(1024, 1024);
    sunLight.shadow.camera.near = 2;
    sunLight.shadow.camera.far = 90;
    sunLight.shadow.camera.left = -34;
    sunLight.shadow.camera.right = 34;
    sunLight.shadow.camera.top = 26;
    sunLight.shadow.camera.bottom = -26;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);

    const rimLight = new THREE.DirectionalLight(0xd2e5f5, 0.56);
    rimLight.position.set(-20, 14, -18);
    scene.add(rimLight);

    // Procedural textures & PBR materials
    const rippleBump = createRippleBumpTexture();
    rippleBump.anisotropy = renderer.capabilities.getMaxAnisotropy();
    const concreteBump = createConcreteBumpTexture();
    concreteBump.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const waterMat = new THREE.MeshStandardMaterial({
      color: 0x6b8492,
      roughness: 0.22,
      metalness: 0.16,
      bumpMap: rippleBump,
      bumpScale: 0.035,
    });
    const coastTerrainMat = new THREE.MeshStandardMaterial({
      color: 0xc2c5be,
      roughness: 0.92,
      metalness: 0.02,
      bumpMap: concreteBump,
      bumpScale: 0.025,
    });
    const mossHillMat = new THREE.MeshStandardMaterial({
      color: 0x7f8e82,
      roughness: 0.94,
      metalness: 0.01,
    });
    const quayConcreteMat = new THREE.MeshStandardMaterial({
      color: 0xd8d7d2,
      roughness: 0.85,
      metalness: 0.02,
      bumpMap: concreteBump,
      bumpScale: 0.02,
    });
    const quayWaterlineMat = new THREE.MeshStandardMaterial({
      color: 0x838789,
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
    const hullCharcoalMat = new THREE.MeshStandardMaterial({
      color: 0x3b444b,
      roughness: 0.54,
      metalness: 0.2,
    });
    const hullTealMat = new THREE.MeshStandardMaterial({
      color: 0x2f4d52,
      roughness: 0.5,
      metalness: 0.22,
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
    const cargoSandMat = new THREE.MeshStandardMaterial({
      color: 0xbfb49f,
      roughness: 0.58,
      metalness: 0.12,
    });
    const cargoSteelBlueMat = new THREE.MeshStandardMaterial({
      color: 0x526b7a,
      roughness: 0.52,
      metalness: 0.18,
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
    const slateMat = new THREE.MeshStandardMaterial({
      color: 0x2d4f5e,
      roughness: 0.38,
      metalness: 0.22,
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
    const primaryLaneMat = new THREE.MeshStandardMaterial({
      color: 0x2d5a6e,
      roughness: 0.4,
      metalness: 0.1,
      transparent: true,
      opacity: 0.72,
    });
    const divertLaneMat = new THREE.MeshStandardMaterial({
      color: 0xc84b1f,
      roughness: 0.4,
      metalness: 0.1,
      transparent: true,
      opacity: 0.38,
    });
    const approachLaneMat = new THREE.MeshStandardMaterial({
      color: 0x2d5a6e,
      roughness: 0.4,
      metalness: 0.1,
      transparent: true,
      opacity: 0.75,
    });
    const wakeMat = new THREE.MeshBasicMaterial({
      color: 0xf4f7f9,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    });
    const shoreBeaconMat = new THREE.MeshStandardMaterial({
      color: 0x2d5a6e,
      emissive: 0x2d5a6e,
      emissiveIntensity: 0.3,
      roughness: 0.3,
    });
    const destStatusBeaconMat = new THREE.MeshStandardMaterial({
      color: 0x2d5a6e,
      emissive: 0x2d5a6e,
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });
    const buoyGreenMat = new THREE.MeshStandardMaterial({
      color: 0x2e6f5e,
      roughness: 0.45,
      metalness: 0.15,
    });
    const decisionRingMat = new THREE.MeshStandardMaterial({
      color: 0xc84b1f,
      roughness: 0.35,
      metalness: 0.15,
      transparent: true,
      opacity: 0.75,
    });

    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometriesToDispose.push(g);
      return g;
    };

    // Shared reusable geometries
    const containerGeo = trackGeo(new THREE.BoxGeometry(2.0, 0.84, 0.86));
    const reeferCapGeo = trackGeo(new THREE.BoxGeometry(0.1, 0.7, 0.74));
    const bollardGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.28, 10));
    const shipContainerGeo = trackGeo(new THREE.BoxGeometry(1.75, 0.74, 0.74));
    const shipReeferCapGeo = trackGeo(new THREE.BoxGeometry(0.08, 0.62, 0.62));
    const lowerHullGeo = trackGeo(createVesselHullGeometry(9.8, 2.35, 0.4));
    const upperHullGeo = trackGeo(createVesselHullGeometry(10.0, 2.45, 0.82));

    // Reusable multi-part container vessel builder (hero reefer + docked port ship + waiting queue ships)
    const buildContainerShip = (opts: {
      hullMat: THREE.Material;
      cargoMat: THREE.Material;
      isHero?: boolean;
      scale?: number;
    }) => {
      const root = new THREE.Group();
      const hullAnchor = new THREE.Group();
      root.add(hullAnchor);
      const s = opts.scale ?? 1;
      hullAnchor.scale.setScalar(s);

      const lower = new THREE.Mesh(lowerHullGeo, hullOxideMat);
      lower.position.y = -0.1;
      hullAnchor.add(lower);

      const upper = new THREE.Mesh(upperHullGeo, opts.hullMat);
      upper.position.y = 0.3;
      upper.castShadow = true;
      upper.receiveShadow = true;
      hullAnchor.add(upper);

      const deck = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(7.5, 0.1, 2.2)),
        quayConcreteMat
      );
      deck.position.set(-0.45, 1.18, 0);
      deck.receiveShadow = true;
      hullAnchor.add(deck);

      const bBase = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.7, 1.32, 2.0)),
        whiteSteelMat
      );
      bBase.position.set(-3.45, 1.84, 0);
      bBase.castShadow = true;
      hullAnchor.add(bBase);

      const bMid = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.35, 0.6, 1.72)),
        whiteSteelMat
      );
      bMid.position.set(-3.5, 2.76, 0);
      bMid.castShadow = true;
      hullAnchor.add(bMid);

      const bDeck = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.98, 0.46, 2.4)),
        whiteSteelMat
      );
      bDeck.position.set(-3.34, 3.24, 0);
      bDeck.castShadow = true;
      hullAnchor.add(bDeck);

      const bGlass = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.04, 0.22, 1.8)),
        bridgeGlassMat
      );
      bGlass.position.set(-3.32, 3.28, 0);
      hullAnchor.add(bGlass);

      const funnel = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.54, 0.9, 0.48)),
        opts.hullMat
      );
      funnel.position.set(-4.1, 3.32, 0);
      funnel.rotation.z = 0.14;
      funnel.castShadow = true;
      hullAnchor.add(funnel);

      const collar = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.57, 0.15, 0.51)),
        opts.isHero ? accentOrangeMat : slateMat
      );
      collar.position.set(-4.13, 3.6, 0);
      collar.rotation.z = 0.14;
      hullAnchor.add(collar);

      const mast = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.03, 0.045, 1.05, 8)),
        whiteSteelMat
      );
      mast.position.set(-3.3, 3.96, 0);
      hullAnchor.add(mast);

      const radar = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(0.1, 0.06, 0.72)),
        whiteSteelMat
      );
      radar.position.set(-3.3, 4.42, 0);
      hullAnchor.add(radar);

      [-1.1, 0.75, 2.6].forEach((bx, bi) => {
        [-0.44, 0.44].forEach((rz, ri) => {
          const c1 = new THREE.Mesh(shipContainerGeo, opts.cargoMat);
          c1.position.set(bx, 1.58, rz);
          c1.castShadow = true;
          hullAnchor.add(c1);

          if (opts.isHero) {
            const cap1 = new THREE.Mesh(shipReeferCapGeo, reeferUnitMat);
            cap1.position.set(bx + 0.87, 1.58, rz);
            hullAnchor.add(cap1);
          }

          const isTracked = Boolean(opts.isHero && bi === 1 && ri === 1);
          if (bi < 2 || ri === 0) {
            const c2 = new THREE.Mesh(
              shipContainerGeo,
              isTracked ? trackedContainerMat : opts.cargoMat
            );
            c2.position.set(bx, 2.34, rz);
            c2.castShadow = true;
            hullAnchor.add(c2);

            if (opts.isHero) {
              const cap2 = new THREE.Mesh(shipReeferCapGeo, reeferUnitMat);
              cap2.position.set(bx + 0.87, 2.34, rz);
              hullAnchor.add(cap2);
            }
          }
        });
      });

      const bowMast = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.025, 0.04, 1.05, 8)),
        whiteSteelMat
      );
      bowMast.position.set(4.15, 1.7, 0);
      hullAnchor.add(bowMast);

      return { root, hullAnchor, radar };
    };

    const buildGantryCrane = (beamMat: THREE.Material) => {
      const g = new THREE.Group();
      const legGeo = trackGeo(new THREE.BoxGeometry(0.22, 5.4, 0.22));
      [
        [-1.25, -2.8],
        [1.25, -2.8],
        [-1.25, -5.2],
        [1.25, -5.2],
      ].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(legGeo, craneSteelMat);
        leg.position.set(lx, 3.9, lz);
        leg.castShadow = true;
        g.add(leg);
      });
      const portalBeam = trackGeo(new THREE.BoxGeometry(2.74, 0.24, 0.26));
      for (const pz of [-2.8, -5.2]) {
        const b1 = new THREE.Mesh(portalBeam, craneSteelMat);
        b1.position.set(0, 3.1, pz);
        g.add(b1);
        const b2 = new THREE.Mesh(portalBeam, craneSteelMat);
        b2.position.set(0, 6.45, pz);
        g.add(b2);
      }
      const boom = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.38, 0.34, 10.6)), beamMat);
      boom.position.set(0, 6.25, -2.0);
      boom.castShadow = true;
      g.add(boom);

      const apex = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(2.4, 0.22, 0.22)), beamMat);
      apex.position.set(0, 8.1, -4.0);
      g.add(apex);

      const machineHouse = new THREE.Mesh(
        trackGeo(new THREE.BoxGeometry(1.65, 0.9, 2.1)),
        whiteSteelMat
      );
      machineHouse.position.set(0, 6.85, -4.4);
      machineHouse.castShadow = true;
      g.add(machineHouse);

      const trolley = new THREE.Group();
      const cab = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.75, 0.38, 0.9)), darkSteelMat);
      cab.position.set(0, 5.88, 0);
      trolley.add(cab);
      const cableGeo = trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 1.9, 6));
      for (const cx of [-0.6, 0.6]) {
        const cable = new THREE.Mesh(cableGeo, darkSteelMat);
        cable.position.set(cx, 4.88, 0);
        trolley.add(cable);
      }
      const spreader = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(1.9, 0.15, 0.8)), beamMat);
      spreader.position.set(0, 3.92, 0);
      trolley.add(spreader);
      trolley.position.set(0, 0, 1.2);
      g.add(trolley);

      return { group: g, trolley };
    };

    const addReeferStack = (parent: THREE.Group, x: number, y: number, z: number) => {
      const unit = new THREE.Mesh(containerGeo, whiteSteelMat);
      unit.position.set(x, y, z);
      unit.castShadow = true;
      unit.receiveShadow = true;
      parent.add(unit);
      const cap = new THREE.Mesh(reeferCapGeo, reeferUnitMat);
      cap.position.set(x + 0.99, y, z);
      parent.add(cap);
    };

    // 1. Open Sea & Northern Coastline
    const waterPlane = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(240, 240)), waterMat);
    waterPlane.rotation.x = -Math.PI / 2;
    waterPlane.receiveShadow = true;
    scene.add(waterPlane);

    const coastalShelf = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(88, 0.45, 24)),
      coastTerrainMat
    );
    coastalShelf.position.set(0, 0.18, -22);
    coastalShelf.receiveShadow = true;
    scene.add(coastalShelf);

    const hillGeo = trackGeo(new THREE.CylinderGeometry(3.8, 6.2, 2.2, 7));
    [
      [-26, 1.0, -20.5, 1.4],
      [-11, 0.9, -22.5, 1.2],
      [7, 1.1, -23.0, 1.5],
      [25, 0.95, -20.0, 1.3],
    ].forEach(([hx, hy, hz, hs]) => {
      const hill = new THREE.Mesh(hillGeo, mossHillMat);
      hill.position.set(hx, hy, hz);
      hill.scale.set(hs * 1.3, 1, hs);
      hill.receiveShadow = true;
      scene.add(hill);
    });

    // 2A. ORIGIN / 440V SHORE-POWER QUAY (Far West, x = -19.5)
    const originGroup = new THREE.Group();
    originGroup.position.set(-19.5, 0, 0);

    const originBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(15.5, 0.35, 9.4)),
      quayWaterlineMat
    );
    originBase.position.set(0, 0.16, -6.2);
    originGroup.add(originBase);

    const originDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(15.5, 0.92, 9.4)),
      quayConcreteMat
    );
    originDeck.position.set(0, 0.78, -6.2);
    originDeck.castShadow = true;
    originDeck.receiveShadow = true;
    originGroup.add(originDeck);

    const originCurb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(15.5, 0.08, 0.18)),
      accentOrangeMat
    );
    originCurb.position.set(0, 1.28, -1.6);
    originGroup.add(originCurb);

    for (let i = 0; i < 5; i++) {
      const b = new THREE.Mesh(bollardGeo, darkSteelMat);
      b.position.set(-5.2 + i * 2.6, 1.38, -1.8);
      originGroup.add(b);
    }

    // 440V Shore-Power Reefer Rack
    const shoreRack = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.7, 1.3, 0.9)),
      darkSteelMat
    );
    shoreRack.position.set(-2.5, 1.9, -3.1);
    shoreRack.castShadow = true;
    originGroup.add(shoreRack);

    const shoreBeacon = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.5, 0.24, 0.95)),
      shoreBeaconMat
    );
    shoreBeacon.position.set(-2.5, 2.62, -3.1);
    originGroup.add(shoreBeacon);

    [-4.8, 3.6].forEach((rx, ri) => {
      [-7.4, -8.7].forEach((rz, zi) => {
        addReeferStack(originGroup, rx, 1.68, rz);
        if ((ri + zi) % 2 === 0) addReeferStack(originGroup, rx, 2.53, rz);
      });
    });

    const originCrane = buildGantryCrane(accentOrangeMat);
    originCrane.group.position.set(0.6, 0, 0.4);
    originGroup.add(originCrane.group);
    scene.add(originGroup);

    // 2B. BACKUP COLD-STORAGE HUB & EXPRESS RAIL TERMINAL (Center-North, x = 0, z = -14.8)
    const coldHubGroup = new THREE.Group();

    const hubQuayBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(19, 0.35, 10.5)),
      quayWaterlineMat
    );
    hubQuayBase.position.set(0, 0.16, -14.8);
    coldHubGroup.add(hubQuayBase);

    const hubQuayDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(19, 0.92, 10.5)),
      quayConcreteMat
    );
    hubQuayDeck.position.set(0, 0.78, -14.8);
    hubQuayDeck.castShadow = true;
    hubQuayDeck.receiveShadow = true;
    coldHubGroup.add(hubQuayDeck);

    const hubCurb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(19, 0.08, 0.18)),
      accentOrangeMat
    );
    hubCurb.position.set(0, 1.28, -9.62);
    coldHubGroup.add(hubCurb);

    const vaultBody = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(11.6, 3.2, 4.9)),
      warehouseMat
    );
    vaultBody.position.set(0, 2.84, -16.8);
    vaultBody.castShadow = true;
    vaultBody.receiveShadow = true;
    coldHubGroup.add(vaultBody);

    const vaultGlass = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(10.6, 0.55, 0.08)),
      bridgeGlassMat
    );
    vaultGlass.position.set(0, 3.75, -14.34);
    coldHubGroup.add(vaultGlass);

    const bayDoorGeo = trackGeo(new THREE.BoxGeometry(1.3, 1.55, 0.1));
    for (const bx of [-3.6, -1.2, 1.2, 3.6]) {
      const door = new THREE.Mesh(bayDoorGeo, darkSteelMat);
      door.position.set(bx, 2.02, -14.34);
      coldHubGroup.add(door);
    }

    const chillerGeo = trackGeo(new THREE.BoxGeometry(1.8, 0.55, 1.15));
    for (const cx of [-3.4, 0, 3.4]) {
      const chiller = new THREE.Mesh(chillerGeo, reeferUnitMat);
      chiller.position.set(cx, 4.7, -16.8);
      chiller.castShadow = true;
      coldHubGroup.add(chiller);
    }

    const vaultFascia = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(11.66, 0.18, 4.96)),
      accentOrangeMat
    );
    vaultFascia.position.set(0, 4.35, -16.8);
    coldHubGroup.add(vaultFascia);

    // Cold-Hub Open/Empty Berth Green Clearance Signal
    const coldHubTower = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.16, 0.22, 3.0, 8)),
      darkSteelMat
    );
    coldHubTower.position.set(-8.2, 2.7, -10.4);
    coldHubGroup.add(coldHubTower);

    const coldHubBeacon = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.34, 12, 10)),
      buoyGreenMat
    );
    coldHubBeacon.position.set(-8.2, 4.4, -10.4);
    coldHubGroup.add(coldHubBeacon);

    // Cold-Hub Gantry Crane ready for diverted reefers (over empty berth at z = -7.65)
    const coldHubCrane = buildGantryCrane(accentOrangeMat);
    coldHubCrane.group.position.set(1.2, 0, -7.8);
    coldHubGroup.add(coldHubCrane.group);

    // Intermodal Express Rail Viaduct (Cold Hub -> Destination Port)
    const railBed = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(54, 0.55, 2.2)),
      quayWaterlineMat
    );
    railBed.position.set(1, 0.96, -11.4);
    railBed.receiveShadow = true;
    coldHubGroup.add(railBed);

    const trackRailGeo = trackGeo(new THREE.BoxGeometry(54, 0.08, 0.09));
    for (const rz of [-11.0, -11.8]) {
      const rail = new THREE.Mesh(trackRailGeo, darkSteelMat);
      rail.position.set(1, 1.28, rz);
      coldHubGroup.add(rail);
    }

    // Animated Express Reefer Rail Shuttle
    const trainGroup = new THREE.Group();
    const locoBody = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.3, 1.1, 0.96)),
      hullNavyMat
    );
    locoBody.position.set(3.4, 1.88, 0);
    locoBody.castShadow = true;
    trainGroup.add(locoBody);

    const locoCabStripe = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(2.34, 0.22, 0.98)),
      accentOrangeMat
    );
    locoCabStripe.position.set(3.4, 2.1, 0);
    trainGroup.add(locoCabStripe);

    const railFlatGeo = trackGeo(new THREE.BoxGeometry(2.3, 0.2, 0.92));
    for (let ci = 0; ci < 3; ci++) {
      const cx = 0.8 - ci * 2.55;
      const flat = new THREE.Mesh(railFlatGeo, darkSteelMat);
      flat.position.set(cx, 1.44, 0);
      trainGroup.add(flat);

      const carBox = new THREE.Mesh(containerGeo, ci === 1 ? trackedContainerMat : whiteSteelMat);
      carBox.position.set(cx, 1.96, 0);
      carBox.castShadow = true;
      trainGroup.add(carBox);
    }
    trainGroup.position.set(4, 0, -11.4);
    coldHubGroup.add(trainGroup);
    scene.add(coldHubGroup);

    // 2C. DESTINATION PORT TERMINAL (East, x = +19.5) — 2 BERTHS: EAST DOCKED + WEST APPROACH
    const destGroup = new THREE.Group();
    destGroup.position.set(19.5, 0, 0);

    const destBase = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(24.0, 0.35, 9.6)),
      quayWaterlineMat
    );
    destBase.position.set(0, 0.16, -5.4);
    destGroup.add(destBase);

    const destDeck = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(24.0, 0.92, 9.6)),
      quayConcreteMat
    );
    destDeck.position.set(0, 0.78, -5.4);
    destDeck.castShadow = true;
    destDeck.receiveShadow = true;
    destGroup.add(destDeck);

    const destCurb = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(24.0, 0.08, 0.18)),
      slateMat
    );
    destCurb.position.set(0, 1.28, -0.7);
    destGroup.add(destCurb);

    // Destination Berth Congestion Status Signal Tower
    const destTower = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.18, 0.24, 3.2, 8)),
      darkSteelMat
    );
    destTower.position.set(-10.8, 2.8, -1.5);
    destGroup.add(destTower);

    const destBeacon = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.36, 12, 10)),
      destStatusBeaconMat
    );
    destBeacon.position.set(-10.8, 4.6, -1.5);
    destGroup.add(destBeacon);

    for (let i = 0; i < 8; i++) {
      const b = new THREE.Mesh(bollardGeo, darkSteelMat);
      b.position.set(-9.6 + i * 2.75, 1.38, -0.9);
      destGroup.add(b);
    }

    const destWarehouse = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(8.2, 2.6, 3.6)),
      warehouseMat
    );
    destWarehouse.position.set(5.2, 2.54, -7.2);
    destWarehouse.castShadow = true;
    destWarehouse.receiveShadow = true;
    destGroup.add(destWarehouse);

    const destFascia = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(8.24, 0.16, 3.64)),
      slateMat
    );
    destFascia.position.set(5.2, 3.76, -7.2);
    destGroup.add(destFascia);

    [-7.5, -4.8].forEach((rx, ri) => {
      [-6.8, -8.1].forEach((rz, zi) => {
        addReeferStack(destGroup, rx, 1.68, rz);
        if ((ri + zi) % 2 === 0) addReeferStack(destGroup, rx, 2.53, rz);
      });
    });

    // West Crane (x = 13.0 world) + East Crane (x = 25.0 world, actively working docked ship)
    const destCraneWest = buildGantryCrane(slateMat);
    destCraneWest.group.position.set(-6.5, 0, 1.2);
    destGroup.add(destCraneWest.group);

    const destCraneEast = buildGantryCrane(slateMat);
    destCraneEast.group.position.set(5.5, 0, 1.2);
    destGroup.add(destCraneEast.group);
    scene.add(destGroup);

    // 3. REAL MARITIME TRAFFIC: Ship ALREADY DOCKED at Destination East Berth + Waiting Queue Ships
    // A. Vessel ALREADY BERTHED at Destination Port East Berth (x = 25.2, spans 20.6..29.8 — clear of West Berth!)
    const dockedPortShip = buildContainerShip({
      hullMat: hullCharcoalMat,
      cargoMat: cargoSandMat,
      scale: 0.92,
    });
    dockedPortShip.root.position.set(25.2, 0, 1.35);
    dockedPortShip.root.rotation.y = Math.PI;
    scene.add(dockedPortShip.root);

    // B. Waiting Queue Ship #1 & #2 anchored outside Destination Port (shown only when congested!)
    const waitingShip1 = buildContainerShip({
      hullMat: hullTealMat,
      cargoMat: cargoSteelBlueMat,
      scale: 0.88,
    });
    waitingShip1.root.position.set(13.2, 0, 4.8);
    waitingShip1.root.rotation.y = 0.25;
    waitingShip1.root.visible = false;
    scene.add(waitingShip1.root);

    const waitingShip2 = buildContainerShip({
      hullMat: hullCharcoalMat,
      cargoMat: whiteSteelMat,
      scale: 0.84,
    });
    waitingShip2.root.position.set(21.4, 0, 8.2);
    waitingShip2.root.rotation.y = 0.5;
    waitingShip2.root.visible = false;
    scene.add(waitingShip2.root);

    // Harbor Pilot Tugboat patrolling outside Destination Port
    const tugGroup = new THREE.Group();
    const tugHull = new THREE.Mesh(
      trackGeo(createVesselHullGeometry(3.2, 1.2, 0.52)),
      hullOxideMat
    );
    tugHull.castShadow = true;
    tugGroup.add(tugHull);
    const tugWheelhouse = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.05, 0.88, 0.88)),
      whiteSteelMat
    );
    tugWheelhouse.position.set(-0.28, 0.92, 0);
    tugWheelhouse.castShadow = true;
    tugGroup.add(tugWheelhouse);
    const tugRoof = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.14, 0.14, 0.94)),
      hullNavyMat
    );
    tugRoof.position.set(-0.28, 1.4, 0);
    tugGroup.add(tugRoof);
    tugGroup.position.set(10.8, 0.05, 3.6);
    tugGroup.rotation.y = Math.PI * 0.72;
    scene.add(tugGroup);

    // 4. OPEN-SEA APPROACH + MID-SEA DECISION GATE + BRANCHING SEA LANES
    // The hero ship enters FROM OPEN SEA (South-West), reaches the Mid-Sea Decision Buoy at (-4.2, 7.6),
    // and EITHER continues east to Destination Port OR turns mid-sea northward to the Backup Cold Hub!
    const sharedApproachCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-23.5, 0.08, 13.8),
      new THREE.Vector3(-13.8, 0.08, 10.6),
      new THREE.Vector3(-4.2, 0.08, 7.6),
    ]);

    const primaryFullCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-23.5, 0.08, 13.8),
      new THREE.Vector3(-13.8, 0.08, 10.6),
      new THREE.Vector3(-4.2, 0.08, 7.6), // Mid-sea decision buoy
      new THREE.Vector3(3.4, 0.08, 5.4),
      new THREE.Vector3(8.4, 0.08, 2.2),
      new THREE.Vector3(13.0, 0.08, 1.35), // Open West Berth at Destination Port (clear of East docked ship)
    ]);

    const midSeaDiversionCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-23.5, 0.08, 13.8),
      new THREE.Vector3(-13.8, 0.08, 10.6),
      new THREE.Vector3(-4.2, 0.08, 7.6), // Mid-sea decision buoy — turns away from waiting ships HERE!
      new THREE.Vector3(-6.4, 0.08, 1.4),
      new THREE.Vector3(-6.2, 0.08, -5.2),
      new THREE.Vector3(-2.6, 0.08, -7.65),
      new THREE.Vector3(1.2, 0.08, -7.65), // Docks cleanly parallel alongside the EMPTY Cold-Hub quay
    ]);

    const primaryBranchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-4.2, 0.08, 7.6),
      new THREE.Vector3(3.4, 0.08, 5.4),
      new THREE.Vector3(8.4, 0.08, 2.2),
      new THREE.Vector3(13.0, 0.08, 1.35),
    ]);

    const divertBranchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-4.2, 0.08, 7.6),
      new THREE.Vector3(-6.4, 0.08, 1.4),
      new THREE.Vector3(-6.2, 0.08, -5.2),
      new THREE.Vector3(-2.6, 0.08, -7.65),
      new THREE.Vector3(1.2, 0.08, -7.65),
    ]);

    const approachTube = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(sharedApproachCurve, 28, 0.14, 6, false)),
      approachLaneMat
    );
    scene.add(approachTube);

    const primaryBranchTube = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(primaryBranchCurve, 32, 0.14, 6, false)),
      primaryLaneMat
    );
    scene.add(primaryBranchTube);

    const divertBranchTube = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(divertBranchCurve, 32, 0.14, 6, false)),
      divertLaneMat
    );
    scene.add(divertBranchTube);

    const divertLabelAnchor = divertBranchCurve.getPointAt(0.42);
    divertLabelAnchor.y = 0.85;
    const primaryLabelAnchor = primaryBranchCurve.getPointAt(0.5);
    primaryLabelAnchor.y = 0.85;

    // Mid-Sea Decision Fairway Ring & Buoy at (-4.2, 7.6) where course changes at sea
    const decisionGroup = new THREE.Group();
    const decisionRing = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(1.15, 1.48, 28)),
      decisionRingMat
    );
    decisionRing.rotation.x = -Math.PI / 2;
    decisionRing.position.y = 0.09;
    decisionGroup.add(decisionRing);

    const decisionBuoyBase = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.32, 0.4, 0.34, 10)),
      darkSteelMat
    );
    decisionBuoyBase.position.set(0, 0.12, 1.85);
    decisionGroup.add(decisionBuoyBase);

    const decisionBuoyMast = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.08, 0.14, 1.25, 8)),
      whiteSteelMat
    );
    decisionBuoyMast.position.set(0, 0.85, 1.85);
    decisionGroup.add(decisionBuoyMast);

    const decisionBuoyTop = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.22, 10, 8)),
      accentOrangeMat
    );
    decisionBuoyTop.position.set(0, 1.52, 1.85);
    decisionGroup.add(decisionBuoyTop);
    decisionGroup.position.set(-4.2, 0, 7.6);
    scene.add(decisionGroup);

    // Animated directional chevrons flowing along active route (InstancedMesh)
    const waypointCount = 12;
    const waypointGeo = trackGeo(new THREE.ConeGeometry(0.24, 0.56, 3));
    waypointGeo.rotateX(Math.PI / 2);
    const waypointMesh = new THREE.InstancedMesh(waypointGeo, accentOrangeMat, waypointCount);
    waypointMesh.frustumCulled = false;
    scene.add(waypointMesh);

    // Channel Marker Buoys
    const buoyCoords: [number, number, boolean][] = [
      [-17.2, 13.4, true],
      [-10.6, 8.2, false],
      [2.6, 7.4, true],
      [8.5, 4.6, false],
      [-4.0, 0.2, true],
      [1.8, -3.5, false],
    ];
    const buoyGroups: { g: THREE.Group; phase: number }[] = [];
    const buoyBaseGeo = trackGeo(new THREE.CylinderGeometry(0.26, 0.32, 0.26, 10));
    const buoyTopGeo = trackGeo(new THREE.ConeGeometry(0.16, 0.6, 8));
    buoyCoords.forEach(([bx, bz, isRed], idx) => {
      const bg = new THREE.Group();
      const floatBase = new THREE.Mesh(buoyBaseGeo, darkSteelMat);
      floatBase.position.y = 0.08;
      bg.add(floatBase);
      const spire = new THREE.Mesh(buoyTopGeo, isRed ? accentOrangeMat : buoyGreenMat);
      spire.position.y = 0.46;
      spire.castShadow = true;
      bg.add(spire);
      bg.position.set(bx, 0, bz);
      scene.add(bg);
      buoyGroups.push({ g: bg, phase: idx * 1.1 });
    });

    // 5. HERO TRACKED REEFER VESSEL (Your Monitored Cold-Chain Ship)
    const heroShip = buildContainerShip({
      hullMat: hullNavyMat,
      cargoMat: whiteSteelMat,
      isHero: true,
      scale: 1.0,
    });

    // Stern wake rings behind hero vessel
    const wakeGeo = trackGeo(new THREE.RingGeometry(0.45, 0.7, 16));
    wakeGeo.rotateX(-Math.PI / 2);
    const wakeMeshes: THREE.Mesh[] = [];
    for (let wi = 0; wi < 4; wi++) {
      const wMesh = new THREE.Mesh(wakeGeo, wakeMat);
      wMesh.position.set(-5.2 - wi * 1.3, 0.05, 0);
      wMesh.scale.setScalar(0.8 + wi * 0.35);
      heroShip.root.add(wMesh);
      wakeMeshes.push(wMesh);
    }
    scene.add(heroShip.root);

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
    let hudSyncAccum = 0;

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

      if (stateRef.current.manualProgressOverride !== null) {
        stateRef.current.voyageProgress = stateRef.current.manualProgressOverride;
        stateRef.current.manualProgressOverride = null;
      }

      const congested = stateRef.current.portDelayHours >= 4 || stateRef.current.isRerouted;
      const heavyQueue = stateRef.current.portDelayHours >= 7 || stateRef.current.isRerouted;

      if (stateRef.current.isPlaying) {
        elapsed += dt;
        if (!stateRef.current.isEmergency) {
          const rate = 0.052 * stateRef.current.speedMultiplier;
          stateRef.current.voyageProgress = (stateRef.current.voyageProgress + dt * rate) % 1;
        }

        heroShip.radar.rotation.y += dt * 1.6;
        dockedPortShip.radar.rotation.y += dt * 0.9;
        waitingShip1.radar.rotation.y += dt * 1.1;
        waitingShip2.radar.rotation.y += dt * 1.0;
        rippleBump.offset.x = (elapsed * 0.015) % 1;

        // Sea swell on all vessels
        heroShip.hullAnchor.position.y = Math.sin(elapsed * 1.25) * 0.045;
        heroShip.hullAnchor.rotation.z = Math.sin(elapsed * 0.9) * 0.009;
        heroShip.hullAnchor.rotation.x = Math.cos(elapsed * 1.0) * 0.007;

        dockedPortShip.hullAnchor.position.y = Math.sin(elapsed * 1.0 + 0.7) * 0.025;
        waitingShip1.hullAnchor.position.y = Math.sin(elapsed * 1.3 + 1.8) * 0.045;
        waitingShip1.hullAnchor.rotation.z = Math.sin(elapsed * 0.8 + 1.2) * 0.012;
        waitingShip2.hullAnchor.position.y = Math.sin(elapsed * 1.2 + 3.1) * 0.048;
        waitingShip2.hullAnchor.rotation.z = Math.cos(elapsed * 0.85 + 2.4) * 0.012;

        tugGroup.position.y = 0.04 + Math.sin(elapsed * 1.45) * 0.035;
        tugGroup.rotation.z = Math.sin(elapsed * 1.1) * 0.014;

        for (let i = 0; i < buoyGroups.length; i++) {
          const b = buoyGroups[i];
          b.g.position.y = Math.sin(elapsed * 1.6 + b.phase) * 0.05;
          b.g.rotation.z = Math.sin(elapsed * 1.1 + b.phase) * 0.05;
        }
        decisionGroup.position.y = Math.sin(elapsed * 1.4) * 0.03;

        // Express Reefer Rail Shuttle runs smoothly between Cold Hub & Destination
        trainGroup.position.x = 6.5 + Math.sin(elapsed * 0.34) * 11.5;

        // Cranes animate unloading the docked port ship & standby hoists
        destCraneEast.trolley.position.z = 1.0 + Math.sin(elapsed * 0.85) * 0.65;
        destCraneWest.trolley.position.z = 0.9 + Math.cos(elapsed * 0.55) * 0.45;
        coldHubCrane.trolley.position.z = 1.0 + Math.sin(elapsed * 0.7 + 1.2) * 0.5;
        originCrane.trolley.position.z =
          stateRef.current.isEmergency ? 1.45 : 0.7 + Math.sin(elapsed * 0.5) * 0.4;
      }

      // Show waiting anchorage ships ONLY when Destination Port is backed up;
      // when diverting, they visibly block the Destination West approach while our ship steers to the empty Cold Hub.
      waitingShip1.root.visible = congested;
      waitingShip2.root.visible = heavyQueue;

      if (congested) {
        waitingShip1.root.position.set(
          stateRef.current.isRerouted ? 13.2 : 22.8,
          0,
          stateRef.current.isRerouted ? 4.8 : 7.4
        );
        waitingShip1.root.rotation.y = 0.28 + Math.sin(elapsed * 0.3) * 0.04;
      }
      if (heavyQueue) {
        waitingShip2.root.position.set(21.4, 0, 8.2);
        waitingShip2.root.rotation.y = 0.52 + Math.cos(elapsed * 0.25) * 0.04;
      }

      // Position & orient hero vessel:
      // - Emergency: plugged into 440V shore power at Origin Quay
      // - Normal / Rerouted: sails in from open sea and branches AT SEA at the Decision Gate
      const smoothShip = 1 - Math.exp(-5.0 * dt);
      const activeCurve = stateRef.current.isRerouted ? midSeaDiversionCurve : primaryFullCurve;

      if (stateRef.current.isEmergency) {
        _shipPos.set(-19.5, 0.05, 0.8);
        heroShip.root.position.lerp(_shipPos, smoothShip);
        let diff = 0 - heroShip.root.rotation.y;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        heroShip.root.rotation.y += diff * smoothShip;
        _shipTangent.set(1, 0, 0);
      } else {
        const u = THREE.MathUtils.clamp(stateRef.current.voyageProgress, 0.005, 0.995);
        activeCurve.getPointAt(u, _shipPos);
        activeCurve.getTangentAt(u, _shipTangent);
        heroShip.root.position.lerp(_shipPos, smoothShip);
        const targetYaw = Math.atan2(-_shipTangent.z, _shipTangent.x);
        let angleDiff = targetYaw - heroShip.root.rotation.y;
        while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
        while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
        heroShip.root.rotation.y += angleDiff * smoothShip;
      }

      // Stern wake rings
      const moving = stateRef.current.isPlaying && !stateRef.current.isEmergency;
      wakeMat.opacity = THREE.MathUtils.lerp(wakeMat.opacity, moving ? 0.36 : 0.0, 1 - Math.exp(-4 * dt));
      for (let wi = 0; wi < wakeMeshes.length; wi++) {
        const phase = (elapsed * 1.3 + wi * 0.25) % 1;
        wakeMeshes[wi].position.x = -5.0 - phase * 4.5;
        wakeMeshes[wi].scale.setScalar(0.72 + phase * 1.2);
      }

      // Animated directional route chevrons along active sea path
      for (let i = 0; i < waypointCount; i++) {
        const wu = (i / waypointCount + elapsed * 0.07) % 1;
        activeCurve.getPointAt(wu, _markerPos);
        activeCurve.getTangentAt(wu, _shipTangent);
        const wyaw = Math.atan2(_shipTangent.x, _shipTangent.z);
        _markerEuler.set(0, wyaw, 0);
        _markerQuat.setFromEuler(_markerEuler);
        const s = stateRef.current.isEmergency ? 0.001 : 0.72 + Math.sin(elapsed * 2.4 + i) * 0.14;
        _markerScale.set(s, s, s);
        _markerPos.y = 0.16;
        _dummyMatrix.compose(_markerPos, _markerQuat, _markerScale);
        waypointMesh.setMatrixAt(i, _dummyMatrix);
      }
      waypointMesh.instanceMatrix.needsUpdate = true;

      // Dynamic status colors across container, lanes, and port beacons
      const isDivertOrEmergency = stateRef.current.isRerouted || stateRef.current.isEmergency;
      _containerTargetColor.setHex(isDivertOrEmergency ? 0xc84b1f : 0x2d5a6e);
      trackedContainerMat.color.lerp(_containerTargetColor, 1 - Math.exp(-5 * dt));

      _primaryLaneTargetColor.setHex(stateRef.current.isRerouted ? 0x62737e : 0x2d5a6e);
      primaryLaneMat.color.lerp(_primaryLaneTargetColor, 1 - Math.exp(-4 * dt));
      primaryLaneMat.opacity = THREE.MathUtils.lerp(
        primaryLaneMat.opacity,
        stateRef.current.isRerouted ? 0.22 : 0.78,
        1 - Math.exp(-4 * dt)
      );

      _divertLaneTargetColor.setHex(0xc84b1f);
      divertLaneMat.color.lerp(_divertLaneTargetColor, 1 - Math.exp(-4 * dt));
      divertLaneMat.opacity = THREE.MathUtils.lerp(
        divertLaneMat.opacity,
        stateRef.current.isRerouted ? 0.88 : 0.24,
        1 - Math.exp(-4 * dt)
      );

      _destBeaconTargetColor.setHex(congested ? 0xc84b1f : 0x2d5a6e);
      destStatusBeaconMat.color.lerp(_destBeaconTargetColor, 1 - Math.exp(-5 * dt));
      destStatusBeaconMat.emissive.copy(destStatusBeaconMat.color);
      destStatusBeaconMat.emissiveIntensity = congested ? 1.1 : 0.3;

      shoreBeaconMat.color.setHex(stateRef.current.isEmergency ? 0xc84b1f : 0x2d5a6e);
      shoreBeaconMat.emissive.setHex(stateRef.current.isEmergency ? 0xc84b1f : 0x2d5a6e);
      shoreBeaconMat.emissiveIntensity = stateRef.current.isEmergency ? 1.15 : 0.25;

      // Smooth camera transition or dynamic ship-follow chase cam
      if (stateRef.current.cameraPreset === 'follow' && stateRef.current.transitionActive) {
        _followOffset.set(-9.8, 7.8, 12.6);
        _targetPos.copy(heroShip.root.position).add(_followOffset);
        _targetLook.copy(heroShip.root.position);
        _targetLook.y = 1.6;
        const camFactor = 1 - Math.exp(-4.2 * dt);
        camera.position.lerp(_targetPos, camFactor);
        controls.target.lerp(_targetLook, camFactor);
      } else if (stateRef.current.transitionActive && stateRef.current.cameraPreset !== 'follow') {
        const preset = STATIC_CAMERA_PRESETS[stateRef.current.cameraPreset];
        _targetPos.set(...preset.pos);
        _targetLook.set(...preset.target);
        const camFactor = 1 - Math.exp(-4.8 * dt);
        camera.position.lerp(_targetPos, camFactor);
        controls.target.lerp(_targetLook, camFactor);
        if (
          camera.position.distanceToSquared(_targetPos) < 0.004 &&
          controls.target.distanceToSquared(_targetLook) < 0.004
        ) {
          stateRef.current.transitionActive = false;
        }
      }

      hudSyncAccum += dt;
      if (hudSyncAccum >= 0.12) {
        hudSyncAccum = 0;
        setVoyageProgress(stateRef.current.voyageProgress);
      }

      controls.update();
      renderer.render(scene, camera);

      const projectRouteTag = (el: HTMLDivElement | null, worldAnchor: THREE.Vector3) => {
        if (!el) return;
        _projVec.copy(worldAnchor).project(camera);
        const nx = (_projVec.x + 1) * 0.5;
        const ny = (1 - _projVec.y) * 0.5;
        const inView =
          _projVec.z < 1 && nx > 0.08 && nx < 0.92 && ny > 0.16 && ny < 0.74;
        if (!inView) {
          el.style.opacity = '0';
          return;
        }
        el.style.opacity = '1';
        el.style.transform = `translate3d(${(nx * lastW).toFixed(1)}px, ${(ny * lastH).toFixed(1)}px, 0) translate(-50%, -50%)`;
      };

      projectRouteTag(divertLabelRef.current, divertLabelAnchor);
      projectRouteTag(primaryLabelRef.current, primaryLabelAnchor);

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
        coastTerrainMat,
        mossHillMat,
        quayConcreteMat,
        quayWaterlineMat,
        warehouseMat,
        hullNavyMat,
        hullCharcoalMat,
        hullTealMat,
        hullOxideMat,
        whiteSteelMat,
        cargoSandMat,
        cargoSteelBlueMat,
        reeferUnitMat,
        craneSteelMat,
        slateMat,
        accentOrangeMat,
        darkSteelMat,
        bridgeGlassMat,
        trackedContainerMat,
        primaryLaneMat,
        divertLaneMat,
        approachLaneMat,
        wakeMat,
        shoreBeaconMat,
        destStatusBeaconMat,
        buoyGreenMat,
        decisionRingMat,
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

  const queuedShipsCount =
    portDelayHours >= 7 || isRerouted ? 2 : portDelayHours >= 4 ? 1 : 0;

  const legPhaseLabel = isEmergency
    ? `440V Shore-Power Hold · ${originPort.split(' ')[0]}`
    : voyageProgress < 0.42
      ? 'At Sea · Inbound Channel'
      : isRerouted
        ? voyageProgress > 0.85
          ? `Docking Cold Hub · ${backupName.split(' ')[0]}`
          : `Diverting at Sea → ${backupName.split(' ')[0]}`
        : voyageProgress > 0.85
          ? `Berthing · ${destinationPort.split(' ')[0]}`
          : `Approaching · ${destinationPort.split(' ')[0]}`;

  const handleScrub = (val: number) => {
    stateRef.current.manualProgressOverride = val;
    setVoyageProgress(val);
  };

  return (
    <div
      data-testid="port-3d-stage"
      data-mode={isEmergency ? 'emergency' : isRerouted ? 'rerouted' : 'primary'}
      className="relative h-full min-h-[430px] w-full overflow-hidden rounded-xl border border-[#DAD8D1] bg-[#E3E7EA]"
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
          aria-label={`Interactive 3D sea corridor map showing ${carrierName} and port traffic`}
          className="absolute inset-0 cursor-grab active:cursor-grabbing"
        />
      )}

      {/* Top-left container & live at-sea decision phase */}
      <div className="pointer-events-none absolute top-4 left-4 rounded-md bg-[#F5F4F0]/95 px-3 py-1.5 text-xs text-[#14191E] border border-[#D8D6CE]">
        <span className="font-mono font-semibold tabular-nums">{containerCode}</span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span>{tempBand}</span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span className={`font-medium ${isRerouted || isEmergency ? 'text-[#C84B1F]' : 'text-[#2D4F5E]'}`}>
          {legPhaseLabel}
        </span>
      </div>

      {/* Top-right corridor, berth & destination anchorage queue readout */}
      <div className="pointer-events-none absolute top-4 right-4 hidden sm:block rounded-md bg-[#F5F4F0]/95 px-3 py-1.5 text-xs text-[#4C535A] border border-[#D8D6CE]">
        <span>{corridorName}</span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span className={`font-medium ${queuedShipsCount > 0 ? 'text-[#C84B1F]' : 'text-[#2D4F5E]'}`}>
          {queuedShipsCount > 0 ? `1 berthed + ${queuedShipsCount} queued` : '1 berthed · lane clear'}
        </span>
        <span className="mx-1.5 text-[#8A8C8E]" aria-hidden="true">·</span>
        <span className="font-mono tabular-nums">{etaLabel}</span>
      </div>

      {/* Projected on-map labels directly over the orange diversion lane & slate primary lane */}
      {!webglFailed && (
        <>
          <div
            ref={divertLabelRef}
            data-testid="diversion-route-label"
            style={{ opacity: 0 }}
            className={`pointer-events-none absolute top-0 left-0 will-change-transform rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-opacity duration-150 ${
              isRerouted
                ? 'bg-[#C84B1F] text-[#FAF9F6] border border-[#A63D17] shadow-sm'
                : 'bg-[#F5F4F0]/95 text-[#9A3815] border border-[#C84B1F]/45'
            }`}
          >
            <span className="inline-block mr-1.5 h-0.5 w-2.5 align-middle rounded-full bg-current" aria-hidden="true" />
            {isRerouted ? `Diversion active → ${backupName}` : `Diversion route → ${backupName.split(' ')[0]}`}
          </div>

          <div
            ref={primaryLabelRef}
            data-testid="primary-route-label"
            style={{ opacity: 0 }}
            className={`pointer-events-none absolute top-0 left-0 will-change-transform rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-opacity duration-150 ${
              !isRerouted && !isEmergency
                ? 'bg-[#F5F4F0]/95 text-[#2D4F5E] border border-[#2D4F5E]/40'
                : 'bg-[#F5F4F0]/90 text-[#60676E] border border-[#D4D2CA]'
            }`}
          >
            <span className="inline-block mr-1.5 h-0.5 w-2.5 align-middle rounded-full bg-[#2D5A6E]" aria-hidden="true" />
            Primary route → {destinationPort.split(' ')[0]}
          </div>
        </>
      )}

      {/* Unified bottom-center navigation & voyage control dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[620px] rounded-lg bg-[#F5F4F0]/95 p-2 border border-[#D4D2CA] shadow-sm space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[#50575E]">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-0.5 w-3.5 rounded-full bg-[#2D5A6E]" aria-hidden="true" />
              <span>Primary sea lane</span>
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-0.5 w-3.5 rounded-full bg-[#C84B1F]" aria-hidden="true" />
              <span className={isRerouted ? 'font-semibold text-[#C84B1F]' : ''}>
                Diversion → {backupName.split(' ')[0]}
              </span>
            </span>
          </div>
          <span className="hidden sm:inline text-[#697077] whitespace-nowrap">
            Drag to orbit
          </span>
        </div>

        <div className="flex items-center gap-2 px-1">
          <span className="text-[11px] font-medium text-[#50575E] whitespace-nowrap shrink-0">
            Open Sea
          </span>
          <input
            type="range"
            min={0.02}
            max={0.98}
            step={0.01}
            value={voyageProgress}
            onChange={(e) => handleScrub(Number(e.target.value))}
            aria-label="Vessel position from open sea through mid-sea decision gate"
            className="h-1.5 w-full cursor-pointer accent-[#C84B1F]"
          />
          <span className="text-[11px] font-medium text-[#50575E] whitespace-nowrap shrink-0">
            {isEmergency
              ? '440V Hold'
              : (isRerouted ? backupName : destinationPort).split(' ')[0]}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1">
          <div className="flex items-center gap-1 overflow-x-auto">
            <span className="hidden sm:inline px-1 text-[11px] text-[#697077] whitespace-nowrap shrink-0">
              Camera:
            </span>
            {(
              [
                { id: 'map', label: 'Sea Map' },
                { id: 'follow', label: 'Follow Ship' },
                { id: 'dest', label: 'Dest Queue' },
                { id: 'coldhub', label: 'Cold Hub' },
                { id: 'origin', label: '440V Quay' },
              ] as const
            ).map((view) => (
              <button
                key={view.id}
                type="button"
                onClick={() => setCameraPreset(view.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  cameraPreset === view.id
                    ? 'bg-[#14191E] text-[#F5F4F0]'
                    : 'text-[#50575E] hover:text-[#14191E]'
                }`}
              >
                {view.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setSpeedMultiplier((prev) => (prev === 1 ? 2 : 1))}
              className="px-2 py-1 font-mono text-[11px] font-medium tabular-nums rounded-md text-[#50575E] hover:text-[#14191E] hover:bg-[#E7E5DE] transition-colors whitespace-nowrap shrink-0"
              aria-label="Toggle voyage speed"
            >
              {speedMultiplier}x
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((prev) => !prev)}
              className="px-2.5 py-1 text-xs font-medium rounded-md bg-[#E7E5DE] text-[#14191E] hover:bg-[#DCD9D0] transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? 'Pause' : 'Sail'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
