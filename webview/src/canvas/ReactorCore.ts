import type { ReactorState, ThemePreset } from '../../../src/types/quota.js';

interface Palette {
  primary: string;
  secondary: string;
  glow: string;
  track: string;
  particle: string;
}

interface OrbitParticle {
  angle: number;
  radiusNorm: number;
  speed: number;
  size: number;
  alpha: number;
  phase: number;
}

interface Shockwave {
  radiusNorm: number;
  alpha: number;
  speed: number;
  lineWidth: number;
  color: string;
}

interface ChargeParticle {
  angle: number;
  radiusNorm: number;
  speed: number;
  size: number;
  alpha: number;
}

function getPalette(state: ReactorState, theme: ThemePreset): Palette {
  if (theme === 'crt' && state === 'OPTIMAL') {
    return {
      primary: '#39ff14',
      secondary: '#00cc44',
      glow: 'rgba(57, 255, 20, 0.55)',
      track: 'rgba(57, 255, 20, 0.14)',
      particle: '#7dff66',
    };
  }
  switch (state) {
    case 'OPTIMAL':
      return {
        primary: '#00f5d4',
        secondary: '#00bbf9',
        glow: 'rgba(0, 245, 212, 0.55)',
        track: 'rgba(0, 245, 212, 0.12)',
        particle: '#72fff0',
      };
    case 'ACTIVE_BURN':
      return {
        primary: '#ffb703',
        secondary: '#fb8500',
        glow: 'rgba(255, 183, 3, 0.55)',
        track: 'rgba(255, 183, 3, 0.14)',
        particle: '#ffd166',
      };
    case 'CRITICAL':
      return {
        primary: '#ff2a5f',
        secondary: '#ff003c',
        glow: 'rgba(255, 42, 95, 0.65)',
        track: 'rgba(255, 42, 95, 0.16)',
        particle: '#ff7597',
      };
    case 'STASIS':
      return {
        primary: '#94a3b8',
        secondary: '#64748b',
        glow: 'rgba(148, 163, 184, 0.3)',
        track: 'rgba(148, 163, 184, 0.12)',
        particle: '#cbd5e1',
      };
  }
}

export class ReactorCore {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly resizeObserver: ResizeObserver;

  private width = 240;
  private height = 240;
  private rafId: number | null = null;
  private lastTime = 0;

  private targetSessionPct = 82;
  private displaySessionPct = 82;
  private targetInnerPct = 77;
  private displayInnerPct = 77;
  private hasWeeklyData = true;
  private state: ReactorState = 'OPTIMAL';
  private theme: ThemePreset = 'cyber';

  private outerRot = 0;
  private innerRot = 0;
  private shimmerPhase = 0;
  private flashAlpha = 0;
  private scanlineY = 0;
  private parallaxX = 0;
  private parallaxY = 0;

  private readonly particles: OrbitParticle[] = [];
  private readonly shockwaves: Shockwave[] = [];
  private readonly chargeParticles: ChargeParticle[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D context for ReactorCore');
    }
    this.ctx = ctx;

    for (let i = 0; i < 36; i++) {
      this.particles.push({
        angle: Math.random() * Math.PI * 2,
        radiusNorm: 0.28 + Math.random() * 0.42,
        speed: (0.28 + Math.random() * 0.52) * (Math.random() > 0.25 ? 1 : -1),
        size: 1.1 + Math.random() * 1.9,
        alpha: 0.25 + Math.random() * 0.65,
        phase: Math.random() * Math.PI * 2,
      });
    }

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
      this.update(dt, now / 1000);
      this.render(now / 1000);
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

  public setState(params: {
    sessionPct: number;
    innerPct: number;
    hasWeeklyData: boolean;
    reactorState: ReactorState;
    theme: ThemePreset;
  }): void {
    this.targetSessionPct = Math.max(0, Math.min(100, params.sessionPct));
    this.targetInnerPct = Math.max(0, Math.min(100, params.innerPct));
    this.hasWeeklyData = params.hasWeeklyData;
    this.state = params.reactorState;
    this.theme = params.theme;
  }

