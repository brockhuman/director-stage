import type { ActorPose, ActorPoseFrame } from '../types/scene';
import { MP, PoseFilter, type PoseLandmark } from './poseRetarget';

const MEDIAPIPE_WASM_ROOT =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
const POSE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

// Pairs of MediaPipe pose landmarks to render in the compact PiP skeleton overlay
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
  close?: () => void;
}

let cachedLandmarkerPromise: Promise<PoseLandmarkerLike> | null = null;

async function getSharedPoseLandmarker(): Promise<PoseLandmarkerLike> {
  if (!cachedLandmarkerPromise) {
    cachedLandmarkerPromise = (async () => {
      const vision = await import('@mediapipe/tasks-vision');
      const filesetResolver = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_ROOT);
      try {
        return await vision.PoseLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      } catch {
        // Fallback to CPU delegate if WebGL delegate fails on older GPUs
        return await vision.PoseLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: POSE_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.5,
          minPosePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      }
    })().catch((err) => {
      cachedLandmarkerPromise = null;
      throw err;
    });
  }
  return cachedLandmarkerPromise;
}

export interface WebcamMocapCallbacks {
  getBasePose: () => ActorPose;
  getTimelineTime: () => number;
  onReady: () => void;
  onPose: (frame: ActorPoseFrame, trackingMode: 'full' | 'upper') => void;
  onNoPose: () => void;
  onError: (message: string) => void;
}

export class WebcamMocapController {
  private video: HTMLVideoElement;
  private overlayCanvas: HTMLCanvasElement;
  private callbacks: WebcamMocapCallbacks;
  private stream: MediaStream | null = null;
  private landmarker: PoseLandmarkerLike | null = null;
  private filter = new PoseFilter();
  private rafId = 0;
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

  public async start(): Promise<void> {
    this.stopped = false;
    this.filter.reset();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.callbacks.onError('Webcam access is unavailable in this browser.');
      return;
    }

    try {
      const [stream, landmarker] = await Promise.all([
        navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            facingMode: 'user',
          },
          audio: false,
        }),
        getSharedPoseLandmarker(),
      ]);

      if (this.stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      this.stream = stream;
      this.landmarker = landmarker;
      this.video.srcObject = stream;
      this.video.muted = true;
      this.video.playsInline = true;
      await this.video.play();

      if (this.stopped) {
        this.stop();
        return;
      }

      this.callbacks.onReady();
      this.loop();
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

  private loop = (): void => {
    if (this.stopped) return;
    this.rafId = requestAnimationFrame(this.loop);

    if (
      !this.landmarker ||
      this.video.readyState < 2 ||
      this.video.videoWidth === 0 ||
      this.video.currentTime === this.lastVideoTime
    ) {
      return;
    }
    this.lastVideoTime = this.video.currentTime;

    try {
      const result = this.landmarker.detectForVideo(this.video, performance.now());
      const world = result.worldLandmarks?.[0];
      const image = result.landmarks?.[0];

      if (world && world.length >= 29) {
        const { frame, trackingMode } = this.filter.update(
          world,
          image,
          this.callbacks.getBasePose(),
          this.callbacks.getTimelineTime()
        );
        this.drawSkeleton(image, trackingMode);
        this.callbacks.onPose(frame, trackingMode);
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

    // Mirror X on the preview canvas to match the CSS-mirrored selfie <video>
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
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.video.srcObject = null;
    this.clearOverlay();
  }
}
