import type { DirectorSceneSnapshot } from '../types/scene';
import { sampleCameraTimeline } from '../engine/automation';
import { ASPECT_RATIOS, FT_TO_M, SENSOR_GATES } from '../engine/optics';
import { safeFileStem } from './exportGlb';

/**
 * Generates a self-contained Blender 3.x / 4.x Python companion script that:
 * 1. Imports the paired .glb file (full editable 30x30 room + actors + props + animated CinemaCamera)
 * 2. Sets scene FPS, frame range, and aspect-matched render resolution
 * 3. Configures physical sensor width (Full Frame / Super35) and enables physical DoF
 * 4. Keyframes animated focal length (lens mm), focus distance (meters), and aperture (T-stop)
 */
export function generateBlenderCompanionScript(
  state: DirectorSceneSnapshot,
  glbFilename?: string
): string {
  const stem = safeFileStem(state.takeName);
  const targetGlb = glbFilename ?? `${stem}.glb`;
  const fps = state.timeline.fps;
  const gate = SENSOR_GATES[state.optics.sensor];
  const aspect = ASPECT_RATIOS[state.optics.aspectRatio];
  const resX = 1920;
  const resY = Math.round(resX / aspect);
  const samples = sampleCameraTimeline(state, fps);
  const lastFrame = samples.length > 0 ? samples[samples.length - 1].frame : 0;

  const sampleLines = samples
    .map(
      (s) =>
        `    (${s.frame}, ${s.focalLengthMm.toFixed(3)}, ${(s.focusDistanceFt * FT_TO_M).toFixed(4)}, ${s.tStop.toFixed(2)}),`
    )
    .join('\n');

  return `"""
Director Stage — Blender Take Importer
Take: ${state.takeName}
Paired GLB: ${targetGlb}
Usage:
  blender --python ${stem}_import_blender.py
  (or open in Blender's Scripting workspace and click Run Script)
"""

import os
import bpy

GLB_FILENAME = ${JSON.stringify(targetGlb)}
FPS = ${fps}
FRAME_END = ${lastFrame}
RES_X = ${resX}
RES_Y = ${resY}
SENSOR_WIDTH_MM = ${gate.widthMm}

# (frame, focal_length_mm, focus_distance_meters, aperture_fstop)
OPTICAL_SAMPLES = [
${sampleLines}
]


def resolve_glb_path() -> str:
    candidates = []
    if "__file__" in globals():
        candidates.append(os.path.join(os.path.dirname(os.path.abspath(__file__)), GLB_FILENAME))
    candidates.append(os.path.join(os.getcwd(), GLB_FILENAME))
    if bpy.data.filepath:
        candidates.append(os.path.join(os.path.dirname(bpy.data.filepath), GLB_FILENAME))
    for path in candidates:
        if os.path.isfile(path):
            return path
    raise FileNotFoundError(
        f"Could not find {GLB_FILENAME}. Place it in the same folder as this script."
    )


def find_cinema_camera():
    cam = bpy.data.objects.get("CinemaCamera")
    if cam and cam.type == "CAMERA":
        return cam
    for obj in bpy.data.objects:
        if obj.type == "CAMERA" and "CinemaCamera" in obj.name:
            return obj
    for obj in bpy.data.objects:
        if obj.type == "CAMERA":
            return obj
    return None


def main():
    glb_path = resolve_glb_path()
    print(f"[Director Stage] Importing {glb_path}")
    bpy.ops.import_scene.gltf(filepath=glb_path)

    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = 0
    scene.frame_end = FRAME_END
    scene.render.resolution_x = RES_X
    scene.render.resolution_y = RES_Y
    scene.render.resolution_percentage = 100

    cam_obj = find_cinema_camera()
    if cam_obj is None:
        raise RuntimeError("CinemaCamera object not found in imported GLB.")

    scene.camera = cam_obj
    cam_data = cam_obj.data
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.sensor_width = SENSOR_WIDTH_MM
    cam_data.clip_start = 0.05
    cam_data.clip_end = 100.0
    cam_data.dof.use_dof = True

    for frame, focal_mm, focus_m, fstop in OPTICAL_SAMPLES:
        cam_data.lens = focal_mm
        cam_data.keyframe_insert(data_path="lens", frame=frame)
        cam_data.dof.focus_distance = focus_m
        cam_data.dof.keyframe_insert(data_path="focus_distance", frame=frame)
        cam_data.dof.aperture_fstop = fstop
        cam_data.dof.keyframe_insert(data_path="aperture_fstop", frame=frame)

    scene.frame_set(0)
    print(
        f"[Director Stage] Ready! Camera={cam_obj.name}, "
        f"Frames=0..{FRAME_END} @ {FPS}fps, Sensor={SENSOR_WIDTH_MM}mm, "
        f"OpticalKeyframes={len(OPTICAL_SAMPLES)}"
    )


if __name__ == "__main__":
    main()
`;
}

export function downloadBlenderPy(state: DirectorSceneSnapshot, glbFilename?: string): string {
  const stem = safeFileStem(state.takeName);
  const pyFilename = `${stem}_import_blender.py`;
  const script = generateBlenderCompanionScript(state, glbFilename ?? `${stem}.glb`);
  const blob = new Blob([script], { type: 'text/x-python' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = pyFilename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return pyFilename;
}