  public setParallax(normX: number, normY: number): void {
    this.parallaxX = Math.max(-1, Math.min(1, normX));
    this.parallaxY = Math.max(-1, Math.min(1, normY));
  }

  public triggerConsumeShockwave(): void {
    const palette = getPalette(this.state, this.theme);
    this.shockwaves.push(
      {
        radiusNorm: 0.16,
        alpha: 0.92,
        speed: 1.35,
        lineWidth: 3.2,
        color: '#ff2a5f',
      },
      {
        radiusNorm: 0.1,
        alpha: 0.65,
        speed: 0.92,
        lineWidth: 1.8,
        color: palette.primary,
      },
    );
  }

  public triggerFullCharge(): void {
    this.flashAlpha = 0.95;
    for (let i = 0; i < 48; i++) {
      this.chargeParticles.push({
        angle: Math.random() * Math.PI * 2,
        radiusNorm: 0.92 + Math.random() * 0.25,
        speed: 1.2 + Math.random() * 1.4,
        size: 1.5 + Math.random() * 2.2,
        alpha: 0.85 + Math.random() * 0.15,
      });
    }
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = Math.max(120, Math.floor(Math.min(rect.width || 240, rect.height || 240)));
    this.width = size;
    this.height = size;
    this.canvas.width = Math.floor(size * dpr);
    this.canvas.height = Math.floor(size * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private update(dt: number, timeSec: number): void {
    // Smooth eased gauge tracking
    const lerp = 1 - Math.exp(-dt * 6.5);
    this.displaySessionPct += (this.targetSessionPct - this.displaySessionPct) * lerp;
    this.displayInnerPct += (this.targetInnerPct - this.displayInnerPct) * lerp;

    // 4-stage speed multiplier
    const speedMult =
      this.state === 'STASIS'
        ? 0
        : this.state === 'CRITICAL'
          ? 2.2
          : this.state === 'ACTIVE_BURN'
            ? 1.8
            : 1.0;

    this.outerRot += dt * 0.22 * speedMult;
    this.innerRot -= dt * 0.34 * speedMult;
    this.shimmerPhase = (this.shimmerPhase + dt * (this.state === 'STASIS' ? 0 : 0.45)) % 1;

    for (const p of this.particles) {
      p.angle += dt * p.speed * speedMult;
      if (this.state === 'STASIS') {
        p.phase += dt * 0.5;
      } else {
        p.phase += dt * 2.4 * speedMult;
      }
    }

    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.radiusNorm += dt * sw.speed;
      sw.alpha -= dt * 1.15;
      if (sw.alpha <= 0 || sw.radiusNorm > 1.1) {
        this.shockwaves.splice(i, 1);
      }
    }

    for (let i = this.chargeParticles.length - 1; i >= 0; i--) {
      const cp = this.chargeParticles[i];
      cp.radiusNorm -= dt * cp.speed;
      cp.angle += dt * 2.6;
      if (cp.radiusNorm <= 0.1) {
        this.chargeParticles.splice(i, 1);
      }
    }

    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 1.7);
    }

