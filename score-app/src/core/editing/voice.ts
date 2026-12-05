/**
 * Pure operations on one voice inside one measure. Every function returns a
 * new array whose ticks add up to exactly `capacity`.
 */
import type { NoteEvent } from '../model/types';
import { restFill, splitWritable, newId } from '../model/factory';
import { groupTuplets } from '../engraving/tuplets';

interface Span {
  start: number;
  end: number;
}

/** Tick spans of each tuplet group in the voice. */
function tupletSpans(events: readonly NoteEvent[]): Span[] {
  const starts: number[] = [];
  let t = 0;
  for (const e of events) {
    starts.push(t);
    t += e.durationTicks;
  }
  return groupTuplets(events).map((g) => {
    const s = starts[g.start] ?? 0;
    const last = events[g.end];
    const e = (starts[g.end] ?? 0) + (last?.durationTicks ?? 0);
    return { start: s, end: e };
  });
}

/** Pieces of a note cut down to `ticks`, tied together, keeping pitches and lyrics on the first. */
function trimmedNote(e: NoteEvent, ticks: number, keepTieStart: boolean): NoteEvent[] {
  const pieces = splitWritable(ticks);
  return pieces.map((d, i) => {
    const first = i === 0;
    const last = i === pieces.length - 1;
    const out: NoteEvent = {
      id: first ? e.id : newId('n'),
      isRest: false,
      pitches: e.pitches.map((p) => ({ ...p })),
      durationTicks: d,
    };
    if ((first && e.tieEnd) || !first) out.tieEnd = true;
    if (!last || (last && keepTieStart && e.tieStart)) out.tieStart = true;
    if (first && e.lyrics) out.lyrics = [...e.lyrics];
    return out;
  });
}

/**
 * Merges runs of plain rests and re-fills them on the beat grid, turns
 * all-rest tuplet groups back into plain rests, and pads or trims to capacity.
 */
export function normalizeVoice(events: readonly NoteEvent[], capacity: number): NoteEvent[] {
  // All-rest tuplet groups become plain rests.
  const groups = groupTuplets(events);
  const plain = new Set<number>();
  for (const g of groups) {
    let allRests = true;
    for (let i = g.start; i <= g.end; i++) if (!events[i]?.isRest) allRests = false;
    if (allRests) for (let i = g.start; i <= g.end; i++) plain.add(i);
  }

  const out: NoteEvent[] = [];
  let t = 0;
  let runStart = -1;
  const flush = (end: number): void => {
    if (runStart >= 0) {
      out.push(...restFill(runStart, end, capacity));
      runStart = -1;
    }
  };
  events.forEach((e, i) => {
    if (t >= capacity) return;
    const end = Math.min(t + e.durationTicks, capacity);
    const isPlainRest = e.isRest && (!e.tuplet || plain.has(i));
    if (isPlainRest) {
      if (runStart < 0) runStart = t;
    } else {
      flush(t);
      if (end - t === e.durationTicks) out.push(e);
      else if (e.isRest) out.push(...restFill(t, end, capacity));
      else out.push(...trimmedNote(e, end - t, false));
    }
    t = end;
  });
  if (t < capacity) {
    if (runStart < 0) runStart = t;
    t = capacity;
  }
  flush(capacity);
  return out;
}

/**
 * Overwrites [start, start + length of newEvents) with newEvents, Finale-style.
 * Notes cut at the front keep their pitch (shortened); anything cut at the back
 * becomes rest. A tuplet group touched by the region is replaced whole.
 */
export function writeSpan(
  events: readonly NoteEvent[],
  capacity: number,
  start: number,
  newEvents: readonly NoteEvent[],
): NoteEvent[] {
  const length = newEvents.reduce((s, e) => s + e.durationTicks, 0);
  const end = start + length;
  if (start < 0 || end > capacity) throw new Error('Write goes past the end of the measure');

  let rs = start;
  let re = end;
  for (const g of tupletSpans(events)) {
    if (g.start < re && g.end > rs) {
      rs = Math.min(rs, g.start);
      re = Math.max(re, g.end);
    }
  }

  const before: NoteEvent[] = [];
  const after: NoteEvent[] = [];
  let t = 0;
  for (const e of events) {
    const o = t;
    const oe = t + e.durationTicks;
    t = oe;
    if (oe <= rs) {
      before.push(e);
      continue;
    }
    if (o >= re) {
      after.push(e);
      continue;
    }
    if (o < rs) {
      if (e.isRest) before.push(...restFill(o, rs, capacity));
      else before.push(...trimmedNote(e, rs - o, false));
    }
    if (oe > re) after.push(...restFill(re, oe, capacity));
  }

  const merged = [
    ...before,
    ...restFill(rs, start, capacity),
    ...newEvents,
    ...restFill(end, re, capacity),
    ...after,
  ];
  return normalizeVoice(merged, capacity);
}

export function onsetOf(events: readonly NoteEvent[], index: number): number {
  let t = 0;
  for (let i = 0; i < index; i++) t += events[i]?.durationTicks ?? 0;
  return t;
}

/** Index of the event that covers tick `tick` (or the last event). */
export function indexAtTick(events: readonly NoteEvent[], tick: number): number {
  let t = 0;
  for (let i = 0; i < events.length; i++) {
    const d = events[i]?.durationTicks ?? 0;
    if (tick < t + d) return i;
    t += d;
  }
  return Math.max(0, events.length - 1);
}
