import type { NoteEvent } from '../model/types';
import { assertTicks } from '../model/ticks';

export type VexDurationType = 'w' | 'h' | 'q' | '8' | '16' | '32' | '64';

export interface WrittenDuration {
  type: VexDurationType;
  dots: 0 | 1 | 2;
}

const BASES: ReadonlyArray<readonly [VexDurationType, number]> = [
  ['w', 1920],
  ['h', 960],
  ['q', 480],
  ['8', 240],
  ['16', 120],
  ['32', 60],
  ['64', 30],
];

/** Written ticks -> note value. Built once from the integer grid; nothing is rounded. */
const TABLE: ReadonlyMap<number, WrittenDuration> = (() => {
  const m = new Map<number, WrittenDuration>();
  for (const [type, base] of BASES) {
    const variants: ReadonlyArray<readonly [0 | 1 | 2, number]> = [
      [0, base],
      [1, base + base / 2],
      [2, base + base / 2 + base / 4],
    ];
    for (const [dots, ticks] of variants) {
      if (Number.isInteger(ticks) && !m.has(ticks)) m.set(ticks, { type, dots });
    }
  }
  return m;
})();

/** The ticks the note is written as. Equal to durationTicks unless it is in a tuplet. */
export function writtenTicks(e: Pick<NoteEvent, 'durationTicks' | 'tuplet'>): number {
  assertTicks(e.durationTicks, 'durationTicks');
  if (!e.tuplet) return e.durationTicks;
  const { actual, normal } = e.tuplet;
  if (!Number.isInteger(actual) || !Number.isInteger(normal) || actual < 1 || normal < 1) {
    throw new Error(`Tuplet ratio must be whole numbers, got ${actual}:${normal}`);
  }
  const scaled = e.durationTicks * actual;
  if (scaled % normal !== 0) {
    throw new Error(
      `${e.durationTicks} ticks in a ${actual}:${normal} tuplet is not a whole number of written ticks`,
    );
  }
  return scaled / normal;
}

export function toWrittenDuration(e: Pick<NoteEvent, 'durationTicks' | 'tuplet'>): WrittenDuration {
  const w = writtenTicks(e);
  const d = TABLE.get(w);
  if (!d) {
    throw new Error(
      `${w} written ticks is not a single note value (whole to 64th, up to two dots). Split it into tied notes.`,
    );
  }
  return d;
}

/** True if a single (possibly dotted) note can show this many written ticks. */
export function isWritable(ticks: number): boolean {
  return TABLE.has(ticks);
}
