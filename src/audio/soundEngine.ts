// Lightweight procedural Web Audio synthesizer for medieval fanfare & combat cues

class SoundEngine {
  private ctx: AudioContext | null = null;
  public enabled = false;

  private ensureContext(): AudioContext | null {
    if (!this.enabled || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private playTone(freq: number, duration: number, type: OscillatorType, volume: number, delay = 0): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  public playAgeUp(): void {
    this.playTone(392.0, 0.25, 'triangle', 0.07, 0);
    this.playTone(493.88, 0.25, 'triangle', 0.07, 0.14);
    this.playTone(587.33, 0.45, 'triangle', 0.09, 0.28);
  }

  public playRelicCapture(): void {
    this.playTone(523.25, 0.2, 'sine', 0.06, 0);
    this.playTone(659.25, 0.25, 'sine', 0.06, 0.11);
    this.playTone(783.99, 0.4, 'sine', 0.07, 0.22);
  }

  public playWonderHorn(): void {
    this.playTone(196.0, 0.7, 'sawtooth', 0.05, 0);
    this.playTone(293.66, 0.9, 'triangle', 0.07, 0.12);
  }

  public playVictory(): void {
    const notes = [392.0, 493.88, 587.33, 783.99];
    notes.forEach((n, idx) => {
      this.playTone(n, idx === 3 ? 0.85 : 0.24, 'triangle', 0.08, idx * 0.14);
    });
  }
}

export const soundEngine = new SoundEngine();
