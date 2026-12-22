import type { ActorPose, ActorPoseFrame } from '../types/scene';
import {
  MP,
  PoseFilter,
  extractHeadRotationFromMatrix,
  type PoseLandmark,
} from './poseRetarget';

const MEDIAPIPE_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const UPPER_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [MP.LEFT_SHOULDER, MP.RIGHT_SHOULDER],
  [MP.LEFT_SHOULDER, MP.LEFT_ELBOW],
  [MP.LEFT_ELBOW, MP.LEFT_WRIST],
  [MP.LEFT_WRIST, MP.LEFT_INDEX],
  [MP.RIGHT_SHOULDER, MP.RIGHT_ELBOW],
  [MP.RIGHT_ELBOW, MP.RIGHT_WRIST],
  [MP.RIGHT_WRIST, MP.RIGHT_INDEX],
  [MP.LEFT_SHOULDER, MP.LEFT_HIP],
  [MP.RIGHT_SHOULDER, MP.RIGHT_HIP],
  [MP.LEFT_HIP, MP.RIGHT_HIP],
  [MP.LEFT_EAR, MP.NOSE],
  [MP.RIGHT_EAR, MP.NOSE],
];

const LOWER_CONNECTIONS: ReadonlyArray<[number, number]> = [
  [MP.LEFT_HIP, MP.LEFT_KNEE],
  [MP.LEFT_KNEE, MP.LEFT_ANKLE],
  [MP.RIGHT_HIP, MP.RIGHT_KNEE],
  [MP.RIGHT_KNEE, MP.RIGHT_ANKLE],
];

const KEY_JOINTS = [
  MP.NOSE,
  MP.LEFT_SHOULDER,
  MP.RIGHT_SHOULDER,
  MP.LEFT_ELBOW,
  MP.RIGHT_ELBOW,
  MP.LEFT_WRIST,
  MP.RIGHT_WRIST,
  MP.LEFT_HIP,
  MP.RIGHT_HIP,
  MP.LEFT_KNEE,
  MP.RIGHT_KNEE,
  MP.LEFT_ANKLE,
  MP.RIGHT_ANKLE,
];

interface PoseLandmarkerLike {
  detectForVideo(
    video: HTMLVideoElement,
    timestampMs: number
  ): {
    landmarks?: PoseLandmark[][];
    worldLandmarks?: PoseLandmark[][];
  };
}

interface FaceLandmarkerLike {
  detectForVideo(
    video: HTMLVideoElement,
    timestampMs: number
  ): {
    facialTransformationMatrixes?: Array<{ data: ArrayLike<number> }>;
  };
}

interface SharedTrackerBundle {
  pose: PoseLandmarkerLike;
  face: FaceLandmarkerLike | null;
}

let cachedBundlePromise: Promise<SharedTrackerBundle> | null = null;

async function createWithFallback<T>(
  createFn: (delegate: 'GPU' | 'CPU') => Promise<T>
): Promise<T> {
  try {
    return await createFn('GPU');
  } catch {
    return await createFn('CPU');
  }
}

async function getSharedTrackers(): Promise<SharedTrackerBundle> {
  if (!cachedBundlePromise) {
    cachedBundlePromise = (async () => {
      const vision = await import('@mediapipe/tasks-vision');
      const filesetResolver = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);

      const posePromise = createWithFallback((delegate) =>
        vision.PoseLandmarker.createFromOptions(filesetResolver, {
          baseOptions: { modelAssetPath: POSE_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        })
      );

      // Silent 6-DOF head-matrix assist ONLY (no blendshapes, no facial rendering)
      const facePromise = createWithFallback((delegate) =>
        vision.FaceLandmarker.createFromOptions(filesetResolver, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: true,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        })
      ).catch(() => null);

      const [pose, face] = await Promise.all([posePromise, facePromise]);
      return { pose, face };
    })().catch((err) => {
      cachedBundlePromise = null;
      throw err;
    });
  }
  return cachedBundlePromise;
}

export interface PoseTrackingStatus {
  trackingMode: 'full' | 'upper';
  headPrecisionActive: boolean;
}

export interface WebcamMocapCallbacks {
  getBasePose: () => ActorPose;
  getTimelineTime: () => number;
  onReady: () => void;
  onPose: (frame: ActorPoseFrame, status: PoseTrackingStatus) => void;
  onNoPose: () => void;
  onError: (message: string) => void;
}

export class WebcamMocapController {
  private video: HTMLVideoElement;
  private overlayCanvas: HTMLCanvasElement;
  private callbacks: WebcamMocapCallbacks;
  private stream: MediaStream | null = null;
  private trackers: SharedTrackerBundle | null = null;
  private filter = new PoseFilter();
  private rafId = 0;
  private rvfcId = 0;
  private lastVideoTime = -1;
  private stopped = false;

