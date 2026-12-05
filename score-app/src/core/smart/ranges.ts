import type { Score } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { pitchToMidi } from '../model/pitch';

export interface RangeIssue {
  id: string;
  part: number;
  staff: number;
  measure: number;
  midi: number;
  low: number;
  high: number;
}

/** Notes outside their staff's playable range (e.g. above G4 on a 32-note pedalboard). */
export function rangeIssues(score: Score): RangeIssue[] {
  const out: RangeIssue[] = [];
  score.parts.forEach((part, pi) => {
    const attrs = resolveAttributes(part);
    part.measures.forEach((m, mi) => {
      const key = attrs[mi]?.keySignature ?? 'C';
      m.staves.forEach((sm, si) => {
        const range = part.staves[si]?.range;
        if (!range) return;
        for (const v of sm.voices) {
          for (const e of v) {
            if (e.isRest) continue;
            for (const p of e.pitches) {
              const midi = pitchToMidi(p, key);
              if (midi < range.low || midi > range.high) {
                out.push({ id: e.id, part: pi, staff: si, measure: mi, midi, low: range.low, high: range.high });
                break;
              }
            }
          }
        }
      });
    });
  });
  return out;
}
