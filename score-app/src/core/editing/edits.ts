/**
 * Every score edit, as a pure function: (score, edit) -> new score.
 * Inputs are never mutated; untouched branches of the tree are shared.
 */
import type { NoteEvent, Part, Pitch, Score, StaffMeasure, TimeSignature, Tuplet } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { emptyMeasure, newId, rest, splitWritable } from '../model/factory';
import { keyAlterations, keyFifths } from '../model/keys';
import { accidentalFor, diatonicIndex, fromDiatonic, samePitchLine, soundingAlter } from '../model/pitch';
import { measureTicks } from '../model/ticks';
import { isWritable, toWrittenDuration } from '../engraving/durations';
import { indexAtTick, normalizeVoice, onsetOf, writeSpan } from './voice';

export interface Cursor {
  part: number;
  staff: number;
  voice: number;
  measure: number;
  /** Position inside the measure, in ticks. */
  tick: number;
}

export interface EventRef {
  part: number;
  staff: number;
  voice: number;
  measure: number;
  index: number;
  onset: number;
  event: NoteEvent;
}

export type Edit =
  | { type: 'insert'; cursor: Cursor; pitches: Pitch[]; rest: boolean; ticks: number }
  | { type: 'addPitch'; id: string; pitch: Pitch }
  | { type: 'shiftPitch'; id: string; steps: number }
  | { type: 'shiftOctave'; id: string; octaves: number }
  | { type: 'alterPitch'; id: string; delta: 1 | -1 | 'natural' }
  | { type: 'setDuration'; id: string; ticks: number }
  | { type: 'toggleDot'; id: string }
  | { type: 'delete'; id: string }
  | { type: 'toggleTie'; id: string }
  | { type: 'triplet'; id: string }
  | { type: 'setLyric'; id: string; verse: number; text: string }
  | { type: 'insertMeasures'; at: number; count: number }
  | { type: 'deleteMeasure'; at: number }
  | { type: 'setTimeSignature'; at: number; time: TimeSignature }
  | { type: 'setKeySignature'; at: number; key: string }
  | { type: 'setMeta'; title?: string; composer?: string; tempoBpm?: number }
  | { type: 'replace'; score: Score };

export interface EditResult {
  score: Score;
  cursor?: Cursor;
  /** Note to select after the edit; null clears the selection. */
  focusId?: string | null;
  /** Something to tell the user (e.g. why nothing happened). */
  message?: string;
}

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

export const measureCount = (score: Score): number => score.parts[0]?.measures.length ?? 0;

export function capacityAt(score: Score, part: number, measure: number): number {
  const p = score.parts[part];
  if (!p) return 1920;
  const attrs = resolveAttributes(p);
  return attrs[Math.min(measure, attrs.length - 1)]?.capacityTicks ?? 1920;
}

export function keyAt(score: Score, part: number, measure: number): string {
  const p = score.parts[part];
  if (!p) return 'C';
  const attrs = resolveAttributes(p);
  return attrs[Math.min(measure, attrs.length - 1)]?.keySignature ?? 'C';
}

export function voiceEvents(score: Score, part: number, measure: number, staff: number, voice: number): NoteEvent[] {
  const sm = score.parts[part]?.measures[measure]?.staves[staff];
  const events = sm?.voices[voice];
  if (events) return events;
  return [rest(capacityAt(score, part, measure))];
}

export function locate(score: Score, id: string): EventRef | null {
  for (let p = 0; p < score.parts.length; p++) {
    const part = score.parts[p];
    if (!part) continue;
    for (let m = 0; m < part.measures.length; m++) {
      const meas = part.measures[m];
      if (!meas) continue;
      for (let s = 0; s < meas.staves.length; s++) {
        const voices = meas.staves[s]?.voices ?? [];
        for (let v = 0; v < voices.length; v++) {
          const events = voices[v] ?? [];
          let t = 0;
          for (let i = 0; i < events.length; i++) {
            const e = events[i];
            if (!e) continue;
            if (e.id === id) return { part: p, staff: s, voice: v, measure: m, index: i, onset: t, event: e };
            t += e.durationTicks;
          }
        }
      }
    }
  }
  return null;
}

