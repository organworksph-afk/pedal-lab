import type { NoteEvent, TimeSignature } from './types';

/** Ticks per quarter note. Every duration in the app is an integer multiple of this grid. */
export const PPQ = 480;
export const WHOLE_TICKS = PPQ * 4;

const VALID_BEAT_TYPES: readonly number[] = [1, 2, 4, 8, 16, 32];

/** Total ticks one measure holds, e.g. 4/4 = 1920, 3/4 = 1440, 6/8 = 1440. */
export function measureTicks(ts: TimeSignature): number {
  if (!Number.isInteger(ts.beats) || ts.beats < 1) {
    throw new Error(`Time signature needs a whole number of beats, got ${ts.beats}`);
  }
  if (!VALID_BEAT_TYPES.includes(ts.beatType)) {
    throw new Error(`Time signature beat type must be 1, 2, 4, 8, 16 or 32, got ${ts.beatType}`);
  }
  return (WHOLE_TICKS / ts.beatType) * ts.beats;
}

/** Sum of sounding ticks in a voice. */
export function voiceTicks(events: readonly NoteEvent[]): number {
  let total = 0;
  for (const e of events) total += e.durationTicks;
  return total;
}

/** Start tick of each event within its voice. */
export function onsets(events: readonly NoteEvent[]): number[] {
  const out: number[] = [];
  let t = 0;
  for (const e of events) {
    out.push(t);
    t += e.durationTicks;
  }
  return out;
}

export function assertTicks(value: number, what: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${what} must be a positive whole number of ticks, got ${value}`);
  }
}
