import type { Accidental, NoteEvent, Pitch, PitchStep } from '../model/types';
import { keyAlterations } from '../model/keys';
import { onsets } from '../model/ticks';

export type PrintedAccidental = Exclude<Accidental, null>;

export function alterOf(acc: Accidental): number | null {
  switch (acc) {
    case '#': return 1;
    case 'b': return -1;
    case 'n': return 0;
    case '##': return 2;
    case 'bb': return -2;
    default: return null;
  }
}

export function accidentalForAlter(alter: number): PrintedAccidental {
  switch (alter) {
    case 1: return '#';
    case -1: return 'b';
    case 2: return '##';
    case -2: return 'bb';
    case 0: return 'n';
    default: throw new Error(`Alteration ${alter} has no accidental`);
  }
}

/** Semitone alteration the pitch actually sounds with, given the key. */
export function soundingAlter(p: Pitch, keyAlters: Readonly<Record<PitchStep, number>>): number {
  return alterOf(p.accidental) ?? keyAlters[p.step];
}

const STEP_INDEX: Readonly<Record<PitchStep, number>> = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };

/** Diatonic position, for sorting chord tones bottom to top. */
export function diatonicIndex(p: Pitch): number {
  return p.octave * 7 + STEP_INDEX[p.step];
}

export function sortPitches(pitches: readonly Pitch[]): Pitch[] {
  return [...pitches].sort((a, b) => diatonicIndex(a) - diatonicIndex(b));
}

/**
 * Which accidental to print on every pitch of one staff in one measure.
 * Returns [voice][event][pitch] (pitch order as given), null where nothing is printed.
 *
 * Standard rule: print when the sounding alteration differs from what the key
 * signature or an earlier note on that line in this measure has set. A note tied
 * from the previous one never prints, but still sets the line's state.
 */
export function displayAccidentals(
  voices: readonly (readonly NoteEvent[])[],
  key: string,
): (PrintedAccidental | null)[][][] {
  const keyAlters = keyAlterations(key);
  const result: (PrintedAccidental | null)[][][] = voices.map((v) =>
    v.map((e) => e.pitches.map(() => null)),
  );

  const order: Array<{ onset: number; v: number; e: number }> = [];
  voices.forEach((events, v) => {
    onsets(events).forEach((onset, e) => order.push({ onset, v, e }));
  });
  order.sort((a, b) => a.onset - b.onset || a.v - b.v);

  const lineState = new Map<string, number>();
  for (const { v, e } of order) {
    const ev = voices[v]?.[e];
    if (!ev || ev.isRest) continue;
    ev.pitches.forEach((p, i) => {
      const line = `${p.step}${p.octave}`;
      const alter = soundingAlter(p, keyAlters);
      const current = lineState.get(line) ?? keyAlters[p.step];
      const row = result[v]?.[e];
      if (row && !ev.tieEnd && alter !== current) row[i] = accidentalForAlter(alter);
      lineState.set(line, alter);
    });
  }
  return result;
}
