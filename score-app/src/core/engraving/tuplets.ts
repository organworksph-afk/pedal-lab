import type { NoteEvent } from '../model/types';
import { writtenTicks } from './durations';

export interface TupletGroup {
  /** Index of the first event in the voice. */
  start: number;
  /** Index of the last event, inclusive. */
  end: number;
  actual: number;
  normal: number;
}

/**
 * Groups consecutive tuplet events into brackets.
 * A group closes when its written length equals `actual` times its shortest note,
 * so 3 eighths, quarter + eighth, and 3 sixteenths each make one triplet.
 * An unfinished group at the end of the voice is still bracketed.
 */
export function groupTuplets(events: readonly NoteEvent[]): TupletGroup[] {
  const groups: TupletGroup[] = [];
  let i = 0;
  while (i < events.length) {
    const t = events[i]?.tuplet;
    if (!t) {
      i++;
      continue;
    }
    let written = 0;
    let shortest = Number.POSITIVE_INFINITY;
    let j = i;
    let closedAt = -1;
    for (; j < events.length; j++) {
      const e = events[j];
      if (!e?.tuplet || e.tuplet.actual !== t.actual || e.tuplet.normal !== t.normal) break;
      const w = writtenTicks(e);
      written += w;
      shortest = Math.min(shortest, w);
      if (written === t.actual * shortest) {
        closedAt = j;
        break;
      }
    }
    const end = closedAt >= 0 ? closedAt : j - 1;
    groups.push({ start: i, end, actual: t.actual, normal: t.normal });
    i = end + 1;
  }
  return groups;
}
