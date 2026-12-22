// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FT_TO_M } from '../engine/optics';
import { buildExportScene, exportTakeToGLB } from '../export/exportGlb';
import { generateBlenderCompanionScript } from '../export/exportBlenderPy';
import { createStarterSnapshot, migrateSnapshot } from '../state/store';
import { getRestPoseFrame } from '../engine/actorRig';
import { compactPoseFrame } from '../engine/actorMotion';

describe('3D Take Export (.glb + Blender .py)', () => {
  it('builds a metric-scaled (0.3048x) export scene with named/tinted actors, practical lights, and animated CinemaCamera', () => {
    const snap = createStarterSnapshot();
    snap.actors[0].label = 'Maya';
    snap.actors[0].color = '#b56d7c';
    snap.lights.push({
      id: 'light_bulb_1',
      kind: 'practical_bulb',
      label: 'Table Bulb',
      position: { x: 0, y: 2.8, z: -1.8 },
      intensity: 1.4,
      temp: 'cool',
      enabled: true,
    });
    snap.timeline.durationSec = 2;
    snap.timeline.fps = 24;
    const bundle = buildExportScene(snap);

    const stageGroup = bundle.scene.getObjectByName('Stage_Room_And_Set');
    expect(stageGroup).toBeDefined();
    expect(stageGroup!.scale.x).toBeCloseTo(FT_TO_M, 5);

    expect(bundle.scene.getObjectByName('Room_Floor')).toBeDefined();
    expect(bundle.scene.getObjectByName('Room_Wall_North')).toBeDefined();
    expect(bundle.scene.getObjectByName('Room_Wall_South')).toBeDefined();
    expect(bundle.scene.getObjectByName('Room_Wall_East')).toBeDefined();
    expect(bundle.scene.getObjectByName('Room_Wall_West')).toBeDefined();
    expect(bundle.scene.getObjectByName('Room_Ceiling')).toBeDefined();
    expect(bundle.scene.getObjectByName('Actor_Maya')).toBeDefined();
    expect(bundle.scene.getObjectByName('Actor_B')).toBeDefined();
    expect(bundle.scene.getObjectByName('Prop_Potted_Plant_1')).toBeDefined();
    expect(bundle.scene.getObjectByName('Light_Floor_Lamp_1')).toBeDefined();
    expect(bundle.scene.getObjectByName('Light_Table_Bulb')).toBeDefined();
    expect(bundle.scene.getObjectByName('LightSource_Key_Light_1')).toBeDefined();
    expect(bundle.scene.getObjectByName('LightSource_Floor_Lamp_1')).toBeDefined();

    const cam = bundle.scene.getObjectByName('CinemaCamera');
    expect(cam).toBeDefined();
    expect(cam!.scale.x).toBeCloseTo(1, 5);
    expect(cam!.position.y).toBeCloseTo(snap.rig.position.y * FT_TO_M, 3);

    expect(bundle.clip.name).toBe('Take_Camera_Move');
    expect(bundle.clip.tracks).toHaveLength(2);
    expect(bundle.sampleCount).toBe(49);
  });

  it('migrates legacy v1 keyLight + dummy floor_lamp snapshots cleanly', () => {
    const starter = createStarterSnapshot();
    const migrated = migrateSnapshot({
      takeName: 'Legacy_Take',
      actors: [{ id: 'a1', label: 'A', color: '', position: { x: 0, y: 0, z: 0 }, rotationY: 0, pose: 'standing' }],
      props: [
        { id: 'p1', kind: 'floor_lamp', label: 'Old Lamp', seed: 1, position: { x: 4, y: 0, z: 4 }, rotationY: 0, scale: 1 },
      ],
      keyLight: { position: { x: 6, y: 9, z: 6 }, target: { x: 0, y: 3, z: 0 }, intensity: 2.5, enabled: true, castShadow: true },
      optics: starter.optics,
      rig: starter.rig,
      timeline: starter.timeline,
    });
    expect(migrated).not.toBeNull();
    expect(migrated!.actors[0].color).toMatch(/^#/);
    expect(migrated!.props).toHaveLength(0);
    expect(migrated!.lights.some((l) => l.kind === 'key_light')).toBe(true);
    expect(migrated!.lights.some((l) => l.kind === 'floor_lamp')).toBe(true);
  });

  it('serializes a valid binary glTF 2.0 (.glb) with camera animation and directorStage extras', async () => {
    const snap = createStarterSnapshot();
    snap.timeline.durationSec = 1;
    snap.timeline.fps = 24;

    const glb = await exportTakeToGLB(snap);
    expect(glb.byteLength).toBeGreaterThan(2000);

    const view = new DataView(glb);
    // Magic header 'glTF' = 0x46546C67
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    // Version 2
    expect(view.getUint32(4, true)).toBe(2);

    // Parse JSON chunk (chunk 0 starts at byte 12)
    const jsonChunkLen = view.getUint32(12, true);
    const jsonBytes = new Uint8Array(glb, 20, jsonChunkLen);
    const gltf = JSON.parse(new TextDecoder().decode(jsonBytes));

    const nodeNames = (gltf.nodes as Array<{ name?: string }>).map((n) => n.name);
    expect(nodeNames).toContain('Room_Floor');
    expect(nodeNames).toContain('Room_Wall_North');
    expect(nodeNames).toContain('Actor_A');
    expect(nodeNames).toContain('CinemaCamera');
    expect(gltf.cameras?.length).toBeGreaterThanOrEqual(1);
    expect(gltf.animations?.length).toBe(1);
    expect(gltf.animations[0].name).toBe('Take_Camera_Move');
    expect(gltf.scenes[0].extras?.directorStage?.unit).toBe('meters');
  });

  it('generates a complete Blender Python companion script with optical keyframes', () => {
    const snap = createStarterSnapshot();
    snap.timeline.durationSec = 1;
    snap.timeline.fps = 24;
    const py = generateBlenderCompanionScript(snap, 'Studio_Take_01.glb');

    expect(py).toContain('bpy.ops.import_scene.gltf');
    expect(py).toContain('GLB_FILENAME = "Studio_Take_01.glb"');
    expect(py).toContain('SENSOR_WIDTH_MM = 36');
    expect(py).toContain('cam_data.dof.use_dof = True');
    expect(py).toContain('keyframe_insert(data_path="lens"');
    expect(py).toContain('keyframe_insert(data_path="focus_distance"');
    expect(py).toContain('keyframe_insert(data_path="aperture_fstop"');
  });

  it('bakes recorded actor motion clips into exported .glb animations alongside CinemaCamera', async () => {
    const snap = createStarterSnapshot();
    snap.timeline.durationSec = 1;
    snap.timeline.fps = 24;
    snap.actors[0].motionClip = {
      fps: 24,
      durationSec: 1,
      trackingMode: 'full',
      frames: [
        compactPoseFrame(getRestPoseFrame('standing', 0)),
        compactPoseFrame(getRestPoseFrame('sitting', 1)),
      ],
    };

    const bundle = buildExportScene(snap);
    // 2 camera tracks + 1 hips position track + 20 bone quaternion tracks = 23 tracks
    expect(bundle.clip.tracks.length).toBe(23);
    expect(bundle.clip.tracks.some((tr) => tr.name === 'Actor_A_Joint_hips.position')).toBe(true);
    expect(
      bundle.clip.tracks.some((tr) => tr.name === 'Actor_A_Joint_abdomen.quaternion')
    ).toBe(true);
    expect(
      bundle.clip.tracks.some((tr) => tr.name === 'Actor_A_Joint_chest.quaternion')
    ).toBe(true);
    expect(
      bundle.clip.tracks.some((tr) => tr.name === 'Actor_A_Joint_leftClavicle.quaternion')
    ).toBe(true);
    expect(
      bundle.clip.tracks.some((tr) => tr.name === 'Actor_A_Joint_rightHand.quaternion')
    ).toBe(true);

    const glb = await exportTakeToGLB(snap);
    const view = new DataView(glb);
    expect(view.getUint32(0, true)).toBe(0x46546c67);
    const jsonChunkLen = view.getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonChunkLen)));
    expect(gltf.animations?.length).toBe(1);
    expect(gltf.animations[0].channels.length).toBe(23);
  });

  it('exports edited multi-cam V1/V2 sequence cuts into .glb and Blender .py when monitorMode is edit', () => {
    const snap = createStarterSnapshot();
    snap.timeline.durationSec = 2;
    snap.timeline.fps = 24;
    snap.monitorMode = 'edit';
    snap.cameraClips = [
      {
        id: 'c1',
        trackId: 'v1',
        label: 'Wide 35mm',
        color: '#38bdf8',
        startSec: 0,
        endSec: 2,
        sourceOffsetSec: 0,
        sourceDurationSec: 2,
        fps: 24,
        samples: [
          {
            t: 0,
            pos: [0, 5, 10],
            quat: [0, 0, 0, 1],
            aim: [0, 4, 0],
            focalLengthMm: 35,
            focusDistanceFt: 10,
            tStop: 2.8,
            sensor: 'full_frame',
            aspectRatio: '2.39:1',
          },
          {
            t: 2,
            pos: [0, 5, 10],
            quat: [0, 0, 0, 1],
            aim: [0, 4, 0],
            focalLengthMm: 35,
            focusDistanceFt: 10,
            tStop: 2.8,
            sensor: 'full_frame',
            aspectRatio: '2.39:1',
          },
        ],
      },
      {
        id: 'c2',
        trackId: 'v2',
        label: 'Brush CU 85mm',
        color: '#a78bfa',
        startSec: 1,
        endSec: 2,
        sourceOffsetSec: 0,
        sourceDurationSec: 1,
        fps: 24,
        samples: [
          {
            t: 0,
            pos: [2, 4, 4],
            quat: [0, 0, 0, 1],
            aim: [0, 4, 0],
            focalLengthMm: 85,
            focusDistanceFt: 4.5,
            tStop: 1.8,
            sensor: 'full_frame',
            aspectRatio: '2.39:1',
          },
          {
            t: 1,
            pos: [2, 4, 4],
            quat: [0, 0, 0, 1],
            aim: [0, 4, 0],
            focalLengthMm: 85,
            focusDistanceFt: 4.5,
            tStop: 1.8,
            sensor: 'full_frame',
            aspectRatio: '2.39:1',
          },
        ],
      },
    ];

    const py = generateBlenderCompanionScript(snap, 'Cut.glb');
    // Frame 0 uses V1 (35mm), Frame 30 (1.25s) cuts to V2 (85mm)
    expect(py).toContain('(0, 35.000,');
    expect(py).toContain('(30, 85.000,');
  });
});
