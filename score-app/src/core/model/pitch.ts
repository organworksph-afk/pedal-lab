import type { Accidental, Clef, Pitch, PitchStep } from './types';
import { keyAlterations, keyFifths } from './keys';

export const STEPS: readonly PitchStep[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SEMITONE: Readonly<Record<PitchStep, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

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

/** Semitone alteration the pitch sounds with, given the key's alterations. */
export function soundingAlter(p: Pitch, keyAlters: Readonly<Record<PitchStep, number>>): number {
  return alterOf(p.accidental) ?? keyAlters[p.step];
}

/** Accidental to store for a wanted alteration: null when the key already gives it. */
export function accidentalFor(step: PitchStep, alter: number, key: string): Accidental {
  return keyAlterations(key)[step] === alter ? null : accidentalForAlter(alter);
}

export function diatonicIndex(p: Pitch): number {
  return p.octave * 7 + STEPS.indexOf(p.step);
}

export function fromDiatonic(index: number, accidental: Accidental = null): Pitch {
  const octave = Math.floor(index / 7);
  const step = STEPS[((index % 7) + 7) % 7] ?? 'C';
  return { step, accidental, octave };
}

export function sortPitches(pitches: readonly Pitch[]): Pitch[] {
  return [...pitches].sort((a, b) => diatonicIndex(a) - diatonicIndex(b));
}

export function samePitchLine(a: Pitch, b: Pitch): boolean {
  return a.step === b.step && a.octave === b.octave;
}

export function pitchToMidi(p: Pitch, key: string): number {
  return (p.octave + 1) * 12 + SEMITONE[p.step] + soundingAlter(p, keyAlterations(key));
}

/** Spells a MIDI note in the given key, preferring notes the key already contains. */
export function midiToPitch(midi: number, key: string): Pitch {
  const ka = keyAlterations(key);
  const sharpKey = keyFifths(key) >= 0;
  let best: { p: Pitch; cost: number } | null = null;
  for (const step of STEPS) {
    for (let alter = -2; alter <= 2; alter++) {
      const base = midi - alter - SEMITONE[step];
      if (base % 12 !== 0) continue;
      const octave = base / 12 - 1;
      let cost: number;
      if (alter === ka[step]) cost = 0;
      else if (alter === 0) cost = 1;
      else if (Math.abs(alter) === 1) cost = (alter > 0) === sharpKey ? 2 : 3;
      else cost = 9;
      if (!best || cost < best.cost) {
        best = { p: { step, octave, accidental: alter === ka[step] ? null : accidentalForAlter(alter) }, cost };
      }
    }
  }
  if (!best) throw new Error(`Cannot spell MIDI ${midi}`);
  return best.p;
}

/** The octave of `step` closest to the reference pitch (Sibelius-style smart octave). */
export function nearestPitch(step: PitchStep, reference: Pitch): Pitch {
  const ref = diatonicIndex(reference);
  const s = STEPS.indexOf(step);
  let bestIndex = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let o = reference.octave - 1; o <= reference.octave + 1; o++) {
    const idx = o * 7 + s;
    const d = Math.abs(idx - ref);
    if (d < bestDist) {
      bestDist = d;
      bestIndex = idx;
    }
  }
  return fromDiatonic(bestIndex, null);
}

/** Pitch on the middle staff line, used as the starting point for entry. */
export function middleLinePitch(clef: Clef): Pitch {
  switch (clef) {
    case 'bass': return { step: 'D', octave: 3, accidental: null };
    case 'alto': return { step: 'C', octave: 4, accidental: null };
    case 'tenor': return { step: 'A', octave: 3, accidental: null };
    default: return { step: 'B', octave: 4, accidental: null };
  }
}

/** Diatonic index of the top staff line for each clef (VexFlow line 0). */
export function topLineIndex(clef: Clef): number {
  switch (clef) {
    case 'bass': return 3 * 7 + 5; // A3
    case 'alto': return 4 * 7 + 4; // G4
    case 'tenor': return 4 * 7 + 2; // E4
    default: return 5 * 7 + 3; // F5
  }
}

export function pitchName(p: Pitch, key: string): string {
  const alter = soundingAlter(p, keyAlterations(key));
  const sign = alter === 1 ? '♯' : alter === -1 ? '♭' : alter === 2 ? '𝄪' : alter === -2 ? '𝄫' : '';
  return `${p.step}${sign}${p.octave}`;
}
