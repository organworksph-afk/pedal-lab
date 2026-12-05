/**
 * Tone.js playback. Every note and every visual callback is scheduled on the
 * Transport (PPQ 480, so Transport ticks equal score ticks). No setTimeout or
 * setInterval anywhere in the timing path.
 */
import * as Tone from 'tone';
import type { PlaySchedule, StaffChannel } from './schedule';

type Trigger = (midi: number, seconds: number, time: number, velocity: number) => void;

interface Voice {
  trigger: Trigger;
  release: () => void;
  dispose: () => void;
}

const ORGAN_SAMPLES = (prefix: string): Record<string, string> => ({
  'F#1': `${prefix}-030.wav`,
  'F#2': `${prefix}-042.wav`,
  'F#3': `${prefix}-054.wav`,
  'F#4': `${prefix}-066.wav`,
});

const noteName = (midi: number): string => Tone.Frequency(midi, 'midi').toNote();

function synthVoice(kind: 'piano' | 'choir' | 'organ', out: Tone.ToneAudioNode): Voice {
  const synth =
    kind === 'piano'
      ? new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'triangle' }, envelope: { attack: 0.005, decay: 0.4, sustain: 0.15, release: 1.2 } })
      : kind === 'choir'
        ? new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'sine' }, envelope: { attack: 0.12, decay: 0.2, sustain: 0.8, release: 0.6 } })
        : new Tone.PolySynth(Tone.Synth, { oscillator: { type: 'fatsine', count: 3, spread: 12 }, envelope: { attack: 0.03, decay: 0.1, sustain: 0.9, release: 0.25 } });
  synth.volume.value = -10;
  synth.connect(out);
  return {
    trigger: (midi, seconds, time, velocity) => synth.triggerAttackRelease(noteName(midi), seconds, time, velocity),
    release: () => synth.releaseAll(),
    dispose: () => synth.dispose(),
  };
}

function samplerVoice(prefix: string, baseUrl: string, out: Tone.ToneAudioNode, octaves: number[]): Promise<Voice> {
  return new Promise((resolve, reject) => {
    const sampler = new Tone.Sampler({
      urls: ORGAN_SAMPLES(prefix),
      baseUrl,
      attack: 0.02,
      release: 0.25,
      onload: () =>
        resolve({
          trigger: (midi, seconds, time, velocity) => {
            for (const o of octaves) sampler.triggerAttackRelease(noteName(midi + o * 12), seconds, time, velocity);
          },
          release: () => sampler.releaseAll(),
          dispose: () => sampler.dispose(),
        }),
      onerror: (err) => {
        sampler.dispose();
        reject(err);
      },
    });
    sampler.volume.value = -6;
    sampler.connect(out);
  });
}

export class PlaybackEngine {
  private bus: Tone.Reverb | null = null;
  private voices = new Map<string, Voice>();
  private loading: Promise<void> | null = null;
  private scheduledIds: number[] = [];
  private playing = false;
  /** 'samples' when the GrandOrgue pipe samples loaded, 'synth' when we fell back. */
  sound: 'samples' | 'synth' | 'none' = 'none';

  constructor(private readonly baseUrl: string) {}

  /** Must be called from a click or key press (browsers require a gesture for audio). */
  async ensureStarted(): Promise<void> {
    await Tone.start();
    if (!this.loading) this.loading = this.load();
    await this.loading;
  }

  private async load(): Promise<void> {
    const transport = Tone.getTransport();
    transport.PPQ = 480;
    this.bus = new Tone.Reverb({ decay: 3.2, wet: 0.28 }).toDestination();
    const bus = this.bus;
    try {
      const [manual, pedal] = await Promise.all([
        samplerVoice('montre8', this.baseUrl, bus, [0]),
        samplerVoice('bourdon8', this.baseUrl, bus, [0, -1]),
      ]);
      this.voices.set('organ-manual', manual);
      this.voices.set('organ-pedal', pedal);
      this.sound = 'samples';
    } catch {
      this.voices.set('organ-manual', synthVoice('organ', bus));
      this.voices.set('organ-pedal', synthVoice('organ', bus));
      this.sound = 'synth';
    }
    this.voices.set('piano', synthVoice('piano', bus));
    this.voices.set('choir', synthVoice('choir', bus));
  }

  private voiceFor(ch: StaffChannel | undefined, isPedal: boolean): Voice | undefined {
    const inst = ch?.instrument ?? 'church_organ';
    if (inst.includes('piano')) return this.voices.get('piano');
    if (inst.includes('choir') || inst.includes('voice')) return this.voices.get('choir');
    return this.voices.get(isPedal ? 'organ-pedal' : 'organ-manual');
  }

  /** Short sound when a note is entered or dragged. */
  preview(midi: number, instrument: string, isPedal: boolean, seconds = 0.45): void {
    if (this.playing || this.sound === 'none') return;
    const v = this.voiceFor({ part: 0, staff: 0, channel: 0, instrument }, isPedal);
    v?.trigger(midi, seconds, Tone.now() + 0.01, 0.7);
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /** Current Transport position in score ticks. */
  currentTick(): number {
    return Tone.getTransport().ticks;
  }

  async play(
    schedule: PlaySchedule,
    tempoBpm: number,
    fromTick: number,
    pedalStaves: ReadonlySet<string>,
    onNotes: (ids: string[], on: boolean) => void,
    onEnd: () => void,
  ): Promise<void> {
    await this.ensureStarted();
    this.stop();
    const transport = Tone.getTransport();
    const draw = Tone.getDraw();
    transport.bpm.value = tempoBpm;
    const secondsPerTick = 60 / (tempoBpm * 480);

    const byTick = new Map<number, PlaySchedule['notes']>();
    for (const n of schedule.notes) {
      if (n.tick + n.durationTicks <= fromTick) continue;
      const list = byTick.get(n.tick) ?? [];
      list.push(n);
      byTick.set(n.tick, list);
    }

    for (const [tick, notes] of byTick) {
      const id = transport.schedule((time) => {
        const ids: string[] = [];
        for (const n of notes) {
          const ch = schedule.channels.find((c) => c.part === n.part && c.staff === n.staff);
          const v = this.voiceFor(ch, pedalStaves.has(`${n.part}:${n.staff}`));
          const start = Math.max(tick, fromTick);
          v?.trigger(n.midi, (n.tick + n.durationTicks - start) * secondsPerTick, time, n.velocity);
          ids.push(...n.ids);
        }
        draw.schedule(() => onNotes(ids, true), time);
      }, `${tick}i`);
      this.scheduledIds.push(id);
      const offTick = Math.max(...notes.map((n) => n.tick + n.durationTicks));
      const offId = transport.schedule((time) => {
        draw.schedule(() => onNotes(notes.flatMap((n) => n.ids), false), time);
      }, `${offTick}i`);
      this.scheduledIds.push(offId);
    }

    const endId = transport.schedule((time) => {
      draw.schedule(() => {
        this.stop();
        onEnd();
      }, time);
    }, `${schedule.totalTicks}i`);
    this.scheduledIds.push(endId);

    this.playing = true;
    transport.start('+0.05', `${fromTick}i`);
  }

  stop(): void {
    const transport = Tone.getTransport();
    transport.stop();
    for (const id of this.scheduledIds) transport.clear(id);
    this.scheduledIds = [];
    transport.cancel(0);
    for (const v of this.voices.values()) v.release();
    this.playing = false;
  }
}
