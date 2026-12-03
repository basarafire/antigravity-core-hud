import type { BurnRateMetrics, BurnSample } from '../types/quota.js';

const WINDOW_MS = 30 * 60 * 1000; // 30 minutes
const MAX_SAMPLES = 240;

export class BurnRateTracker {
  private samples: BurnSample[] = [];
  private lastPct: number | null = null;

  public reset(): void {
    this.samples = [];
    this.lastPct = null;
  }

  public record(remainingPct: number, timestamp = Date.now()): BurnRateMetrics {
    const clamped = Math.max(0, Math.min(100, remainingPct));
    const deltaPct =
      this.lastPct === null ? 0 : Math.round((clamped - this.lastPct) * 100) / 100;

    // If a large recharge happened, keep a fresh baseline for rate calculation
    // while recording the positive impulse for the oscilloscope
    this.samples.push({
      timestamp,
      remainingPct: clamped,
      deltaPct,
    });
    this.lastPct = clamped;

    this.prune(timestamp);
    return this.getMetrics(clamped, timestamp);
  }

  public recordExplicitDelta(
    remainingPct: number,
    deltaPct: number,
    timestamp = Date.now(),
  ): BurnRateMetrics {
    const clamped = Math.max(0, Math.min(100, remainingPct));
    this.samples.push({
      timestamp,
      remainingPct: clamped,
      deltaPct: Math.round(deltaPct * 100) / 100,
    });
    this.lastPct = clamped;

    this.prune(timestamp);
    return this.getMetrics(clamped, timestamp);
  }

  public getMetrics(currentRemainingPct?: number, now = Date.now()): BurnRateMetrics {
    this.prune(now);

    const latestPct =
      currentRemainingPct ??
      (this.samples.length > 0 ? this.samples[this.samples.length - 1].remainingPct : 100);

    if (this.samples.length < 2) {
      return {
        burnRatePerHour: 0,
        estimatedDepletionMinutes: null,
        isIdle: true,
        samples: [...this.samples],
      };
    }

    // Sum negative consumption deltas since the last recharge event (if any)
    let startIndex = 0;
    for (let i = this.samples.length - 1; i >= 0; i--) {
      if (this.samples[i].deltaPct >= 5) {
        startIndex = i;
        break;
      }
    }

    let totalConsumed = 0;
    let firstConsumedTs: number | null = null;
    for (let i = startIndex + 1; i < this.samples.length; i++) {
      const s = this.samples[i];
      if (s.deltaPct < 0) {
        totalConsumed += Math.abs(s.deltaPct);
        if (firstConsumedTs === null) {
          firstConsumedTs = this.samples[i - 1]?.timestamp ?? s.timestamp;
        }
      }
    }

    if (totalConsumed < 0.05 || firstConsumedTs === null) {
      return {
        burnRatePerHour: 0,
        estimatedDepletionMinutes: null,
        isIdle: true,
        samples: [...this.samples],
      };
    }

    const latestTs = this.samples[this.samples.length - 1].timestamp;
    // Clamp elapsed floor to 60 seconds so a sudden -5% test click shows a realistic pace
    const elapsedMs = Math.max(60 * 1000, latestTs - firstConsumedTs);
    const elapsedHours = elapsedMs / (3600 * 1000);
    const burnPerHour = Math.round((totalConsumed / elapsedHours) * 10) / 10;

    const estimatedDepletionMinutes =
      burnPerHour > 0.1
        ? Math.max(0, Math.round((latestPct / burnPerHour) * 60))
        : null;

    return {
      burnRatePerHour: -burnPerHour,
      estimatedDepletionMinutes,
      isIdle: burnPerHour < 0.1,
      samples: [...this.samples],
    };
  }

  private prune(now: number): void {
    const cutoff = now - WINDOW_MS;
    while (this.samples.length > 0 && this.samples[0].timestamp < cutoff) {
      this.samples.shift();
    }
    if (this.samples.length > MAX_SAMPLES) {
      this.samples.splice(0, this.samples.length - MAX_SAMPLES);
    }
  }
}
