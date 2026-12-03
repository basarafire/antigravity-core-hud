import type { BurnSample, ReactorState, ThemePreset } from '../../../src/types/quota.js';

const BUFFER_POINTS = 48;

export class Oscilloscope {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;

  private width = 220;
  private height = 56;
  private rafId: number | null = null;
  private phase = 0;
  private lastTime = 0;

  private state: ReactorState = 'OPTIMAL';
  private theme: ThemePreset = 'cyber';
  private waveform: number[] = new Array(BUFFER_POINTS).fill(0);
  private liveImpulse = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D context for Oscilloscope');
    }
    this.ctx = ctx;

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
  }

  public start(): void {
    if (this.rafId !== null) {
      return;
    }
    this.lastTime = performance.now();
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - this.lastTime) / 1000);
      this.lastTime = now;
      this.update(dt);
      this.render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
  }

  public setData(samples: BurnSample[], state: ReactorState, theme: ThemePreset): void {
    this.state = state;
    this.theme = theme;

    const next = new Array<number>(BUFFER_POINTS).fill(0);
    const slice = samples.slice(-BUFFER_POINTS);
    const offset = BUFFER_POINTS - slice.length;
    for (let i = 0; i < slice.length; i++) {
      const delta = slice[i].deltaPct;
      // Emphasize consumption spikes (negative delta)
      const mag = delta < 0 ? Math.min(1, Math.abs(delta) / 10) : 0;
      next[offset + i] = mag;
    }
    this.waveform = next;
  }

  public injectSpike(deltaPct: number): void {
    const mag = Math.min(1, Math.max(0.28, Math.abs(deltaPct) / 8));
    this.liveImpulse = Math.max(this.liveImpulse, mag);
    this.waveform.shift();
    this.waveform.push(mag);
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(120, Math.floor(rect.width || 220));
    this.height = Math.max(40, Math.floor(rect.height || 56));
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private getStrokeColor(): string {
    if (this.theme === 'crt' && this.state === 'OPTIMAL') {
      return '#39ff14';
    }
    switch (this.state) {
      case 'OPTIMAL':
        return '#00f5d4';
      case 'ACTIVE_BURN':
        return '#ffb703';
      case 'CRITICAL':
        return '#ff2a5f';
      case 'STASIS':
        return '#64748b';
    }
  }

  private update(dt: number): void {
    const freq =
      this.state === 'STASIS'
        ? 0
        : this.state === 'CRITICAL'
          ? 6.0
          : this.state === 'ACTIVE_BURN'
            ? 4.2
            : 2.0;
    this.phase += dt * freq;
    if (this.liveImpulse > 0) {
      this.liveImpulse = Math.max(0, this.liveImpulse - dt * 1.4);
    }
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const color = this.getStrokeColor();
    const baseY = h * 0.78;
    const ampMax = h * 0.62;

    ctx.clearRect(0, 0, w, h);

    // Subtle oscilloscope grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = (h / 4) * i;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    for (let x = 28; x < w; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }

    // Build points
    const stepX = w / (BUFFER_POINTS - 1);
    const ambientAmp =
      this.state === 'STASIS'
        ? 0
        : this.state === 'CRITICAL'
          ? 0.12
          : this.state === 'ACTIVE_BURN'
            ? 0.08
            : 0.03;

    const points: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < BUFFER_POINTS; i++) {
      const x = i * stepX;
      const waveVal = this.waveform[i] ?? 0;
      const harmonic =
        ambientAmp > 0
          ? (Math.sin(this.phase + i * 0.45) * 0.6 + Math.sin(this.phase * 1.7 + i * 0.9) * 0.4) *
            ambientAmp
          : 0;
      const tailBoost = i === BUFFER_POINTS - 1 ? this.liveImpulse * 0.5 : 0;
      const norm = Math.max(0, Math.min(1, waveVal + Math.abs(harmonic) + tailBoost));
      const y = baseY - norm * ampMax;
      points.push({ x, y });
    }

    // Area gradient fill
    const fillGrad = ctx.createLinearGradient(0, 0, 0, h);
    fillGrad.addColorStop(0, this.toRgba(color, 0.34));
    fillGrad.addColorStop(1, this.toRgba(color, 0.0));

    ctx.beginPath();
    ctx.moveTo(points[0].x, baseY);
    for (const pt of points) {
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.lineTo(points[points.length - 1].x, baseY);
    ctx.closePath();
    ctx.fillStyle = fillGrad;
    ctx.fill();

    // Crisp glowing trace
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    ctx.shadowColor = color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (i === 0) {
        ctx.moveTo(pt.x, pt.y);
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    ctx.stroke();
    ctx.restore();

    // Live head dot
    const last = points[points.length - 1];
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.arc(last.x, last.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private toRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) {
      return `rgba(0, 245, 212, ${alpha})`;
    }
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
}