    if (this.state === 'CRITICAL') {
      this.scanlineY = ((timeSec * 0.9) % 1) * this.height;
    }
  }

  private render(timeSec: number): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const cx = w / 2;
    const cy = h / 2;
    const maxR = Math.min(w, h) * 0.46;
    const palette = getPalette(this.state, this.theme);

    ctx.clearRect(0, 0, w, h);

    // Heartbeat pulse for CRITICAL (~1.2Hz)
    const heartbeat =
      this.state === 'CRITICAL'
        ? 0.5 + 0.5 * Math.pow(Math.sin(timeSec * Math.PI * 1.2 * 2), 2)
        : 0;

    // 1. Ambient Core Radial Glow
    const coreX = cx + this.parallaxX * 4;
    const coreY = cy + this.parallaxY * 4;
    const ambientGrad = ctx.createRadialGradient(
      coreX,
      coreY,
      maxR * 0.1,
      coreX,
      coreY,
      maxR * 0.95,
    );
    const ambientAlpha =
      this.state === 'STASIS'
        ? 0.08
        : this.state === 'CRITICAL'
          ? 0.18 + heartbeat * 0.18
          : 0.16;
    ambientGrad.addColorStop(0, this.withAlpha(palette.primary, ambientAlpha));
    ambientGrad.addColorStop(0.65, this.withAlpha(palette.secondary, ambientAlpha * 0.35));
    ambientGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = ambientGrad;
    ctx.beginPath();
    ctx.arc(coreX, coreY, maxR, 0, Math.PI * 2);
    ctx.fill();

    // 2. Orbital Particles
    const particleAlphaScale = this.theme === 'glass' ? 0.55 : this.state === 'STASIS' ? 0.35 : 0.95;
    for (const p of this.particles) {
      const r = maxR * p.radiusNorm;
      const px = coreX + Math.cos(p.angle) * r;
      const py = coreY + Math.sin(p.angle) * r;
      const twinkle = 0.55 + 0.45 * Math.sin(p.phase);
      ctx.fillStyle = this.withAlpha(palette.particle, p.alpha * twinkle * particleAlphaScale);
      ctx.beginPath();
      ctx.arc(px, py, p.size, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Outer Perimeter Tick Marks (60 fine ticks, 12 major ticks)
    const outerR = maxR * 0.9;
    const ox = cx + this.parallaxX * 2;
    const oy = cy + this.parallaxY * 2;
    ctx.save();
    ctx.translate(ox, oy);
    ctx.rotate(this.outerRot * 0.15);
    for (let i = 0; i < 60; i++) {
      const a = (i / 60) * Math.PI * 2;
      const isMajor = i % 5 === 0;
      const r1 = outerR + (isMajor ? 5 : 4);
      const r2 = outerR + (isMajor ? 10 : 7);
      ctx.strokeStyle = this.withAlpha(palette.primary, isMajor ? 0.42 : 0.16);
      ctx.lineWidth = isMajor ? 1.4 : 0.8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      ctx.stroke();
    }
    ctx.restore();

    // 4. Outer Arc Gauge (5-Hour Session Quota)
    const startAngle = -Math.PI / 2;
    const outerSweep = (this.displaySessionPct / 100) * Math.PI * 2;

    // Background track
    ctx.strokeStyle = palette.track;
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(ox, oy, outerR, 0, Math.PI * 2);
    ctx.stroke();

    if (outerSweep > 0.01) {
      // Main glowing arc
      ctx.save();
      ctx.shadowColor = palette.glow;
      ctx.shadowBlur = this.state === 'CRITICAL' ? 14 + heartbeat * 12 : 12;
      const arcGrad = ctx.createLinearGradient(ox - outerR, oy - outerR, ox + outerR, oy + outerR);
      arcGrad.addColorStop(0, palette.primary);
      arcGrad.addColorStop(1, palette.secondary);
      ctx.strokeStyle = arcGrad;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(ox, oy, outerR, startAngle, startAngle + outerSweep);
      ctx.stroke();
      ctx.restore();

      // Glossy Shimmer Scan along active arc
      if (this.state !== 'STASIS') {
        const shimmerAngle = startAngle + this.shimmerPhase * outerSweep;
        const shimmerSpan = Math.min(0.32, outerSweep * 0.25);
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          ox,
          oy,
          outerR,
          Math.max(startAngle, shimmerAngle - shimmerSpan),
          Math.min(startAngle + outerSweep, shimmerAngle + shimmerSpan),
        );
        ctx.stroke();
        ctx.restore();
      }

      // Luminous Head Orb
      const headAngle = startAngle + outerSweep;
      const hx = ox + Math.cos(headAngle) * outerR;
      const hy = oy + Math.sin(headAngle) * outerR;
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = palette.primary;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(hx, hy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 5. Inner Arc Gauge (Weekly Quota / Model Avg / Decorative Ring)
    const innerR = maxR * 0.72;
    const ix = cx + this.parallaxX * 5;
    const iy = cy + this.parallaxY * 5;
    const innerSweep = (this.displayInnerPct / 100) * Math.PI * 2;

    // Dashed decorative backing ring
    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(this.innerRot);
    ctx.setLineDash([4, 6]);
    ctx.strokeStyle = this.withAlpha(palette.secondary, 0.25);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, innerR + 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Inner track
    ctx.strokeStyle = this.withAlpha(palette.secondary, 0.14);
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(ix, iy, innerR, 0, Math.PI * 2);
    ctx.stroke();

    if (innerSweep > 0.01) {
      ctx.save();
      ctx.strokeStyle = this.hasWeeklyData
        ? palette.secondary
        : this.withAlpha(palette.secondary, 0.75);
      ctx.shadowColor = palette.secondary;
      ctx.shadowBlur = 8;
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(ix, iy, innerR, startAngle, startAngle + innerSweep);
      ctx.stroke();
      ctx.restore();
    }

    // 6. CRITICAL State: Edge Glitch Arcs & Warning Scanline
    if (this.state === 'CRITICAL') {
      if (Math.sin(timeSec * 37) > 0.65) {
        const glitchStart = (timeSec * 7.3) % (Math.PI * 2);
        const glitchOffset = (Math.sin(timeSec * 91) > 0 ? 1 : -1) * 3.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 42, 95, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ox + glitchOffset, oy, outerR + 3, glitchStart, glitchStart + 0.45);
        ctx.stroke();
        ctx.restore();
      }
      // Subtle warning scanline sweep
      const scanGrad = ctx.createLinearGradient(0, this.scanlineY - 8, 0, this.scanlineY + 8);
      scanGrad.addColorStop(0, 'rgba(255, 0, 60, 0)');
      scanGrad.addColorStop(0.5, 'rgba(255, 42, 95, 0.22)');
      scanGrad.addColorStop(1, 'rgba(255, 0, 60, 0)');
      ctx.fillStyle = scanGrad;
      ctx.fillRect(0, this.scanlineY - 8, w, 16);
    }

    // 7. Consumption Shockwaves
    for (const sw of this.shockwaves) {
      ctx.save();
      ctx.strokeStyle = this.withAlpha(sw.color, Math.max(0, sw.alpha));
      ctx.lineWidth = sw.lineWidth;
      ctx.shadowColor = sw.color;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(coreX, coreY, maxR * sw.radiusNorm, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 8. Full-Charge Converging Particles & Ring Flash
    for (const cp of this.chargeParticles) {
      const r = maxR * cp.radiusNorm;
      const px = coreX + Math.cos(cp.angle) * r;
      const py = coreY + Math.sin(cp.angle) * r;
      ctx.save();
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = palette.primary;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(px, py, cp.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (this.flashAlpha > 0) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 255, 255, ${this.flashAlpha * 0.85})`;
      ctx.lineWidth = 10 * this.flashAlpha + 2;
      ctx.shadowColor = palette.primary;
      ctx.shadowBlur = 24;
      ctx.beginPath();
      ctx.arc(ox, oy, outerR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private withAlpha(hexOrRgba: string, alpha: number): string {
    const a = Math.max(0, Math.min(1, alpha));
    if (hexOrRgba.startsWith('rgba(') || hexOrRgba.startsWith('rgb(')) {
      return hexOrRgba;
    }
    const hex = hexOrRgba.replace('#', '');
    if (hex.length !== 6) {
      return `rgba(0, 245, 212, ${a})`;
    }
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
}
