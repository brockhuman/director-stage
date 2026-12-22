import * as THREE from 'three';
import { useDirectorStore } from '../state/store';
import type { AutomationLaneId, SelectedEntity } from '../types/scene';
import {
  ASPECT_RATIOS,
  SENSOR_GATES,
  focalLengthToVerticalFovDeg,
  getActorCenterY,
} from '../engine/optics';
import { buildDollyCurve, evaluateCameraRig } from '../engine/rigs';
import {
  LIGHT_TEMP_HEX,
  buildCinemaCameraGizmoGroup,
  buildFloorGridGroup,
  buildLightFixtureGroup,
  buildPropGroup,
  buildRoomGroup,
  setLayerRecursive,
  type CameraRigGizmoBundle,
  type RoomGroupBundle,
} from '../engine/props';
import {
  applyPoseToActorRig,
  buildArticulatedActorGroup,
  getRestPoseFrame,
  type ArticulatedActorRig,
} from '../engine/actorRig';
import { evaluateActorPoseAtTime } from '../engine/actorMotion';
import { getSmoothedLiveActorPose } from '../engine/livePoseRegistry';
import {
  appendCameraCaptureSample,
  evaluateSequenceAtTime,
} from '../engine/cameraClips';
import { stageAudioEngine } from '../engine/audioEngine';
import { createDofShaderMaterial } from './dofShader';
import { safeFileStem } from '../export/exportGlb';

type DragTarget =
  | { kind: 'camera'; lanes: AutomationLaneId[] }
  | { kind: 'aim'; lanes: AutomationLaneId[] }
  | { kind: 'light'; id: string }
  | { kind: 'actor'; id: string }
  | { kind: 'prop'; id: string }
  | { kind: 'dollyPin'; index: number };

interface LightSceneEntry {
  sig: string;
  fixture: THREE.Group;
  light: THREE.PointLight | THREE.SpotLight;
  spotTarget?: THREE.Object3D;
}

const WALL_NORMALS = {
  north: { center: new THREE.Vector3(0, 7, -15), normal: new THREE.Vector3(0, 0, 1) },
  south: { center: new THREE.Vector3(0, 7, 15), normal: new THREE.Vector3(0, 0, -1) },
  west: { center: new THREE.Vector3(-15, 7, 0), normal: new THREE.Vector3(1, 0, 0) },
  east: { center: new THREE.Vector3(15, 7, 0), normal: new THREE.Vector3(-1, 0, 0) },
};

export class StageViewportEngine {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;

  private dioramaCam: THREE.PerspectiveCamera;
  private cinemaCam: THREE.PerspectiveCamera;

  private roomBundle: RoomGroupBundle;
  private hemiLight: THREE.HemisphereLight;
  private fillDirLight: THREE.DirectionalLight;
  private lightEntries = new Map<string, LightSceneEntry>();
  private cameraGizmo: CameraRigGizmoBundle;
  private aimReticle: THREE.Group;
  private selectionRing: THREE.Mesh;
  private dollyGroup: THREE.Group;
  private dollyPins: THREE.Mesh[] = [];
  private craneArmGroup: THREE.Group;

  private actorMeshes = new Map<string, { sig: string; rig: ArticulatedActorRig }>();
  private propMeshes = new Map<string, { sig: string; group: THREE.Group }>();
  private dollySig = '';
  private liveHeadWorldTemp = new THREE.Vector3();

  // Pass 2 DoF pipeline
  private cinemaRT: THREE.WebGLRenderTarget | null = null;
  private rtWidth = 0;
  private rtHeight = 0;
  private dofScene: THREE.Scene;
  private dofCam: THREE.OrthographicCamera;
  private dofMat: THREE.ShaderMaterial;

  // Diorama orbit state
  private orbitTarget = new THREE.Vector3(0, 2.8, -0.5);
  private orbitSpherical = new THREE.Spherical(34, Math.PI * 0.34, Math.PI * 0.16);
  private isOrbiting = false;
  private isPanning = false;
  private spaceDown = false;
  private lastPointer = { x: 0, y: 0 };

  // Direct stage dragging
  private activeDrag: DragTarget | null = null;
  private dragPlane = new THREE.Plane();
  private dragOffset = new THREE.Vector3();
  private dragStartY = 0;
  private dragVertical = false;
  private raycaster = new THREE.Raycaster();

