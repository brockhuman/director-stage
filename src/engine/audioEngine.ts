export interface DecodedAudioInfo {
  name: string;
  durationSec: number;
  peaks: number[];
}

const WAVEFORM_BUCKETS = 480;

function extractWaveformPeaks(buffer: AudioBuffer, bucketCount = WAVEFORM_BUCKETS): number[] {
  const numChannels = buffer.numberOfChannels;
  const totalSamples = buffer.length;
  if (totalSamples === 0 || numChannels === 0) return [];

  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }

  const samplesPerBucket = Math.max(1, Math.floor(totalSamples / bucketCount));
  const rawPeaks: number[] = new Array(bucketCount).fill(0);
  let maxPeak = 0;

  for (let b = 0; b < bucketCount; b++) {
    const start = b * samplesPerBucket;
    const end = Math.min(totalSamples, start + samplesPerBucket);
    // Stride large buckets so decoding 3-minute WAV files stays instant (<5ms)
    const step = Math.max(1, Math.floor((end - start) / 64));
    let peak = 0;
    for (let i = start; i < end; i += step) {
      for (let c = 0; c < numChannels; c++) {
        const v = Math.abs(channels[c][i]);
        if (v > peak) peak = v;
      }
    }
    rawPeaks[b] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  const norm = maxPeak > 1e-4 ? 1 / maxPeak : 1;
  return rawPeaks.map((p) => Math.round(p * norm * 1000) / 1000);
}

/**
 * Sample-accurate Web Audio playback engine synced to the Director Stage timeline.
 */
class StageAudioEngine {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private volume = 0.85;
  private muted = false;
  private playing = false;
  private startedAtCtxTime = 0;
  private startedAtOffset = 0;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
      this.gainNode.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public async loadFile(file: File): Promise<DecodedAudioInfo> {
    const ctx = this.ensureContext();
    const arrayBuf = await file.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    this.stop();
    this.buffer = decoded;
    const peaks = extractWaveformPeaks(decoded, WAVEFORM_BUCKETS);
    return {
      name: file.name,
      durationSec: Math.max(1, Number(decoded.duration.toFixed(2))),
      peaks,
    };
  }

  public hasAudio(): boolean {
    return this.buffer !== null;
  }

  public getDuration(): number {
    return this.buffer ? this.buffer.duration : 0;
  }

  public isPlaying(): boolean {
    return this.playing && this.buffer !== null;
  }

  public playFrom(offsetSec: number): void {
    this.stop();
    if (!this.buffer) return;
    const ctx = this.ensureContext();
    const clampedOffset = Math.max(0, offsetSec);
    if (clampedOffset >= this.buffer.duration - 0.02) return;

    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    if (this.gainNode) {
      src.connect(this.gainNode);
    } else {
      src.connect(ctx.destination);
    }
    src.onended = () => {
      if (this.source === src) {
        this.source = null;
        this.playing = false;
      }
    };

    this.source = src;
    this.startedAtCtxTime = ctx.currentTime;
    this.startedAtOffset = clampedOffset;
    this.playing = true;
    src.start(0, clampedOffset);
  }

  public stop(): void {
    if (this.source) {
      try {
        this.source.onended = null;
        this.source.stop();
        this.source.disconnect();
      } catch {
        // Ignore already-stopped AudioBufferSourceNode
      }
      this.source = null;
    }
    this.playing = false;
  }

  public getCurrentTime(): number | null {
    if (!this.playing || !this.ctx || !this.buffer) return null;
    const elapsed = this.ctx.currentTime - this.startedAtCtxTime;
    const pos = this.startedAtOffset + Math.max(0, elapsed);
    return Math.min(this.buffer.duration, pos);
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = this.muted ? 0 : this.volume;
    }
  }

  public clear(): void {
    this.stop();
    this.buffer = null;
  }
}

export const stageAudioEngine = new StageAudioEngine();
