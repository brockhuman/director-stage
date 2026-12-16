// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FT_TO_M } from '../engine/optics';
import { buildExportScene, exportTakeToGLB } from '../export/exportGlb';
import { generateBlenderCompanionScript } from '../export/exportBlenderPy';
import { createStarterSnapshot, migrateSnapshot } from '../state/store';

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
});
