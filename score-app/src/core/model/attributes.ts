import type { Clef, Part, TimeSignature } from './types';
import { keyFifths } from './keys';
import { measureTicks } from './ticks';

export const DEFAULT_TIME: TimeSignature = { beats: 4, beatType: 4 };
export const DEFAULT_KEY = 'C';

/** The time, key and clefs in force for one measure, carried forward from earlier changes. */
export interface MeasureAttributes {
  timeSignature: TimeSignature;
  keySignature: string;
  /** One per staff. */
  clefs: Clef[];
  capacityTicks: number;
  timeChanged: boolean;
  keyChanged: boolean;
  /** One per staff. */
  clefChanged: boolean[];
}

function sameTime(a: TimeSignature, b: TimeSignature): boolean {
  return a.beats === b.beats && a.beatType === b.beatType;
}

/** Resolves every measure of a part. Throws on malformed structure. */
export function resolveAttributes(part: Part): MeasureAttributes[] {
  let time = DEFAULT_TIME;
  let key = DEFAULT_KEY;
  let clefs = part.staves.map((s) => s.clef);
  const out: MeasureAttributes[] = [];

  part.measures.forEach((m, i) => {
    if (m.staves.length !== part.staves.length) {
      throw new Error(
        `${part.name}, measure ${m.number}: has ${m.staves.length} staves, the part has ${part.staves.length}`,
      );
    }
    const first = i === 0;

    const nextTime = m.timeSignature ?? time;
    measureTicks(nextTime); // validates
    const timeChanged = first || !sameTime(nextTime, time);
    time = nextTime;

    const nextKey = m.keySignature ?? key;
    keyFifths(nextKey); // validates
    const keyChanged = first || nextKey !== key;
    key = nextKey;

    const nextClefs = clefs.map((c, s) => m.staves[s]?.clef ?? c);
    const clefChanged = nextClefs.map((c, s) => first || c !== clefs[s]);
    clefs = nextClefs;

    out.push({
      timeSignature: time,
      keySignature: key,
      clefs,
      capacityTicks: measureTicks(time),
      timeChanged,
      keyChanged,
      clefChanged,
    });
  });
  return out;
}
