import type { Settings } from "./types";
import type { ReactionKind } from "./simulation";

type AudioContextCtor = typeof AudioContext;

/**
 * Tiny original synthesizer for UI/companion sounds. All effects are generated
 * locally with oscillators — no audio files or third-party samples are loaded.
 * Sound is disabled by default and remains silent until the user enables it.
 */
export class CompanionAudio {
  private settings: Settings["sound"];
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private lastFootstepAt = 0;

  constructor(settings: Settings["sound"]) {
    this.settings = settings;
  }

  applySettings(settings: Settings["sound"]): void {
    this.settings = settings;
    if (this.master && this.context) {
      this.master.gain.setTargetAtTime(this.effectiveVolume(), this.context.currentTime, 0.03);
    }
    if (!settings.enabled && this.context) {
      void this.context.suspend().catch(() => undefined);
    }
  }

  private effectiveVolume(): number {
    if (!this.settings.enabled) return 0;
    return 0.42 * Math.max(0, Math.min(1, this.settings.masterVolume));
  }

  private ensureContext(): AudioContext | null {
    if (!this.settings.enabled || this.effectiveVolume() <= 0.0001) return null;
    if (!this.context) {
      const Ctor: AudioContextCtor | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.context = new Ctor();
        this.master = this.context.createGain();
        this.master.gain.value = this.effectiveVolume();
        this.master.connect(this.context.destination);
      } catch {
        this.context = null;
        this.master = null;
        return null;
      }
    }
    if (this.context.state === "suspended") {
      void this.context.resume().catch(() => undefined);
    }
    return this.context;
  }

  private tone(
    ctx: AudioContext,
    frequency: number,
    startOffset: number,
    duration: number,
    peak: number,
    type: OscillatorType = "sine",
    slideTo?: number,
  ): void {
    if (!this.master) return;
    const start = ctx.currentTime + startOffset;
    const end = start + duration;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    if (slideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), end);
    }
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), start + Math.min(0.018, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(start);
    osc.stop(end + 0.03);
  }

  playClick(): void {
    if (!this.settings.clickSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 820, 0, 0.09, 0.16, "sine", 1120);
    this.tone(ctx, 1640, 0.012, 0.06, 0.045, "triangle");
  }

  playReaction(kind: ReactionKind): void {
    if (!this.settings.reactionSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    switch (kind) {
      case "slapLeft":
        this.tone(ctx, 240, 0, 0.09, 0.11, "triangle", 120);
        this.tone(ctx, 720, 0.004, 0.045, 0.04, "sine", 480);
        break;
      case "slapRight":
        this.tone(ctx, 200, 0, 0.1, 0.11, "triangle", 95);
        this.tone(ctx, 820, 0.006, 0.05, 0.035, "sine", 540);
        break;
      case "catch":
        this.tone(ctx, 440, 0, 0.085, 0.09, "triangle", 330);
        this.tone(ctx, 660, 0.012, 0.09, 0.06, "sine", 495);
        break;
      case "swipeUp":
        this.tone(ctx, 587.33, 0, 0.09, 0.065, "sine", 987.77);
        break;
      case "swipeDown":
        this.tone(ctx, 880, 0, 0.09, 0.065, "sine", 523.25);
        break;
      case "shoeThrow":
        // Quick wind-up whoosh and a soft pop as the shoe leaves her hand.
        this.tone(ctx, 340, 0, 0.1, 0.05, "sine", 920);
        this.tone(ctx, 190, 0.1, 0.16, 0.05, "triangle", 110);
        break;
      case "shoePickup":
        // Happy two-note chime for slipping the shoe back on.
        this.tone(ctx, 523.25, 0, 0.11, 0.06, "sine", 659.25);
        this.tone(ctx, 783.99, 0.1, 0.18, 0.055, "sine");
        break;
      case "dizzy":
        this.tone(ctx, 659.25, 0, 0.16, 0.07, "sine", 523.25);
        this.tone(ctx, 523.25, 0.16, 0.16, 0.065, "sine", 415.3);
        this.tone(ctx, 415.3, 0.32, 0.18, 0.06, "sine", 311.13);
        this.tone(ctx, 150, 0.62, 0.13, 0.09, "triangle", 70);
        break;
      case "carry":
        // White-glove collar pinch: a quick soft lift whoosh.
        this.tone(ctx, 300, 0, 0.12, 0.055, "sine", 560);
        this.tone(ctx, 520, 0.05, 0.1, 0.04, "triangle", 740);
        break;
      case "grab":
        // Two-handed grip: a soft determined "hmph" and a short scuff as the
        // shoes plant together.
        this.tone(ctx, 210, 0, 0.12, 0.085, "triangle", 150);
        this.tone(ctx, 320, 0.03, 0.08, 0.045, "sine", 260);
        break;
      case "steal":
        // Sneaky little "hee-hee" chirp as she snatches the cursor and skips off.
        this.tone(ctx, 660, 0, 0.07, 0.045, "sine", 880);
        this.tone(ctx, 880, 0.075, 0.07, 0.04, "sine", 740);
        this.tone(ctx, 740, 0.16, 0.12, 0.045, "triangle", 988);
        break;
      case "whistle":
        // Caught in the act: two light, airy rising whistle notes.
        this.tone(ctx, 1046.5, 0, 0.17, 0.038, "sine", 1318.5);
        this.tone(ctx, 1174.66, 0.24, 0.22, 0.034, "sine", 1396.91);
        break;
    }
  }

  /**
   * Right-button hold call: one original synthesized two-syllable "up-pies"
   * coo. The supplied Uppies pack intentionally contains no recording, so no
   * external audio is downloaded and no TTS is used; this is generated once by
   * the existing Web Audio synthesizer at the user's current volume and mute.
   */
  playUppies(): void {
    if (!this.settings.reactionSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 520, 0, 0.15, 0.105, "triangle", 840);
    this.tone(ctx, 760, 0.16, 0.25, 0.095, "sine", 1140);
    this.tone(ctx, 1520, 0.16, 0.22, 0.022, "triangle", 1980);
  }

  /** Letting go of a haul: a quiet breathy sigh as her weight settles back. */
  playPullRelease(): void {
    if (!this.settings.reactionSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 380, 0, 0.16, 0.045, "sine", 220);
    this.tone(ctx, 140, 0.05, 0.12, 0.05, "triangle", 85);
  }

  playFootstep(running: boolean): void {
    if (!this.settings.movementSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = performance.now();
    if (now - this.lastFootstepAt < 85) return;
    this.lastFootstepAt = now;
    const base = running ? 118 : 92;
    this.tone(ctx, base, 0, 0.075, running ? 0.055 : 0.035, "triangle", base * 0.62);
    this.tone(ctx, base * 2.2, 0.005, 0.04, 0.018, "sine");
  }

  playSleep(): void {
    if (!this.settings.sleepSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 523.25, 0, 0.32, 0.07, "sine");
    this.tone(ctx, 440, 0.26, 0.34, 0.06, "sine");
    this.tone(ctx, 349.23, 0.54, 0.5, 0.055, "sine");
  }

  playWake(): void {
    if (!this.settings.sleepSound) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.tone(ctx, 392, 0, 0.11, 0.055, "sine", 587.33);
  }

  dispose(): void {
    const ctx = this.context;
    this.context = null;
    this.master = null;
    if (ctx) {
      void ctx.close().catch(() => undefined);
    }
  }
}
