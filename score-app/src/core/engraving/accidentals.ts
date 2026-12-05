import type { NoteEvent } from '../model/types';
import { keyAlterations } from '../model/keys';
import { onsets } from '../model/ticks';
import { accidentalForAlter, soundingAlter, type PrintedAccidental } from '../model/pitch';

export { alterOf, accidentalForAlter, soundingAlter, diatonicIndex, sortPitches } from '../model/pitch';
export type { PrintedAccidental } from '../model/pitch';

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
