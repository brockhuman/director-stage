import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildCinemaCameraGizmoGroup } from '../engine/props';
import { buildDollyCurve, evaluateCameraRig, evaluateHandheldOffset } from '../engine/rigs';
import { createStarterSnapshot } from '../state/store';

describe('Camera Rig Kinematics', () => {
  it('parameterizes curved dolly spline uniformly by arc length', () => {
    const curve = buildDollyCurve(
      [
        { x: -10, y: 0, z: 8 },
        { x: 0, y: 0, z: 10 },
        { x: 10, y: 0, z: 8 },
      ],
      false
    );
    expect(curve).not.toBeNull();
    const p0 = curve!.getPointAt(0);
    const p25 = curve!.getPointAt(0.25);
    const p50 = curve!.getPointAt(0.5);
    const p75 = curve!.getPointAt(0.75);
    const p100 = curve!.getPointAt(1);

    const d1 = p0.distanceTo(p25);
    const d2 = p25.distanceTo(p50);
    const d3 = p50.distanceTo(p75);
    const d4 = p75.distanceTo(p100);
    expect(Math.abs(d1 - d2)).toBeLessThan(0.2);
    expect(Math.abs(d3 - d4)).toBeLessThan(0.2);
  });

  it('preserves Orbit radius around aim target across azimuth angles', () => {
    const snap = createStarterSnapshot();
    snap.rig.mode = 'orbit';
    snap.rig.aimTarget = { x: 0, y: 4, z: 0 };
    snap.rig.orbit = { radiusFt: 8, azimuthDeg: 0, elevationDeg: 0 };

    const a = evaluateCameraRig(snap.rig, 0);
    snap.rig.orbit.azimuthDeg = 90;
    const b = evaluateCameraRig(snap.rig, 0);

    expect(a.position.distanceTo(a.target)).toBeCloseTo(8, 2);
    expect(b.position.distanceTo(b.target)).toBeCloseTo(8, 2);
  });

  it('evaluates Crane boom and swing kinematics inside room bounds', () => {
    const snap = createStarterSnapshot();
    snap.rig.mode = 'crane';
    snap.rig.crane = { baseX: 0, baseZ: 4, armLengthFt: 8, swingDeg: 0, boomDeg: 30 };

    const res = evaluateCameraRig(snap.rig, 0);
    // pivotY = 2.0, arm = 8, sin(30°) = 0.5 => y = 6.0
    expect(res.position.y).toBeCloseTo(6.0, 2);
  });

  it('produces deterministic smooth handheld offset', () => {
    const a = evaluateHandheldOffset(2.5, 0.5);
    const b = evaluateHandheldOffset(2.5, 0.5);
    expect(a).toEqual(b);
    expect(evaluateHandheldOffset(2.5, 0)).toEqual({
      dx: 0,
      dy: 0,
      dz: 0,
      rollDeg: 0,
      tiltOffsetFt: 0,
    });
  });

  it('only picks the physical camera body on raycast, never the frustum wireframe or focus plane', () => {
    const gizmo = buildCinemaCameraGizmoGroup();
    gizmo.updateFrustum(35, 'full_frame', '2.39:1', 10);
    gizmo.group.updateMatrixWorld(true);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.enable(0);
    raycaster.layers.enable(1);

    // Ray aimed straight at camera body at origin -> hits pickTarget
    raycaster.set(new THREE.Vector3(0, 5, 0), new THREE.Vector3(0, -1, 0));
    expect(raycaster.intersectObject(gizmo.pickTarget, true).length).toBeGreaterThan(0);

    // Ray aimed directly through the translucent focus plane at z = -10 (center of frustum) -> 0 hits
    raycaster.set(new THREE.Vector3(0, 0, -5), new THREE.Vector3(0, 0, -1));
    expect(raycaster.intersectObject(gizmo.pickTarget, true)).toHaveLength(0);
    expect(raycaster.intersectObject(gizmo.bodyGroup, true)).toHaveLength(0);
  });
});