function refAt(score: Score, part: number, staff: number, voice: number, measure: number, index: number): EventRef | null {
  const events = score.parts[part]?.measures[measure]?.staves[staff]?.voices[voice];
  const e = events?.[index];
  if (!events || !e) return null;
  return { part, staff, voice, measure, index, onset: onsetOf(events, index), event: e };
}

/** The event after `ref` in the same staff and voice, crossing barlines. */
export function nextRef(score: Score, ref: EventRef): EventRef | null {
  return (
    refAt(score, ref.part, ref.staff, ref.voice, ref.measure, ref.index + 1) ??
    refAt(score, ref.part, ref.staff, ref.voice, ref.measure + 1, 0)
  );
}

/** The event before `ref` in the same staff and voice, crossing barlines. */
export function prevRef(score: Score, ref: EventRef): EventRef | null {
  if (ref.index > 0) return refAt(score, ref.part, ref.staff, ref.voice, ref.measure, ref.index - 1);
  const prev = score.parts[ref.part]?.measures[ref.measure - 1]?.staves[ref.staff]?.voices[ref.voice];
  if (!prev || prev.length === 0) return null;
  return refAt(score, ref.part, ref.staff, ref.voice, ref.measure - 1, prev.length - 1);
}

/** The last note (not rest) before the cursor in its voice, for smart octave choice. */
export function noteBefore(score: Score, cursor: Cursor): NoteEvent | null {
  for (let m = cursor.measure; m >= 0 && m >= cursor.measure - 8; m--) {
    const events = score.parts[cursor.part]?.measures[m]?.staves[cursor.staff]?.voices[cursor.voice] ?? [];
    let t = 0;
    let found: NoteEvent | null = null;
    for (const e of events) {
      if (m === cursor.measure && t >= cursor.tick) break;
      if (!e.isRest) found = e;
      t += e.durationTicks;
    }
    if (found) return found;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Structural-sharing updates                                          */
/* ------------------------------------------------------------------ */

function withVoices(sm: StaffMeasure, voice: number, events: NoteEvent[], capacity: number): StaffMeasure {
  const voices = sm.voices.slice();
  while (voices.length < voice) voices.push([rest(capacity)]);
  voices[voice] = events;
  return { ...sm, voices };
}

function setVoice(score: Score, part: number, measure: number, staff: number, voice: number, events: NoteEvent[]): Score {
  const cap = capacityAt(score, part, measure);
  return {
    ...score,
    parts: score.parts.map((p, pi) =>
      pi !== part
        ? p
        : {
            ...p,
            measures: p.measures.map((m, mi) =>
              mi !== measure
                ? m
                : { ...m, staves: m.staves.map((s, si) => (si !== staff ? s : withVoices(s, voice, events, cap))) },
            ),
          },
    ),
  };
}

function updateEvent(score: Score, ref: EventRef, fn: (e: NoteEvent) => NoteEvent): Score {
  const events = voiceEvents(score, ref.part, ref.measure, ref.staff, ref.voice).slice();
  const e = events[ref.index];
  if (!e) return score;
  events[ref.index] = fn(e);
  return setVoice(score, ref.part, ref.measure, ref.staff, ref.voice, events);
}

const renumber = (p: Part): Part => ({ ...p, measures: p.measures.map((m, i) => (m.number === i + 1 ? m : { ...m, number: i + 1 })) });

function appendMeasures(score: Score, count: number): Score {
  return {
    ...score,
    parts: score.parts.map((p, pi) => {
      const cap = capacityAt(score, pi, p.measures.length - 1);
      const added = Array.from({ length: count }, (_, i) => emptyMeasure(p, cap, p.measures.length + i + 1));
      return { ...p, measures: [...p.measures, ...added] };
    }),
  };
}

/** Applies fn to the note and every note tied on from it, so ties stay valid. */
function mapTieChain(score: Score, ref: EventRef, fn: (e: NoteEvent) => NoteEvent): Score {
  let s = updateEvent(score, ref, fn);
  let cur: EventRef | null = ref;
  let guard = 0;
  while (cur && cur.event.tieStart && guard++ < 64) {
    const next: EventRef | null = nextRef(s, cur);
    if (!next || next.event.isRest || !next.event.tieEnd) break;
    s = updateEvent(s, next, fn);
    cur = refAt(s, next.part, next.staff, next.voice, next.measure, next.index);
  }
  return s;
}

const clonePitches = (ps: readonly Pitch[]): Pitch[] => ps.map((p) => ({ ...p }));

/* ------------------------------------------------------------------ */
/* Entry                                                               */
/* ------------------------------------------------------------------ */

interface InsertSpec {
  pitches: Pitch[];
  rest: boolean;
  ticks: number;
  keepId?: string;
  lyrics?: string[];
  tieEnd?: boolean;
}

function insertEvent(score: Score, cursor: Cursor, spec: InsertSpec): EditResult {
  if (spec.ticks <= 0 || !Number.isInteger(spec.ticks)) return { score, message: 'Invalid note length' };
  if (!spec.rest && spec.pitches.length === 0) return { score, message: 'A note needs a pitch' };
  let s = score;
  let m = cursor.measure;
  let t = cursor.tick;

  // Typing into an empty triplet slot fills just that slot.
  const here = voiceEvents(s, cursor.part, m, cursor.staff, cursor.voice);
  const hi = indexAtTick(here, t);
  const slot = here[hi];
  if (slot?.tuplet && slot.isRest && onsetOf(here, hi) === t && !spec.keepId) {
    const filled: NoteEvent = spec.rest
      ? slot
      : { id: newId('n'), isRest: false, pitches: clonePitches(spec.pitches), durationTicks: slot.durationTicks, tuplet: { ...slot.tuplet } };
    const events = here.slice();
    events[hi] = filled;
    s = setVoice(s, cursor.part, m, cursor.staff, cursor.voice, events);
    return advance(s, cursor, m, t + slot.durationTicks, spec.rest ? null : filled.id);
  }

  let remaining = spec.ticks;
  let first = true;
  let focusId: string | null = null;
  let guard = 0;
  while (remaining > 0 && guard++ < 200) {
    if (m >= measureCount(s)) s = appendMeasures(s, 1);
    const cap = capacityAt(s, cursor.part, m);
    if (t >= cap) {
      m++;
      t = 0;
      continue;
    }
    const take = Math.min(remaining, cap - t);
    const pieces = splitWritable(take);
    let consumed = 0;
    const evs: NoteEvent[] = pieces.map((d, i) => {
      consumed += d;
      if (spec.rest) return rest(d);
      const isFirst = first && i === 0;
      const isLast = remaining - consumed === 0;
      const e: NoteEvent = {
        id: isFirst && spec.keepId ? spec.keepId : newId('n'),
        isRest: false,
        pitches: clonePitches(spec.pitches),
        durationTicks: d,
      };
      if (!isFirst || spec.tieEnd) e.tieEnd = true;
      if (!isLast) e.tieStart = true;
      if (isFirst && spec.lyrics) e.lyrics = [...spec.lyrics];
      if (isFirst) focusId = e.id;
      return e;
    });
    const voice = voiceEvents(s, cursor.part, m, cursor.staff, cursor.voice);
    s = setVoice(s, cursor.part, m, cursor.staff, cursor.voice, writeSpan(voice, cap, t, evs));
    remaining -= take;
    t += take;
    first = false;
  }
  return advance(s, cursor, m, t, focusId);
}

/** Moves the cursor to (m, t), rolling into the next measure and adding one if needed. */
function advance(score: Score, cursor: Cursor, m: number, t: number, focusId: string | null): EditResult {
  let s = score;
  let cm = m;
  let ct = t;
  if (ct >= capacityAt(s, cursor.part, cm)) {
    cm += 1;
    ct = 0;
    if (cm >= measureCount(s)) s = appendMeasures(s, 1);
  }
  return { score: s, cursor: { ...cursor, measure: cm, tick: ct }, focusId };
}

/* ------------------------------------------------------------------ */
/* Measures, time and key                                              */
/* ------------------------------------------------------------------ */

function insertMeasures(score: Score, at: number, count: number): Score {
  const n = Math.max(1, Math.min(100, count));
  return {
    ...score,
    parts: score.parts.map((p, pi) => {
      const cap = capacityAt(score, pi, Math.max(0, at - 1));
      const added = Array.from({ length: n }, () => emptyMeasure(p, cap, 0));
      const measures = [...p.measures.slice(0, at), ...added, ...p.measures.slice(at)];
      if (at === 0) {
        const oldFirst = measures[n];
        const newFirst = measures[0];
        if (oldFirst && newFirst) {
          if (oldFirst.timeSignature) newFirst.timeSignature = oldFirst.timeSignature;
          if (oldFirst.keySignature) newFirst.keySignature = oldFirst.keySignature;
          const { timeSignature: _t, keySignature: _k, ...rest2 } = oldFirst;
          void _t;
          void _k;
          measures[n] = rest2;
        }
      }
      return renumber({ ...p, measures });
    }),
  };
}

function deleteMeasure(score: Score, at: number): EditResult {
  if (measureCount(score) <= 1) return { score, message: 'A score needs at least one measure' };
  return {
    score: {
      ...score,
      parts: score.parts.map((p) => {
        const gone = p.measures[at];
        const measures = p.measures.filter((_, i) => i !== at);
        const next = measures[at];
        if (gone && next) {
          const patched = { ...next };
          if (gone.timeSignature && !next.timeSignature) patched.timeSignature = gone.timeSignature;
          if (gone.keySignature && !next.keySignature) patched.keySignature = gone.keySignature;
          measures[at] = patched;
        }
        return renumber({ ...p, measures });
      }),
    },
  };
}

function setTimeSignature(score: Score, at: number, time: TimeSignature): EditResult {
  const cap = measureTicks(time);
  let lost = false;
  const parts = score.parts.map((p) => {
    const before = resolveAttributes(p);
    const measures = p.measures.slice();
    const target = measures[at];
    if (!target) return p;
    measures[at] = { ...target, timeSignature: { ...time } };
    // Re-fit every measure until the next explicit time change.
    for (let i = at; i < measures.length; i++) {
      const m = measures[i];
      if (!m) continue;
      if (i > at && m.timeSignature) break;
      const oldCap = before[i]?.capacityTicks ?? cap;
      measures[i] = {
        ...m,
        staves: m.staves.map((sm) => ({
          ...sm,
          voices: sm.voices.map((v) => {
            if (cap < oldCap) {
              let t = 0;
              for (const e of v) {
                if (t + e.durationTicks > cap && !e.isRest) lost = true;
                t += e.durationTicks;
              }
            }
            return normalizeVoice(v, cap);
          }),
        })),
      };
    }
    return { ...p, measures };
  });
  return {
    score: { ...score, parts },
    ...(lost ? { message: 'Notes past the end of the shorter measures were cut.' } : {}),
  };
}

function setKeySignature(score: Score, at: number, key: string): EditResult {
  keyFifths(key);
  return {
    score: {
      ...score,
      parts: score.parts.map((p) => ({
        ...p,
        measures: p.measures.map((m, i) => (i === at ? { ...m, keySignature: key } : m)),
      })),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Dispatcher                                                          */
/* ------------------------------------------------------------------ */

export function applyEdit(score: Score, edit: Edit): EditResult {
  switch (edit.type) {
    case 'insert':
      return insertEvent(score, edit.cursor, { pitches: edit.pitches, rest: edit.rest, ticks: edit.ticks });

    case 'replace':
      return { score: edit.score, focusId: null };

    case 'setMeta': {
      const next: Score = { ...score };
      if (edit.title !== undefined) next.title = edit.title;
      if (edit.composer !== undefined) next.composer = edit.composer;
      if (edit.tempoBpm !== undefined) next.tempoBpm = Math.max(20, Math.min(300, Math.round(edit.tempoBpm)));
      return { score: next };
    }

    case 'insertMeasures':
      return { score: insertMeasures(score, edit.at, edit.count) };
    case 'deleteMeasure':
      return deleteMeasure(score, edit.at);
    case 'setTimeSignature':
      return setTimeSignature(score, edit.at, edit.time);
    case 'setKeySignature':
      return setKeySignature(score, edit.at, edit.key);
    default:
      break;
  }

  // Everything below edits one existing event.
  const ref = locate(score, edit.id);
  if (!ref) return { score, message: 'That note no longer exists' };
  const e = ref.event;
  const cursorHere: Cursor = { part: ref.part, staff: ref.staff, voice: ref.voice, measure: ref.measure, tick: ref.onset };

  switch (edit.type) {
    case 'addPitch': {
      if (e.isRest) {
        return { score: updateEvent(score, ref, (x) => ({ ...x, isRest: false, pitches: [{ ...edit.pitch }] })), focusId: e.id };
      }
      if (e.pitches.some((p) => samePitchLine(p, edit.pitch))) return { score, focusId: e.id };
      return { score: updateEvent(score, ref, (x) => ({ ...x, pitches: [...clonePitches(x.pitches), { ...edit.pitch }] })), focusId: e.id };
    }

    case 'shiftPitch': {
      if (e.isRest) return { score };
      const fn = (x: NoteEvent): NoteEvent => ({
        ...x,
        pitches: x.pitches.map((p) => fromDiatonic(diatonicIndex(p) + edit.steps, null)),
      });
      return { score: mapTieChain(score, ref, fn), focusId: e.id };
    }

    case 'shiftOctave': {
      if (e.isRest) return { score };
      const fn = (x: NoteEvent): NoteEvent => ({
        ...x,
        pitches: x.pitches.map((p) => ({ ...p, octave: Math.max(0, Math.min(9, p.octave + edit.octaves)) })),
      });
      return { score: mapTieChain(score, ref, fn), focusId: e.id };
    }

    case 'alterPitch': {
      if (e.isRest) return { score };
      const key = keyAt(score, ref.part, ref.measure);
      const ka = keyAlterations(key);
      const fn = (x: NoteEvent): NoteEvent => {
        const pitches = clonePitches(x.pitches);
        const i = pitches.length - 1;
        const p = pitches[i];
        if (!p) return x;
        const now = soundingAlter(p, ka);
        const alter = edit.delta === 'natural' ? 0 : Math.max(-2, Math.min(2, now + edit.delta));
        pitches[i] = { ...p, accidental: accidentalFor(p.step, alter, key) };
        return { ...x, pitches };
      };
      return { score: mapTieChain(score, ref, fn), focusId: e.id };
    }

    case 'setDuration': {
      if (e.tuplet) return { score, message: 'Remove the triplet first (press the triplet button again).' };
      const r = insertEvent(score, cursorHere, {
        pitches: e.pitches,
        rest: e.isRest,
        ticks: edit.ticks,
        keepId: e.id,
        ...(e.lyrics ? { lyrics: e.lyrics } : {}),
        ...(e.tieEnd ? { tieEnd: true } : {}),
      });
      return { ...r, cursor: cursorHere, focusId: e.isRest ? null : e.id };
    }

    case 'toggleDot': {
      if (e.tuplet) return { score, message: 'Dots inside triplets are not supported yet.' };
      const d = isWritable(e.durationTicks) ? toWrittenDuration(e) : null;
      let ticks: number;
      if (d && d.dots === 1) ticks = (e.durationTicks * 2) / 3;
      else if (d && d.dots === 2) ticks = (e.durationTicks * 4) / 7;
      else ticks = e.durationTicks * 1.5;
      if (!Number.isInteger(ticks) || !isWritable(ticks)) return { score, message: 'That note cannot take a dot.' };
      return applyEdit(score, { type: 'setDuration', id: e.id, ticks });
    }

    case 'delete': {
      if (e.isRest) return { score, cursor: cursorHere, focusId: null };
      let s = score;
      const prev = prevRef(s, ref);
      if (prev && prev.event.tieStart) s = updateEvent(s, prev, (x) => { const { tieStart: _t, ...r } = x; void _t; return r; });
      if (e.tieStart) {
        const next = nextRef(s, ref);
        if (next && next.event.tieEnd) s = updateEvent(s, next, (x) => { const { tieEnd: _t, ...r } = x; void _t; return r; });
      }
      const events = voiceEvents(s, ref.part, ref.measure, ref.staff, ref.voice).slice();
      const r2: NoteEvent = { ...rest(e.durationTicks), ...(e.tuplet ? { tuplet: { ...e.tuplet } } : {}) };
      events[ref.index] = r2;
      const cap = capacityAt(s, ref.part, ref.measure);
      s = setVoice(s, ref.part, ref.measure, ref.staff, ref.voice, normalizeVoice(events, cap));
      return { score: s, cursor: cursorHere, focusId: null };
    }

    case 'toggleTie': {
      if (e.isRest) return { score, message: 'Select a note to tie.' };
      const next = nextRef(score, ref);
      if (e.tieStart) {
        let s = updateEvent(score, ref, (x) => { const { tieStart: _t, ...r } = x; void _t; return r; });
        if (next && next.event.tieEnd) s = updateEvent(s, next, (x) => { const { tieEnd: _t, ...r } = x; void _t; return r; });
        return { score: s, focusId: e.id };
      }
      if (!next) return { score, message: 'There is nothing after this note to tie to.' };
      let s = updateEvent(score, ref, (x) => ({ ...x, tieStart: true }));
      if (next.event.isRest) {
        // Smart tie: the following rest becomes the continuation of this note.
        s = updateEvent(s, next, (x) => ({ ...x, isRest: false, pitches: clonePitches(e.pitches), tieEnd: true }));
      } else if (next.event.pitches.some((q) => e.pitches.some((p) => samePitchLine(p, q)))) {
        s = updateEvent(s, next, (x) => ({ ...x, tieEnd: true }));
      } else {
        return { score, message: 'A tie needs the same pitch on the next note.' };
      }
      return { score: s, focusId: e.id };
    }

    case 'triplet': {
      const cap = capacityAt(score, ref.part, ref.measure);
      const events = voiceEvents(score, ref.part, ref.measure, ref.staff, ref.voice);
      if (e.tuplet) {
        // Undo the triplet: the group becomes one note (first pitch) of the group's length.
        let start = ref.index;
        while (start > 0 && events[start - 1]?.tuplet) start--;
        let span = 0;
        let i = start;
        while (i < events.length && events[i]?.tuplet && span < (events[start]?.durationTicks ?? 0) * 3) {
          span += events[i]?.durationTicks ?? 0;
          i++;
        }
        const firstNote = events.slice(start, i).find((x) => !x.isRest);
        const onset = onsetOf(events, start);
        const repl: NoteEvent[] = splitWritable(span).map((d, k, arr) => {
          if (!firstNote) return rest(d);
          const out: NoteEvent = { id: k === 0 ? firstNote.id : newId('n'), isRest: false, pitches: clonePitches(firstNote.pitches), durationTicks: d };
          if (k > 0) out.tieEnd = true;
          if (k < arr.length - 1) out.tieStart = true;
          return out;
        });
        const plain = events.slice();
        plain.splice(start, i - start, ...repl);
        const s = setVoice(score, ref.part, ref.measure, ref.staff, ref.voice, normalizeVoice(plain, cap));
        void onset;
        return { score: s, focusId: firstNote?.id ?? null };
      }
      if (e.isRest) return { score, message: 'Select a note to turn into a triplet.' };
      const span = e.durationTicks * 2;
      const each = (span * 2) / 6; // three notes in the time of two: each = span / 3
      if (!Number.isInteger(each) || ref.onset + span > cap) {
        return { score, message: 'Not enough room in this measure for a triplet here.' };
      }
      const t: Tuplet = { actual: 3, normal: 2 };
      const firstEv: NoteEvent = { id: e.id, isRest: false, pitches: clonePitches(e.pitches), durationTicks: each, tuplet: t, ...(e.lyrics ? { lyrics: [...e.lyrics] } : {}) };
      const restA: NoteEvent = { ...rest(each), tuplet: { ...t } };
      const restB: NoteEvent = { ...rest(each), tuplet: { ...t } };
      const s = setVoice(score, ref.part, ref.measure, ref.staff, ref.voice, writeSpan(events, cap, ref.onset, [firstEv, restA, restB]));
      return { score: s, focusId: e.id, cursor: { ...cursorHere, tick: ref.onset + each } };
    }

    case 'setLyric': {
      if (e.isRest) return { score };
      const fn = (x: NoteEvent): NoteEvent => {
        const lyrics = [...(x.lyrics ?? [])];
        while (lyrics.length <= edit.verse) lyrics.push('');
        lyrics[edit.verse] = edit.text;
        while (lyrics.length > 0 && lyrics[lyrics.length - 1] === '') lyrics.pop();
        const { lyrics: _l, ...rest3 } = x;
        void _l;
        return lyrics.length > 0 ? { ...rest3, lyrics } : rest3;
      };
      return { score: updateEvent(score, ref, fn), focusId: e.id };
    }
  }
}

/** Pure reducer form, as required for undo/redo. */
export function scoreReducer(score: Score, edit: Edit): Score {
  return applyEdit(score, edit).score;
}