  private splitRatio = 0.5;
  private rafId = 0;
  private lastFrameMs = performance.now();
  private wasPlaying = false;
  private lastAudioSyncT = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x16181c);

    // Balanced studio clay lighting (Layer 0) — controlled by House Lights Dimmer
    this.hemiLight = new THREE.HemisphereLight(0xf7f2ea, 0x6f675e, 1.0);
    this.scene.add(this.hemiLight);

    this.fillDirLight = new THREE.DirectionalLight(0xeef2f7, 0.38);
    this.fillDirLight.position.set(-10, 11, -8);
    this.scene.add(this.fillDirLight);

    // 30x30x14 Room
    this.roomBundle = buildRoomGroup();
    this.scene.add(this.roomBundle.group);

    // Layer 1 Diorama helpers
    this.scene.add(buildFloorGridGroup());

    this.cameraGizmo = buildCinemaCameraGizmoGroup();
    this.scene.add(this.cameraGizmo.group);

    this.aimReticle = this.buildAimReticle();
    this.scene.add(this.aimReticle);

    this.selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.15, 32),
      new THREE.MeshBasicMaterial({
        color: 0xf59e0b,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.9,
      })
    );
    this.selectionRing.rotation.x = -Math.PI / 2;
    this.selectionRing.position.y = 0.05;
    this.selectionRing.visible = false;
    this.selectionRing.layers.set(1);
    this.scene.add(this.selectionRing);

    this.dollyGroup = new THREE.Group();
    this.dollyGroup.name = 'DollyTrack_Gizmo';
    this.scene.add(this.dollyGroup);

    this.craneArmGroup = this.buildCraneGizmo();
    this.scene.add(this.craneArmGroup);

    // Cameras
    this.dioramaCam = new THREE.PerspectiveCamera(45, 1, 0.5, 220);
    this.dioramaCam.layers.enable(0);
    this.dioramaCam.layers.enable(1);
    this.updateDioramaCameraTransform();

    this.cinemaCam = new THREE.PerspectiveCamera(37, 16 / 9, 0.25, 120);
    this.cinemaCam.layers.set(0);

    // DoF fullscreen post pass
    this.dofScene = new THREE.Scene();
    this.dofCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.dofMat = createDofShaderMaterial();
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.dofMat);
    this.dofScene.add(quad);

    this.attachEvents();
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    this.resize();
    this.loop();
  }

  private buildAimReticle(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'AimTarget_Reticle';
    g.userData = { entityKind: 'aim' };

    const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), mat);
    core.userData = { entityKind: 'aim' };
    g.add(core);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.04, 8, 24),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.75 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.userData = { entityKind: 'aim' };
    g.add(ring);

    // Vertical drop line to floor
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, -1, 0),
    ]);
    const drop = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.45 })
    );
    drop.name = 'Aim_DropLine';
    drop.raycast = () => {};
    g.add(drop);

    setLayerRecursive(g, 1);
    return g;
  }

  private buildCraneGizmo(): THREE.Group {
    const g = new THREE.Group();
    g.name = 'Crane_Gizmo';
    const mat = new THREE.MeshStandardMaterial({ color: 0x525866, roughness: 0.65 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 0.4, 14), mat);
    base.name = 'Crane_Base';
    base.position.y = 0.2;
    g.add(base);

    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 2.0, 10), mat);
    post.name = 'Crane_Post';
    post.position.y = 1.0;
    g.add(post);

    const armGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 2, 0),
      new THREE.Vector3(0, 5, 5),
    ]);
    const armLine = new THREE.Line(
      armGeo,
      new THREE.LineBasicMaterial({ color: 0xf59e0b })
    );
    armLine.name = 'Crane_ArmLine';
    g.add(armLine);

    g.visible = false;
    setLayerRecursive(g, 1);
    return g;
  }

  public setSplitRatio(ratio: number): void {
    this.splitRatio = Math.max(0.25, Math.min(0.75, ratio));
  }

  public resize(): void {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const w = Math.max(1, parent.clientWidth);
    const h = Math.max(1, parent.clientHeight);
    this.renderer.setSize(w, h, false);
  }

  private ensureCinemaRenderTarget(pixelW: number, pixelH: number): void {
    const w = Math.max(16, Math.round(pixelW));
    const h = Math.max(16, Math.round(pixelH));
    if (this.cinemaRT && this.rtWidth === w && this.rtHeight === h) return;

    if (this.cinemaRT) {
      this.cinemaRT.depthTexture?.dispose();
      this.cinemaRT.dispose();
    }

    const depthTexture = new THREE.DepthTexture(w, h);
    depthTexture.format = THREE.DepthFormat;
    depthTexture.type = THREE.UnsignedIntType;

    this.cinemaRT = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: true,
      depthTexture,
    });
    this.rtWidth = w;
    this.rtHeight = h;
  }

  private updateDioramaCameraTransform(): void {
    const pos = new THREE.Vector3().setFromSpherical(this.orbitSpherical).add(this.orbitTarget);
    this.dioramaCam.position.copy(pos);
    this.dioramaCam.lookAt(this.orbitTarget);
  }

  private syncSceneWithStore(displayDtSec = 1 / 60): void {
    const state = useDirectorStore.getState();

    // Sync Actors (articulated matte-clay rigs + live mocap or timeline playback)
    const activeActorIds = new Set<string>();
    state.actors.forEach((actor, idx) => {
      activeActorIds.add(actor.id);
      const sig = `${actor.label}:${actor.color}:${actor.handProp ?? 'none'}:${idx}`;
      const existing = this.actorMeshes.get(actor.id);
      if (!existing || existing.sig !== sig) {
        if (existing) this.scene.remove(existing.rig.group);
        const rig = buildArticulatedActorGroup(actor, idx);
        this.scene.add(rig.group);
        this.actorMeshes.set(actor.id, { sig, rig });
      }
      const entry = this.actorMeshes.get(actor.id)!;
      entry.rig.group.position.set(actor.position.x, actor.position.y, actor.position.z);
      entry.rig.group.rotation.y = actor.rotationY;

      const livePose = getSmoothedLiveActorPose(actor.id, displayDtSec);
      const poseFrame =
        livePose ??
        (actor.motionClip && actor.motionClip.frames.length > 0
          ? evaluateActorPoseAtTime(actor, state.timeline.currentTime)
          : getRestPoseFrame(actor.pose, state.timeline.currentTime));
      applyPoseToActorRig(entry.rig, poseFrame);
    });
    for (const [id, entry] of this.actorMeshes) {
      if (!activeActorIds.has(id)) {
        this.scene.remove(entry.rig.group);
        this.actorMeshes.delete(id);
      }
    }

    // Resolve live locked actor head position (so Subject Lock smoothly tracks crouching/moving actors)
    const effectiveRig = this.resolveEffectiveRig(state.rig);

    // Sync House Lights / Ambient Dimmer
    this.hemiLight.intensity = state.houseLightIntensity * 1.15;
    this.fillDirLight.intensity = state.houseLightIntensity * 0.45;

    // Determine auto-aim point for Key Lights (locked subject or room center)
    const lockedActor = state.rig.lockedActorId
      ? state.actors.find((a) => a.id === state.rig.lockedActorId)
      : null;
    const keyAimX = lockedActor ? lockedActor.position.x : 0;
    const keyAimY = lockedActor ? getActorCenterY(lockedActor) : 3.2;
    const keyAimZ = lockedActor ? lockedActor.position.z : -1.8;

    // Sync Multi-Light Kit (cap shadow casting to first 3 enabled key lights for 60fps safety)
    const activeLightIds = new Set<string>();
    let shadowKeysUsed = 0;
    state.lights.forEach((lightItem) => {
      activeLightIds.add(lightItem.id);
      const sig = `${lightItem.kind}:${lightItem.temp}:${lightItem.enabled}:${lightItem.position.y.toFixed(2)}:${lightItem.intensity.toFixed(2)}`;
      let entry = this.lightEntries.get(lightItem.id);

      if (!entry || entry.sig !== sig) {
        if (entry) {
          this.scene.remove(entry.fixture);
          this.scene.remove(entry.light);
          if (entry.spotTarget) this.scene.remove(entry.spotTarget);
        }

        const fixture = buildLightFixtureGroup(lightItem, false);
        const colorHex = LIGHT_TEMP_HEX[lightItem.temp];
        let lightObj: THREE.PointLight | THREE.SpotLight;
        let spotTarget: THREE.Object3D | undefined;

        if (lightItem.kind === 'key_light') {
          const spot = new THREE.SpotLight(
            colorHex,
            lightItem.enabled ? lightItem.intensity * 18 : 0,
            55,
            Math.PI * 0.42,
            0.55,
            0.5
          );
          spot.shadow.mapSize.set(1024, 1024);
          spot.shadow.bias = -0.0005;
          spot.shadow.camera.near = 1;
          spot.shadow.camera.far = 48;
          spotTarget = new THREE.Object3D();
          spot.target = spotTarget;
          this.scene.add(spotTarget);
          lightObj = spot;
        } else if (lightItem.kind === 'floor_lamp') {
          lightObj = new THREE.PointLight(
            colorHex,
            lightItem.enabled ? lightItem.intensity * 14 : 0,
            28,
            1.5
          );
        } else {
          lightObj = new THREE.PointLight(
            colorHex,
            lightItem.enabled ? lightItem.intensity * 10 : 0,
            22,
            1.6
          );
        }

        this.scene.add(fixture);
        this.scene.add(lightObj);
        entry = { sig, fixture, light: lightObj, spotTarget };
        this.lightEntries.set(lightItem.id, entry);
      }

      // Position fixture & light source every frame
      entry.fixture.position.set(lightItem.position.x, 0, lightItem.position.z);
      if (lightItem.kind === 'key_light' && entry.light instanceof THREE.SpotLight && entry.spotTarget) {
        const allowShadow = lightItem.enabled && shadowKeysUsed < 3;
        if (allowShadow) shadowKeysUsed += 1;
        entry.light.castShadow = allowShadow;
        entry.light.position.set(lightItem.position.x, Math.max(1.5, lightItem.position.y), lightItem.position.z);
        entry.spotTarget.position.set(keyAimX, keyAimY, keyAimZ);
        const head = entry.fixture.getObjectByName('KeyLight_Head');
        if (head) {
          head.lookAt(keyAimX, keyAimY, keyAimZ);
        }
      } else if (lightItem.kind === 'floor_lamp') {
        entry.light.position.set(
          lightItem.position.x,
          Math.max(2.6, lightItem.position.y) - 0.15,
          lightItem.position.z
        );
      } else {
        entry.light.position.set(
          lightItem.position.x,
          Math.max(0.35, lightItem.position.y),
          lightItem.position.z
        );
      }
    });

    for (const [id, entry] of this.lightEntries) {
      if (!activeLightIds.has(id)) {
        this.scene.remove(entry.fixture);
        this.scene.remove(entry.light);
        if (entry.spotTarget) this.scene.remove(entry.spotTarget);
        this.lightEntries.delete(id);
      }
    }

    // Sync Props
    const activePropIds = new Set<string>();
    state.props.forEach((prop) => {
      activePropIds.add(prop.id);
      const sig = `${prop.kind}:${prop.seed}`;
      const existing = this.propMeshes.get(prop.id);
      if (!existing || existing.sig !== sig) {
        if (existing) this.scene.remove(existing.group);
        const group = buildPropGroup(prop);
        this.scene.add(group);
        this.propMeshes.set(prop.id, { sig, group });
      }
      const entry = this.propMeshes.get(prop.id)!;
      entry.group.position.set(prop.position.x, prop.position.y, prop.position.z);
      entry.group.rotation.y = prop.rotationY;
      entry.group.scale.setScalar(prop.scale);
    });
    for (const [id, entry] of this.propMeshes) {
      if (!activePropIds.has(id)) {
        this.scene.remove(entry.group);
        this.propMeshes.delete(id);
      }
    }

    // Sync Dolly Track visual
    const dollySig = JSON.stringify({
      pts: state.rig.dolly.points,
      closed: state.rig.dolly.closed,
      visible: state.rig.mode === 'dolly',
    });
    if (dollySig !== this.dollySig) {
      this.dollySig = dollySig;
      this.rebuildDollyVisual(state.rig.dolly.points, state.rig.dolly.closed, state.rig.mode === 'dolly');
    }

    // Resolve active camera frame (Edit Sequence multi-cam clip OR Live camera rig)
    const activeCam = this.resolveActiveCameraFrame(state, effectiveRig);
    const vFov = focalLengthToVerticalFovDeg(activeCam.focalLengthMm, activeCam.sensor);
    this.cinemaCam.fov = vFov;
    this.cinemaCam.position.copy(activeCam.position);
    this.cinemaCam.quaternion.copy(activeCam.quaternion);
    this.cinemaCam.updateProjectionMatrix();

    // Capture live camera decisions at 24fps when recording a Camera Take
    if (state.camRecord.phase === 'recording' && state.timeline.playing) {
      appendCameraCaptureSample(
        {
          pos: [activeCam.position.x, activeCam.position.y, activeCam.position.z],
          quat: [
            activeCam.quaternion.x,
            activeCam.quaternion.y,
            activeCam.quaternion.z,
            activeCam.quaternion.w,
          ],
          aim: [activeCam.target.x, activeCam.target.y, activeCam.target.z],
          focalLengthMm: activeCam.focalLengthMm,
          focusDistanceFt: activeCam.focusDistanceFt,
          tStop: activeCam.tStop,
          sensor: activeCam.sensor,
          aspectRatio: activeCam.aspectRatio,
        },
        state.timeline.currentTime
      );
    }

    // Update Camera Rig Gizmo + Frustum + Focus Plane
    this.cameraGizmo.bodyGroup.position.copy(activeCam.position);
    this.cameraGizmo.bodyGroup.quaternion.copy(activeCam.quaternion);
    this.cameraGizmo.updateFrustum(
      activeCam.focalLengthMm,
      activeCam.sensor,
      activeCam.aspectRatio,
      activeCam.focusDistanceFt
    );

    // Update Aim Reticle
    this.aimReticle.position.copy(activeCam.target);
    const drop = this.aimReticle.getObjectByName('Aim_DropLine') as THREE.Line | undefined;
    if (drop) {
      const posAttr = drop.geometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(1, 0, -activeCam.target.y, 0);
      posAttr.needsUpdate = true;
    }

    // Update Crane Gizmo
    if (state.rig.mode === 'crane') {
      this.craneArmGroup.visible = true;
      const base = this.craneArmGroup.getObjectByName('Crane_Base');
      const post = this.craneArmGroup.getObjectByName('Crane_Post');
      const arm = this.craneArmGroup.getObjectByName('Crane_ArmLine') as THREE.Line | undefined;
      if (base) base.position.set(state.rig.crane.baseX, 0.2, state.rig.crane.baseZ);
      if (post) post.position.set(state.rig.crane.baseX, 1.0, state.rig.crane.baseZ);
      if (arm) {
        const attr = arm.geometry.getAttribute('position') as THREE.BufferAttribute;
        attr.setXYZ(0, state.rig.crane.baseX, 2.0, state.rig.crane.baseZ);
        attr.setXYZ(1, activeCam.position.x, activeCam.position.y, activeCam.position.z);
        attr.needsUpdate = true;
      }
    } else {
      this.craneArmGroup.visible = false;
    }

    // Update Selection Ring
    this.updateSelectionRing(state.selected, activeCam.position);
  }

  private rebuildDollyVisual(
    points: Array<{ x: number; y: number; z: number }>,
    closed: boolean,
    visible: boolean
  ): void {
    while (this.dollyGroup.children.length > 0) {
      this.dollyGroup.remove(this.dollyGroup.children[0]);
    }
    this.dollyPins = [];
    this.dollyGroup.visible = visible;
    if (!visible) return;

    const curve = buildDollyCurve(points, closed);
    if (curve) {
      const railGeo = new THREE.TubeGeometry(curve, 64, 0.08, 8, closed);
      const railMesh = new THREE.Mesh(
        railGeo,
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 })
      );
      this.dollyGroup.add(railMesh);
    }

    points.forEach((pt, idx) => {
      const pin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.32, 0.36, 0.45, 14),
        new THREE.MeshBasicMaterial({ color: 0xfbbf24 })
      );
      pin.position.set(pt.x, 0.23, pt.z);
      pin.userData = { entityKind: 'dollyPin', dollyIndex: idx };
      this.dollyGroup.add(pin);
      this.dollyPins.push(pin);
    });

    setLayerRecursive(this.dollyGroup, 1);
  }

  private updateSelectionRing(selected: SelectedEntity, camPos: THREE.Vector3): void {
    if (!selected) {
      this.selectionRing.visible = false;
      return;
    }
    const state = useDirectorStore.getState();
    let targetPos: { x: number; z: number } | null = null;
    if (selected.kind === 'camera') targetPos = { x: camPos.x, z: camPos.z };
    else if (selected.kind === 'aim') targetPos = { x: state.rig.aimTarget.x, z: state.rig.aimTarget.z };
    else if (selected.kind === 'light') {
      const l = state.lights.find((x) => x.id === selected.id);
      if (l) targetPos = { x: l.position.x, z: l.position.z };
    } else if (selected.kind === 'actor') {
      const a = state.actors.find((x) => x.id === selected.id);
      if (a) targetPos = { x: a.position.x, z: a.position.z };
    } else if (selected.kind === 'prop') {
      const p = state.props.find((x) => x.id === selected.id);
      if (p) targetPos = { x: p.position.x, z: p.position.z };
    } else if (selected.kind === 'dollyPin') {
      const pt = state.rig.dolly.points[selected.index];
      if (pt) targetPos = { x: pt.x, z: pt.z };
    }

    if (targetPos) {
      this.selectionRing.visible = true;
      this.selectionRing.position.set(targetPos.x, 0.05, targetPos.z);
    } else {
      this.selectionRing.visible = false;
    }
  }

  private applyAutoCutawayWalls(): void {
    const camPos = this.dioramaCam.position;
    const temp = new THREE.Vector3();
    (['north', 'south', 'west', 'east'] as const).forEach((key) => {
      const info = WALL_NORMALS[key];
      temp.subVectors(camPos, info.center);
      const visible = temp.dot(info.normal) >= 0.05;
      this.roomBundle.walls[key].visible = visible;
    });
    this.roomBundle.ceiling.visible = false;
  }

  private showAllWallsSolid(): void {
    this.roomBundle.walls.north.visible = true;
    this.roomBundle.walls.south.visible = true;
    this.roomBundle.walls.east.visible = true;
    this.roomBundle.walls.west.visible = true;
    this.roomBundle.ceiling.visible = true;
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrameMs) / 1000);
    this.lastFrameMs = now;

    const store = useDirectorStore.getState();
    const isPlaying = store.timeline.playing;

    if (isPlaying) {
      // Start or resync Web Audio playback when play begins or user scrubs while playing
      if (!this.wasPlaying) {
        stageAudioEngine.playFrom(store.timeline.currentTime);
        this.lastAudioSyncT = store.timeline.currentTime;
      } else if (Math.abs(store.timeline.currentTime - this.lastAudioSyncT) > 0.25) {
        stageAudioEngine.playFrom(store.timeline.currentTime);
        this.lastAudioSyncT = store.timeline.currentTime;
      }

      let effectiveDt = dt;
      if (stageAudioEngine.isPlaying()) {
        const audioT = stageAudioEngine.getCurrentTime();
        if (audioT !== null) {
          const drift = audioT - (store.timeline.currentTime + dt);
          if (Math.abs(drift) > 0.25) {
            // Hard resync only on large jump (e.g., background tab resume)
            effectiveDt = Math.max(0, Math.min(0.1, audioT - store.timeline.currentTime));
          } else if (Math.abs(drift) > 0.015) {
            // Gentle PLL rate nudge (±8% max) — eliminates AudioContext quantum freeze/jump judder
            const nudge = Math.max(-dt * 0.08, Math.min(dt * 0.08, drift * 0.2));
            effectiveDt = Math.max(0, dt + nudge);
          }
        }
      }

      store.advanceTimeline(effectiveDt);
      const afterPlay = useDirectorStore.getState();
      this.lastAudioSyncT = afterPlay.timeline.currentTime;

      // Handle loop wrap-around for audio playback
      if (afterPlay.timeline.playing && afterPlay.timeline.currentTime < store.timeline.currentTime - 0.5) {
        stageAudioEngine.playFrom(afterPlay.timeline.currentTime);
        this.lastAudioSyncT = afterPlay.timeline.currentTime;
      } else if (!afterPlay.timeline.playing) {
        stageAudioEngine.stop();
      }
    } else if (this.wasPlaying) {
      stageAudioEngine.stop();
    }
    this.wasPlaying = useDirectorStore.getState().timeline.playing;

    this.syncSceneWithStore(dt);
    this.renderFrame();
  };

  private resolveEffectiveRig(rig: ReturnType<typeof useDirectorStore.getState>['rig']) {
    if (!rig.lockedActorId) return rig;
    const entry = this.actorMeshes.get(rig.lockedActorId);
    if (!entry) return rig;
    entry.rig.group.updateWorldMatrix(true, true);
    entry.rig.headAnchor.getWorldPosition(this.liveHeadWorldTemp);
    return {
      ...rig,
      aimTarget: {
        x: this.liveHeadWorldTemp.x,
        y: Math.max(0.5, this.liveHeadWorldTemp.y - 0.1),
        z: this.liveHeadWorldTemp.z,
      },
    };
  }

  private resolveActiveCameraFrame(
    state: ReturnType<typeof useDirectorStore.getState>,
    effectiveRig: ReturnType<typeof useDirectorStore.getState>['rig']
  ) {
    if (state.monitorMode === 'edit' && state.camRecord.phase === 'idle') {
      const hit = evaluateSequenceAtTime(
        state.cameraTracks,
        state.cameraClips,
        state.timeline.currentTime
      );
      if (hit) {
        const s = hit.sample;
        return {
          position: new THREE.Vector3(s.pos[0], s.pos[1], s.pos[2]),
          quaternion: new THREE.Quaternion(s.quat[0], s.quat[1], s.quat[2], s.quat[3]),
          target: new THREE.Vector3(s.aim[0], s.aim[1], s.aim[2]),
          focalLengthMm: s.focalLengthMm,
          focusDistanceFt: s.focusDistanceFt,
          tStop: s.tStop,
          sensor: s.sensor,
          aspectRatio: s.aspectRatio,
        };
      }
    }

    const evaluated = evaluateCameraRig(effectiveRig, state.timeline.currentTime);
    const focusDistanceFt = state.optics.autoFocusAim
      ? Math.max(1.0, evaluated.focusDistToAimFt)
      : state.optics.focusDistanceFt;
    return {
      position: evaluated.position,
      quaternion: evaluated.quaternion,
      target: evaluated.target,
      focalLengthMm: state.optics.focalLengthMm,
      focusDistanceFt,
      tStop: state.optics.tStop,
      sensor: state.optics.sensor,
      aspectRatio: state.optics.aspectRatio,
    };
  }

  private renderFrame(): void {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width <= 0 || height <= 0) return;

    const leftW = Math.floor(width * this.splitRatio);
    const rightW = width - leftW;
    const dpr = this.renderer.getPixelRatio();

    // --- PASS 1: LEFT STAGE DIORAMA ---
    this.dioramaCam.aspect = Math.max(0.1, leftW / height);
    this.dioramaCam.updateProjectionMatrix();
    this.applyAutoCutawayWalls();

    this.renderer.setRenderTarget(null);
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(0, 0, leftW, height);
    this.renderer.setScissor(0, 0, leftW, height);
    this.renderer.render(this.scene, this.dioramaCam);

    // --- PASS 2: RIGHT ALWAYS-ON CINEMA MONITOR (CoC DoF) ---
    this.showAllWallsSolid();
    const state = useDirectorStore.getState();
    const effectiveRig = this.resolveEffectiveRig(state.rig);
    const activeCam = this.resolveActiveCameraFrame(state, effectiveRig);

    this.cinemaCam.aspect = Math.max(0.1, rightW / height);
    this.cinemaCam.updateProjectionMatrix();

    const rtW = Math.max(16, Math.round(rightW * dpr));
    const rtH = Math.max(16, Math.round(height * dpr));
    this.ensureCinemaRenderTarget(rtW, rtH);

    if (this.cinemaRT) {
      // Render clean scene into offscreen RT (scissor MUST be off!)
      this.renderer.setScissorTest(false);
      this.renderer.setRenderTarget(this.cinemaRT);
      this.renderer.setViewport(0, 0, rtW, rtH);
      this.renderer.render(this.scene, this.cinemaCam);

      // Run Physical CoC DoF shader onto right viewport rect
      this.dofMat.uniforms.tColor.value = this.cinemaRT.texture;
      this.dofMat.uniforms.tDepth.value = this.cinemaRT.depthTexture;
      this.dofMat.uniforms.uNear.value = this.cinemaCam.near;
      this.dofMat.uniforms.uFar.value = this.cinemaCam.far;
      this.dofMat.uniforms.uFocalLengthMm.value = activeCam.focalLengthMm;
      this.dofMat.uniforms.uTStop.value = activeCam.tStop;
      this.dofMat.uniforms.uFocusDistanceFt.value = activeCam.focusDistanceFt;
      this.dofMat.uniforms.uSensorHeightMm.value = SENSOR_GATES[activeCam.sensor].heightMm;
      this.dofMat.uniforms.uResolution.value.set(rtW, rtH);
      this.dofMat.uniforms.uDofEnabled.value = state.optics.dofEnabled ? 1.0 : 0.0;
      this.dofMat.uniforms.uFocusPeaking.value = state.optics.focusPeaking ? 1.0 : 0.0;

      this.renderer.setRenderTarget(null);
      this.renderer.setScissorTest(true);
      this.renderer.setViewport(leftW, 0, rightW, height);
      this.renderer.setScissor(leftW, 0, rightW, height);
      this.renderer.render(this.dofScene, this.dofCam);
    }

    this.renderer.setScissorTest(false);
  }

  /**
   * Captures the live right-hand cinema monitor as a PNG download with optional aspect matte burn-in.
   */
  public captureMonitorPng(includeFramelines = true): void {
    this.renderFrame();
    const width = this.canvas.width;
    const height = this.canvas.height;
    const leftPx = Math.floor(width * this.splitRatio);
    const rightPx = width - leftPx;

    const out = document.createElement('canvas');
    out.width = rightPx;
    out.height = height;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(this.canvas, leftPx, 0, rightPx, height, 0, 0, rightPx, height);

    if (includeFramelines) {
      const state = useDirectorStore.getState();
      const targetAspect = ASPECT_RATIOS[state.optics.aspectRatio];
      const canvasAspect = rightPx / height;
      ctx.fillStyle = 'rgba(0,0,0,0.92)';
      if (canvasAspect < targetAspect) {
        const frameH = rightPx / targetAspect;
        const barH = (height - frameH) / 2;
        ctx.fillRect(0, 0, rightPx, barH);
        ctx.fillRect(0, height - barH, rightPx, barH);
      } else {
        const frameW = height * targetAspect;
        const barW = (rightPx - frameW) / 2;
        ctx.fillRect(0, 0, barW, height);
        ctx.fillRect(rightPx - barW, 0, barW, height);
      }
      // Subtle telemetry stamp
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.font = `600 ${Math.max(12, Math.round(height * 0.022))}px monospace`;
      const gate = SENSOR_GATES[state.optics.sensor].shortLabel;
      const stamp = `${state.takeName}  |  ${Math.round(state.optics.focalLengthMm)}mm  T${state.optics.tStop.toFixed(1)}  ${state.optics.focusDistanceFt.toFixed(1)}ft  ${gate}  ${state.optics.aspectRatio}`;
      ctx.fillText(stamp, 18, height - 16);
    }

    const url = out.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeFileStem(useDirectorStore.getState().takeName)}_still.png`;
    a.click();
  }

  // --- Pointer & Keyboard Interaction ---

  private getPointerPane(clientX: number, clientY: number): {
    pane: 'left' | 'right';
    ndc: THREE.Vector2;
  } {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const splitX = rect.width * this.splitRatio;

    if (x < splitX) {
      const ndcX = (x / Math.max(1, splitX)) * 2 - 1;
      const ndcY = -(y / Math.max(1, rect.height)) * 2 + 1;
      return { pane: 'left', ndc: new THREE.Vector2(ndcX, ndcY) };
    } else {
      const rx = x - splitX;
      const rw = Math.max(1, rect.width - splitX);
      const ndcX = (rx / rw) * 2 - 1;
      const ndcY = -(y / Math.max(1, rect.height)) * 2 + 1;
      return { pane: 'right', ndc: new THREE.Vector2(ndcX, ndcY) };
    }
  }

  private findEntityRoot(obj: THREE.Object3D | null): THREE.Object3D | null {
    let cur = obj;
    while (cur) {
      if (cur.userData && cur.userData.entityKind) return cur;
      cur = cur.parent;
    }
    return null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    const { pane, ndc } = this.getPointerPane(e.clientX, e.clientY);
    this.lastPointer = { x: e.clientX, y: e.clientY };

    if (pane === 'right') {
      const store = useDirectorStore.getState();
      if (store.clickToFocusMode || e.altKey) {
        this.performMonitorClickToFocus(ndc);
      }
      return;
    }

    // Left diorama viewport
    if (e.button === 2 || (e.button === 0 && this.spaceDown)) {
      this.isOrbiting = true;
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button === 1) {
      this.isPanning = true;
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;

    this.raycaster.layers.enable(0);
    this.raycaster.layers.enable(1);
    this.raycaster.setFromCamera(ndc, this.dioramaCam);

    const pickables: THREE.Object3D[] = [
      this.cameraGizmo.pickTarget,
      this.aimReticle,
      ...this.dollyPins,
      ...Array.from(this.lightEntries.values()).map((x) => x.fixture),
      ...Array.from(this.actorMeshes.values()).map((x) => x.rig.group),
      ...Array.from(this.propMeshes.values()).map((x) => x.group),
    ];

    const hits = this.raycaster.intersectObjects(pickables, true);
    if (hits.length === 0) {
      useDirectorStore.getState().setSelected(null);
      return;
    }

    const root = this.findEntityRoot(hits[0].object);
    if (!root) return;

    const kind = root.userData.entityKind as string;
    const store = useDirectorStore.getState();
    this.dragVertical = e.shiftKey;
    store.beginUndoBatch();

    if (kind === 'camera') {
      store.setSelected({ kind: 'camera' });
      const lanes: AutomationLaneId[] =
        store.rig.mode === 'dolly'
          ? ['rig.dollyU', 'rig.height']
          : ['rig.posX', 'rig.posZ', 'rig.height'];
      store.beginGesture(lanes);
      this.activeDrag = { kind: 'camera', lanes };
      this.setupDragPlane(this.cameraGizmo.bodyGroup.position, hits[0].point);
    } else if (kind === 'aim') {
      store.setSelected({ kind: 'aim' });
      const lanes: AutomationLaneId[] = ['aim.x', 'aim.y', 'aim.z'];
      store.beginGesture(lanes);
      this.activeDrag = { kind: 'aim', lanes };
      this.setupDragPlane(this.aimReticle.position, hits[0].point);
    } else if (kind === 'light') {
      const id = root.userData.entityId as string;
      const lightItem = store.lights.find((l) => l.id === id);
      if (!lightItem) return;
      store.setSelected({ kind: 'light', id });
      this.activeDrag = { kind: 'light', id };
      const lightPos = new THREE.Vector3(
        lightItem.position.x,
        this.dragVertical ? lightItem.position.y : 0,
        lightItem.position.z
      );
      this.setupDragPlane(lightPos, hits[0].point);
    } else if (kind === 'dollyPin') {
      const idx = root.userData.dollyIndex as number;
      store.setSelected({ kind: 'dollyPin', index: idx });
      this.activeDrag = { kind: 'dollyPin', index: idx };
      this.setupDragPlane(root.position, hits[0].point);
    } else if (kind === 'actor') {
      const id = root.userData.entityId as string;
      store.setSelected({ kind: 'actor', id });
      this.activeDrag = { kind: 'actor', id };
      this.setupDragPlane(root.position, hits[0].point);
    } else if (kind === 'prop') {
      const id = root.userData.entityId as string;
      store.setSelected({ kind: 'prop', id });
      this.activeDrag = { kind: 'prop', id };
      this.setupDragPlane(root.position, hits[0].point);
    }

    this.canvas.setPointerCapture(e.pointerId);
  };

  private setupDragPlane(entityPos: THREE.Vector3, hitPoint: THREE.Vector3): void {
    this.dragStartY = entityPos.y;
    if (this.dragVertical) {
      const camDir = new THREE.Vector3();
      this.dioramaCam.getWorldDirection(camDir);
      camDir.y = 0;
      if (camDir.lengthSq() < 1e-4) camDir.set(0, 0, 1);
      camDir.normalize();
      this.dragPlane.setFromNormalAndCoplanarPoint(camDir, entityPos);
    } else {
      this.dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, entityPos.y, 0));
    }
    const planeHit = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.dragPlane, planeHit)) {
      this.dragOffset.subVectors(entityPos, planeHit);
    } else {
      this.dragOffset.subVectors(entityPos, hitPoint);
    }
  }

  private performMonitorClickToFocus(ndc: THREE.Vector2): void {
    this.raycaster.layers.set(0);
    this.raycaster.setFromCamera(ndc, this.cinemaCam);
    const targets: THREE.Object3D[] = [
      this.roomBundle.group,
      ...Array.from(this.actorMeshes.values()).map((x) => x.rig.group),
      ...Array.from(this.propMeshes.values()).map((x) => x.group),
    ];
    const hits = this.raycaster.intersectObjects(targets, true);
    if (hits.length > 0) {
      const distFt = Math.max(1.0, Math.min(50, hits[0].distance));
      const store = useDirectorStore.getState();
      store.beginGesture(['lens.focusDistanceFt']);
      store.setFocusDistanceFt(Number(distFt.toFixed(2)));
      setTimeout(() => useDirectorStore.getState().endGesture(['lens.focusDistanceFt']), 60);
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };

    if (this.isOrbiting) {
      this.orbitSpherical.theta -= dx * 0.007;
      this.orbitSpherical.phi = Math.max(
        0.15,
        Math.min(Math.PI * 0.48, this.orbitSpherical.phi - dy * 0.007)
      );
      this.updateDioramaCameraTransform();
      return;
    }

    if (this.isPanning) {
      const right = new THREE.Vector3();
      const fwd = new THREE.Vector3();
      this.dioramaCam.getWorldDirection(fwd);
      right.crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize();
      fwd.y = 0;
      fwd.normalize();
      const panSpeed = this.orbitSpherical.radius * 0.0014;
      this.orbitTarget.addScaledVector(right, -dx * panSpeed);
      this.orbitTarget.addScaledVector(fwd, dy * panSpeed);
      this.orbitTarget.x = Math.max(-14, Math.min(14, this.orbitTarget.x));
      this.orbitTarget.z = Math.max(-14, Math.min(14, this.orbitTarget.z));
      this.updateDioramaCameraTransform();
      return;
    }

    if (!this.activeDrag) return;

    const { ndc } = this.getPointerPane(e.clientX, e.clientY);
    this.raycaster.setFromCamera(ndc, this.dioramaCam);
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.dragPlane, hit)) return;
    hit.add(this.dragOffset);

    const store = useDirectorStore.getState();
    switch (this.activeDrag.kind) {
      case 'camera': {
        if (store.rig.mode === 'dolly' && !this.dragVertical) {
          // Project dragged floor point onto closest dolly curve parameter u with sub-step refinement
          const curve = buildDollyCurve(store.rig.dolly.points, store.rig.dolly.closed);
          if (curve) {
            const closed = store.rig.dolly.closed;
            const normU = (u: number) =>
              closed ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
            let bestU = store.rig.dolly.progress;
            let bestDist = Infinity;

            const searchRange = (minU: number, maxU: number, steps: number) => {
              for (let i = 0; i <= steps; i++) {
                const rawU = minU + ((maxU - minU) * i) / steps;
                const u = normU(rawU);
                const p = curve.getPointAt(u);
                const d = (p.x - hit.x) ** 2 + (p.z - hit.z) ** 2;
                if (d < bestDist) {
                  bestDist = d;
                  bestU = u;
                }
              }
            };

            searchRange(0, 1, 60);
            searchRange(bestU - 1 / 60, bestU + 1 / 60, 20);
            searchRange(bestU - 1 / 600, bestU + 1 / 600, 20);
            store.setDollyProgress(bestU);
          }
        } else {
          store.updateRigPosition({
            x: this.dragVertical ? store.rig.position.x : hit.x,
            y: this.dragVertical ? hit.y : this.dragStartY,
            z: this.dragVertical ? store.rig.position.z : hit.z,
          });
        }
        break;
      }
      case 'aim': {
        store.updateAimTarget({
          x: this.dragVertical ? store.rig.aimTarget.x : hit.x,
          y: this.dragVertical ? hit.y : this.dragStartY,
          z: this.dragVertical ? store.rig.aimTarget.z : hit.z,
        });
        break;
      }
      case 'light': {
        const lightId = this.activeDrag.id;
        const current = store.lights.find((l) => l.id === lightId);
        if (!current) break;
        store.updateLight(current.id, {
          position: {
            x: this.dragVertical ? current.position.x : hit.x,
            y: this.dragVertical ? hit.y : current.position.y,
            z: this.dragVertical ? current.position.z : hit.z,
          },
        });
        break;
      }
      case 'dollyPin': {
        store.updateDollyPoint(this.activeDrag.index, { x: hit.x, y: 0, z: hit.z });
        break;
      }
      case 'actor': {
        store.updateActor(this.activeDrag.id, { position: { x: hit.x, y: 0, z: hit.z } });
        break;
      }
      case 'prop': {
        store.updateProp(this.activeDrag.id, { position: { x: hit.x, y: 0, z: hit.z } });
        break;
      }
    }
  };

  private onPointerUp = (e: PointerEvent): void => {
    this.isOrbiting = false;
    this.isPanning = false;
    if (this.activeDrag) {
      if (this.activeDrag.kind === 'camera' || this.activeDrag.kind === 'aim') {
        useDirectorStore.getState().endGesture(this.activeDrag.lanes);
      }
      useDirectorStore.getState().endUndoBatch();
      this.activeDrag = null;
    }
    if (this.canvas.hasPointerCapture(e.pointerId)) {
      this.canvas.releasePointerCapture(e.pointerId);
    }
  };

  private onWheel = (e: WheelEvent): void => {
    const { pane } = this.getPointerPane(e.clientX, e.clientY);
    if (pane !== 'left') return;
    e.preventDefault();
    this.orbitSpherical.radius = Math.max(
      10,
      Math.min(68, this.orbitSpherical.radius + e.deltaY * 0.03)
    );
    this.updateDioramaCameraTransform();
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }

    if (e.code === 'Space') {
      this.spaceDown = true;
      if (!e.repeat) {
        e.preventDefault();
        const st = useDirectorStore.getState();
        if (st.mocap.phase === 'countdown' || st.mocap.phase === 'recording') {
          window.dispatchEvent(new CustomEvent('director-stage:mocap-cancel-or-stop'));
        } else if (st.camRecord.phase === 'countdown' || st.camRecord.phase === 'recording') {
          window.dispatchEvent(new CustomEvent('director-stage:camrec-cancel-or-stop'));
        } else {
          st.togglePlay();
        }
      }
      return;
    }

    const store = useDirectorStore.getState();
    const sel = store.selected;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();

    if (mod && key === 'z') {
      e.preventDefault();
      if (e.shiftKey) store.redo();
      else store.undo();
      return;
    }

    if (mod && key === 'y') {
      e.preventDefault();
      store.redo();
      return;
    }

    if (mod && key === 'c') {
      const hasTextSelection = Boolean(window.getSelection()?.toString());
      if (
        !hasTextSelection &&
        sel &&
        (sel.kind === 'prop' || sel.kind === 'actor' || sel.kind === 'light')
      ) {
        e.preventDefault();
        store.copySelected();
      }
      return;
    }

    if (mod && key === 'v') {
      if (store.clipboard) {
        e.preventDefault();
        store.pasteClipboard();
      }
      return;
    }

    if (mod && key === 'd') {
      e.preventDefault();
      store.duplicateSelected();
      return;
    }

    if (e.key === 'Backspace' || e.key === 'Delete') {
      if (sel) {
        store.deleteSelected();
      } else if (store.selectedClipId) {
        store.deleteCameraClip(store.selectedClipId);
      }
      return;
    }

    if (e.key.toLowerCase() === 'r' && sel?.kind === 'actor') {
      store.toggleActorPose(sel.id);
      return;
    }

    if (e.key.toLowerCase() === 'q' || e.key.toLowerCase() === 'e') {
      const step = (e.key.toLowerCase() === 'q' ? 1 : -1) * (Math.PI / 12);
      if (sel?.kind === 'actor') {
        const a = store.actors.find((x) => x.id === sel.id);
        if (a) store.updateActor(a.id, { rotationY: a.rotationY + step });
      } else if (sel?.kind === 'prop') {
        const p = store.props.find((x) => x.id === sel.id);
        if (p) store.updateProp(p.id, { rotationY: p.rotationY + step });
      }
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'Space') {
      this.spaceDown = false;
    }
  };

  private onResize = (): void => {
    this.resize();
  };

  private attachEvents(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('resize', this.onResize);
  }

  public dispose(): void {
    this.disposed = true;
    stageAudioEngine.stop();
    cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('resize', this.onResize);
    if (this.cinemaRT) {
      this.cinemaRT.depthTexture?.dispose();
      this.cinemaRT.dispose();
    }
    this.renderer.dispose();
  }
}
