import type { PitchStep } from './types';

/** Number of sharps (positive) or flats (negative) for each supported key. */
const KEY_FIFTHS: Readonly<Record<string, number>> = {
  // major
  Cb: -7, Gb: -6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1,
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7,
  // minor
  Abm: -7, Ebm: -6, Bbm: -5, Fm: -4, Cm: -3, Gm: -2, Dm: -1,
  Am: 0, Em: 1, Bm: 2, 'F#m': 3, 'C#m': 4, 'G#m': 5, 'D#m': 6, 'A#m': 7,
};

const SHARP_ORDER: readonly PitchStep[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER: readonly PitchStep[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

export const SUPPORTED_KEYS: readonly string[] = Object.keys(KEY_FIFTHS);

export function keyFifths(key: string): number {
  const f = KEY_FIFTHS[key];
  if (f === undefined) throw new Error(`Unknown key signature "${key}"`);
  return f;
}

/** Alteration (in semitones) the key signature gives each step. */
export function keyAlterations(key: string): Record<PitchStep, number> {
  const alters: Record<PitchStep, number> = { C: 0, D: 0, E: 0, F: 0, G: 0, A: 0, B: 0 };
  const fifths = keyFifths(key);
  const order = fifths >= 0 ? SHARP_ORDER : FLAT_ORDER;
  const sign = fifths >= 0 ? 1 : -1;
  for (let i = 0; i < Math.abs(fifths); i++) {
    const step = order[i];
    if (step) alters[step] = sign;
  }
  return alters;
}