  constructor(
    video: HTMLVideoElement,
    overlayCanvas: HTMLCanvasElement,
    callbacks: WebcamMocapCallbacks
  ) {
    this.video = video;
    this.overlayCanvas = overlayCanvas;
    this.callbacks = callbacks;
  }

  public setSmoothness(smoothness: number): void {
    this.filter.setSmoothness(smoothness);
  }

  public calibrateNeutral(): void {
    this.filter.captureNeutralCalibration();
  }

  public clearCalibration(): void {
    this.filter.clearCalibration();
  }

  public async start(): Promise<void> {
    this.stopped = false;
    this.filter.reset();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onError('Webcam access is unavailable in this browser.');
      return;
    }

    try {
      const [stream, trackers] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            facingMode: 'user',
          },
          audio: false,
        }),
        getSharedTrackers(),
      ]);

      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.stream = stream;
      this.trackers = trackers;
      this.video.srcObject = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      await this.video.play();

      if (this.stopped) {
        this.stop();
        return;
      }

      this.callbacks.onReady();
      this.scheduleNextFrame();
    } catch (err) {
      if (this.stopped) return;
      const msg =
        err instanceof Error
          ? err.name === 'NotAllowedError'
            ? 'Camera permission denied. Allow webcam access to puppeteer this actor.'
            : err.message
          : 'Unable to start webcam motion capture.';
      this.callbacks.onError(msg);
      this.stop();
    }
  }

  private scheduleNextFrame(): void {
    if (this.stopped) return;
    if (typeof this.video.requestVideoFrameCallback === 'function') {
      this.rvfcId = this.video.requestVideoFrameCallback(this.onVideoFrame);
    } else {
      this.rafId = requestAnimationFrame(this.onVideoFrame);
    }
  }

  private onVideoFrame = (): void => {
    if (this.stopped) return;
    this.scheduleNextFrame();

    if (
      !this.trackers ||
      this.video.readyState < 2 ||
      this.video.videoWidth === 0 ||
      this.video.currentTime === this.lastVideoTime
    ) {
      return;
    }
    this.lastVideoTime = this.video.currentTime;

    try {
      const tStart = performance.now();
      const poseResult = this.trackers.pose.detectForVideo(this.video, tStart);
      const world = poseResult.worldLandmarks?.[0];
      const image = poseResult.landmarks?.[0];

      if (world && world.length >= 29) {
        let headWorldQuat = null;
        if (this.trackers.face) {
          const faceResult = this.trackers.face.detectForVideo(this.video, performance.now());
          const mat = faceResult.facialTransformationMatrixes?.[0]?.data;
          headWorldQuat = extractHeadRotationFromMatrix(mat);
        }

        const { frame, trackingMode } = this.filter.update(
          world,
          image,
          this.callbacks.getBasePose(),
          this.callbacks.getTimelineTime(),
          tStart,
          headWorldQuat
        );

        this.drawSkeleton(image, trackingMode);
        this.callbacks.onPose(frame, {
          trackingMode,
          headPrecisionActive: Boolean(headWorldQuat),
        });
      } else {
        this.clearOverlay();
        this.callbacks.onNoPose();
      }
    } catch {
      // Ignore transient frame detection errors
    }
  };

  private clearOverlay(): void {
    const ctx = this.overlayCanvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
  }

  private drawSkeleton(
    imageLandmarks: PoseLandmark[] | undefined,
    trackingMode: 'full' | 'upper'
  ): void {
    const canvas = this.overlayCanvas;
    const w = canvas.clientWidth || 240;
    const h = canvas.clientHeight || 150;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!imageLandmarks || imageLandmarks.length < 29) return;

    const toPt = (idx: number) => ({
      x: (1 - imageLandmarks[idx].x) * w,
      y: imageLandmarks[idx].y * h,
      vis: imageLandmarks[idx].visibility ?? 1,
    });

    const drawPairs = (
      pairs: ReadonlyArray<[number, number]>,
      color: string,
      width: number
    ) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [aIdx, bIdx] of pairs) {
        const a = toPt(aIdx);
        const b = toPt(bIdx);
        if (a.vis < 0.35 || b.vis < 0.35) continue;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    };

    drawPairs(UPPER_CONNECTIONS, '#34d399', 2);
    drawPairs(
      LOWER_CONNECTIONS,
      trackingMode === 'full' ? '#34d399' : 'rgba(245, 158, 11, 0.35)',
      trackingMode === 'full' ? 2 : 1.25
    );

    for (const idx of KEY_JOINTS) {
      const pt = toPt(idx);
      if (pt.vis < 0.35) continue;
      ctx.fillStyle = idx >= MP.LEFT_KNEE && trackingMode !== 'full' ? '#f59e0b' : '#a7f3d0';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  public stop(): void {
    this.stopped = true;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    if (this.rvfcId && typeof this.video.cancelVideoFrameCallback === 'function') {
      this.video.cancelVideoFrameCallback(this.rvfcId);
    }
    this.rvfcId = 0;
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.clearOverlay();
  }
}
