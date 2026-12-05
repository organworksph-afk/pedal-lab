/**
 * Auto-harmonize: turns the melody (top voice) into four-part harmony.
 *
 * 1. Chord choice: for every melody note, the diatonic triads that contain it are
 *    scored (common chords, good progressions, a V-I cadence at the end) and the
 *    best path through the whole melody is found with dynamic programming.
 * 2. Voicing: each chord is voiced by searching alto/tenor/bass positions that
 *    move least, keep the 3rd, avoid doubling the leading tone and never make
 *    parallel fifths or octaves.
 * The harmony copies the melody's rhythm (hymn style). Pure function.
 */
import type { NoteEvent, Pitch, PitchStep, Score } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { keyAlterations } from '../model/keys';
import { STEPS, accidentalFor, diatonicIndex, pitchToMidi } from '../model/pitch';
import { newId, rest } from '../model/factory';

interface VoiceRef {
  part: number;
  staff: number;
  voice: number;
}
interface Layout {
  s: VoiceRef;
  a: VoiceRef;
  t: VoiceRef;
  b: VoiceRef;
}

const RANGE = { a: [55, 74], t: [48, 69], b: [38, 62] } as const;
const SEMITONE: Readonly<Record<PitchStep, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function harmonyLayout(score: Score): Layout | null {
  const parts = score.parts;
  if (parts.length === 1) {
    const n = parts[0]?.staves.length ?? 0;
    if (n === 3) return { s: { part: 0, staff: 0, voice: 0 }, a: { part: 0, staff: 0, voice: 1 }, t: { part: 0, staff: 1, voice: 0 }, b: { part: 0, staff: 2, voice: 0 } };
    if (n === 2) return { s: { part: 0, staff: 0, voice: 0 }, a: { part: 0, staff: 0, voice: 1 }, t: { part: 0, staff: 1, voice: 0 }, b: { part: 0, staff: 1, voice: 1 } };
  }
  if (parts.length === 4 && parts.every((p) => p.staves.length === 1)) {
    return { s: { part: 0, staff: 0, voice: 0 }, a: { part: 1, staff: 0, voice: 0 }, t: { part: 2, staff: 0, voice: 0 }, b: { part: 3, staff: 0, voice: 0 } };
  }
  return null;
}

interface KeyInfo {
  key: string;
  tonic: number; // index into STEPS
  minor: boolean;
}

function keyInfo(key: string): KeyInfo {
  const tonic = STEPS.indexOf((key[0] ?? 'C') as PitchStep);
  return { key, tonic: tonic < 0 ? 0 : tonic, minor: key.endsWith('m') };
}

/** Step and alteration of scale degree d (0 = tonic) inside chord with root r. */
function degreeSpelling(k: KeyInfo, d: number, root: number): { step: PitchStep; alter: number } {
  const step = STEPS[(k.tonic + d) % 7] ?? 'C';
  let alter = keyAlterations(k.key)[step];
  if (k.minor && d === 6 && (root === 4 || root === 6)) alter += 1; // raised leading tone in V and vii
  return { step, alter };
}

function pcOf(k: KeyInfo, d: number, root: number): number {
  const { step, alter } = degreeSpelling(k, d, root);
  return (((SEMITONE[step] + alter) % 12) + 12) % 12;
}

const chordDegrees = (root: number): number[] => [root, (root + 2) % 7, (root + 4) % 7];

const WEIGHT_MAJOR = [3, 1.6, 0.8, 2.4, 2.8, 1.8, 0.3];
const WEIGHT_MINOR = [3, 0.6, 1.2, 2.4, 2.8, 1.8, 0.6];
const GOOD: ReadonlySet<string> = new Set([
  '0-3', '0-4', '0-5', '0-1', '1-4', '1-6', '3-4', '3-0', '3-1', '4-0', '4-5', '5-1', '5-3', '5-4', '2-5', '2-3', '6-0',
]);

function transition(a: number, b: number): number {
  if (a === b) return -0.4;
  if (a === 4 && b === 3) return -1.5;
  if (a === 1 && b === 0) return -0.5;
  return GOOD.has(`${a}-${b}`) ? 1 : 0;
}

interface MelodyNote {
  measure: number;
  index: number;
  event: NoteEvent;
  k: KeyInfo;
  degree: number;
  midi: number;
}

interface Voicing {
  a: number;
  t: number;
  b: number;
  aDeg: number;
  tDeg: number;
  bDeg: number;
}

function voiceChord(
  root: number,
  k: KeyInfo,
  sop: number,
  sopDeg: number,
  prev: { s: number; a: number; t: number; b: number } | null,
  final: boolean,
): Voicing {
  const degs = chordDegrees(root);
  const bassDeg = root === 6 ? (root + 2) % 7 : root; // vii° in first inversion
  const tones = degs.map((d) => ({ d, pc: pcOf(k, d, root) }));
  const third = (root + 2) % 7;
  const fifth = (root + 4) % 7;
  const leading = 6;

  const candidates = (lo: number, hi: number, allow: Array<{ d: number; pc: number }>): Array<{ m: number; d: number }> => {
    const out: Array<{ m: number; d: number }> = [];
    for (let m = lo; m <= hi; m++) {
      const tone = allow.find((x) => x.pc === m % 12);
      if (tone) out.push({ m, d: tone.d });
    }
    return out;
  };

  // Root position preferred; first inversion allowed (it is how parallels get avoided).
  const rootTone = tones.find((x) => x.d === bassDeg);
  const thirdTone = tones.find((x) => x.d === third);
  const basses = [
    ...(rootTone ? candidates(RANGE.b[0], RANGE.b[1], [rootTone]) : []),
    ...(thirdTone && bassDeg === root ? candidates(RANGE.b[0], RANGE.b[1], [thirdTone]) : []),
  ];
  const alts = candidates(RANGE.a[0], Math.min(RANGE.a[1], sop - 1), tones);
  const tens = candidates(RANGE.t[0], RANGE.t[1], tones);

  const ref = prev ?? { s: sop, a: 62, t: 55, b: 48 };
  let best: Voicing | null = null;
  let bestCost = Number.POSITIVE_INFINITY;

  for (const b of basses) {
    for (const a of alts) {
      for (const t of tens) {
        if (t.m > a.m || t.m < b.m) continue;
        let cost = Math.abs(a.m - ref.a) + Math.abs(t.m - ref.t) + 0.6 * Math.abs(b.m - ref.b);
        if (b.d !== bassDeg) cost += !prev ? 16 : final ? 40 : 6; // inversion: rare at the start, last resort at the end
        if (a.m === t.m) cost += 8;
        if (t.m === b.m) cost += 10;
        if (b.m > 55) cost += (b.m - 55) * 1.5;
        if (a.m < 60) cost += (60 - a.m) * 0.8;
        if (t.m < 50) cost += (50 - t.m) * 0.5;
        const ds = [sopDeg, a.d, t.d, b.d];
        if (!ds.includes(third)) cost += 50;
        if (!ds.includes(fifth)) cost += 3;
        if (!ds.includes(root)) cost += 30;
        if (ds.filter((d) => d === third).length > 1) cost += b.d === third ? 12 : 4;
        if ((root === 4 || root === 6) && ds.filter((d) => d === leading).length > 1) cost += 25;
        if (sop - a.m > 12) cost += 10;
        if (a.m - t.m > 12) cost += 10;
        if (t.m - b.m > 19) cost += 2;
        if (Math.abs(a.m - ref.a) > 7) cost += 3;
        if (Math.abs(t.m - ref.t) > 7) cost += 3;
        if (prev) {
          const now = [sop, a.m, t.m, b.m];
          const was = [prev.s, prev.a, prev.t, prev.b];
          for (let i = 0; i < 4; i++) {
            for (let j = i + 1; j < 4; j++) {
              const ni = (((now[i] ?? 0) - (now[j] ?? 0)) % 12 + 12) % 12;
              const pi = (((was[i] ?? 0) - (was[j] ?? 0)) % 12 + 12) % 12;
              const moved = now[i] !== was[i] || now[j] !== was[j];
              if (moved && ni === pi && (ni === 0 || ni === 7)) cost += 100;
            }
          }
        }
        if (cost < bestCost) {
          bestCost = cost;
          best = { a: a.m, t: t.m, b: b.m, aDeg: a.d, tDeg: t.d, bDeg: b.d };
        }
      }
    }
  }
  if (best) return best;
  // Fallback: stack chord tones under the melody.
  const fb = (lo: number, d: number): number => {
    const pc = pcOf(k, d, root);
    let m = lo;
    while (m % 12 !== pc) m++;
    return m;
  };
  return { a: fb(57, third), t: fb(50, fifth), b: fb(40, bassDeg), aDeg: third, tDeg: fifth, bDeg: bassDeg };
}

function spell(k: KeyInfo, midi: number, degree: number, root: number): Pitch {
  const { step, alter } = degreeSpelling(k, degree, root);
  const octave = Math.round((midi - SEMITONE[step] - alter) / 12) - 1;
  return { step, octave, accidental: accidentalFor(step, alter, k.key) };
}

export interface HarmonizeResult {
  score: Score;
  message: string;
}

export function harmonize(score: Score): HarmonizeResult {
  const layout = harmonyLayout(score);
  if (!layout) {
    return { score, message: 'Auto-harmonize works with Organ, Piano and SATB scores. Start one with New.' };
  }
  const sPart = score.parts[layout.s.part];
  if (!sPart) return { score, message: 'No melody part found.' };
  const attrs = resolveAttributes(sPart);

  // 1. Collect the melody.
  const melody: MelodyNote[] = [];
  const allEvents: Array<{ measure: number; index: number; event: NoteEvent }> = [];
  sPart.measures.forEach((m, mi) => {
    const events = m.staves[layout.s.staff]?.voices[layout.s.voice] ?? [];
    const k = keyInfo(attrs[mi]?.keySignature ?? 'C');
    events.forEach((event, index) => {
      allEvents.push({ measure: mi, index, event });
      if (event.isRest || event.pitches.length === 0) return;
      const top = event.pitches.reduce((hi, p) => (diatonicIndex(p) > diatonicIndex(hi) ? p : hi));
      const degree = (STEPS.indexOf(top.step) - k.tonic + 7) % 7;
      melody.push({ measure: mi, index, event, k, degree, midi: pitchToMidi(top, k.key) });
    });
  });
  if (melody.length === 0) return { score, message: 'Write a melody in the top voice first, then harmonize.' };

  // 2. Choose chords (Viterbi).
  const n = melody.length;
  const cands: number[][] = melody.map((note, i) => {
    const prevTied = note.event.tieEnd && i > 0;
    const all = [0, 1, 2, 3, 4, 5, 6].filter((r) => chordDegrees(r).includes(note.degree));
    return prevTied ? all : all;
  });
  const scoreOf = (i: number, r: number): number => {
    const note = melody[i];
    if (!note) return 0;
    const w = (note.k.minor ? WEIGHT_MINOR : WEIGHT_MAJOR)[r] ?? 0;
    let s = w;
    if (i === 0 && r === 0) s += 1.5;
    if (i === n - 1 && r === 0) s += 6;
    if (i === n - 2 && r === 4) s += 3;
    return s;
  };
  const best: number[][] = [];
  const back: number[][] = [];
  cands.forEach((cs, i) => {
    best[i] = [];
    back[i] = [];
    cs.forEach((r, ci) => {
      const local = scoreOf(i, r);
      if (i === 0) {
        (best[i] as number[])[ci] = local;
        (back[i] as number[])[ci] = -1;
        return;
      }
      const prevC = cands[i - 1] ?? [];
      let top = Number.NEGATIVE_INFINITY;
      let arg = 0;
      const tied = melody[i]?.event.tieEnd === true;
      prevC.forEach((pr, pi) => {
        const base = best[i - 1]?.[pi] ?? Number.NEGATIVE_INFINITY;
        const v = base + (tied ? (pr === r ? 5 : -5) : transition(pr, r));
        if (v > top) {
          top = v;
          arg = pi;
        }
      });
      (best[i] as number[])[ci] = top + local;
      (back[i] as number[])[ci] = arg;
    });
  });
  const roots: number[] = new Array<number>(n).fill(0);
  let ci = 0;
  let topScore = Number.NEGATIVE_INFINITY;
  (best[n - 1] ?? []).forEach((v, i) => {
    if (v > topScore) {
      topScore = v;
      ci = i;
    }
  });
  for (let i = n - 1; i >= 0; i--) {
    roots[i] = cands[i]?.[ci] ?? 0;
    ci = back[i]?.[ci] ?? 0;
  }

  // 3. Voice each chord.
  const voicings = new Map<NoteEvent, { a: Pitch; t: Pitch; b: Pitch }>();
  let prev: { s: number; a: number; t: number; b: number } | null = null;
  let prevPitches: { a: Pitch; t: Pitch; b: Pitch } | null = null;
  melody.forEach((note, i) => {
    const root = roots[i] ?? 0;
    if (note.event.tieEnd && prevPitches) {
      voicings.set(note.event, prevPitches);
      return;
    }
    const v = voiceChord(root, note.k, note.midi, note.degree, prev, i === n - 1);
    const pitches = { a: spell(note.k, v.a, v.aDeg, root), t: spell(note.k, v.t, v.tDeg, root), b: spell(note.k, v.b, v.bDeg, root) };
    voicings.set(note.event, pitches);
    prev = { s: note.midi, a: v.a, t: v.t, b: v.b };
    prevPitches = pitches;
  });

  // 4. Write the three lower voices with the melody's rhythm.
  const build = (which: 'a' | 't' | 'b', events: readonly NoteEvent[]): NoteEvent[] =>
    events.map((e) => {
      const v = voicings.get(e);
      if (e.isRest || !v) {
        const r: NoteEvent = { ...rest(e.durationTicks), ...(e.tuplet ? { tuplet: { ...e.tuplet } } : {}) };
        return r;
      }
      const out: NoteEvent = { id: newId('n'), isRest: false, pitches: [{ ...v[which] }], durationTicks: e.durationTicks };
      if (e.tuplet) out.tuplet = { ...e.tuplet };
      if (e.tieStart) out.tieStart = true;
      if (e.tieEnd) out.tieEnd = true;
      return out;
    });

  const targets: Array<['a' | 't' | 'b', VoiceRef]> = [['a', layout.a], ['t', layout.t], ['b', layout.b]];
  const parts = score.parts.map((p, pi) => {
    const mine = targets.filter(([, r]) => r.part === pi);
    if (mine.length === 0) return p;
    return {
      ...p,
      measures: p.measures.map((m, mi) => {
        const melodyEvents = sPart.measures[mi]?.staves[layout.s.staff]?.voices[layout.s.voice] ?? [];
        return {
          ...m,
          staves: m.staves.map((sm, si) => {
            const forStaff = mine.filter(([, r]) => r.staff === si);
            if (forStaff.length === 0) return sm;
            const voices = sm.voices.slice();
            for (const [which, r] of forStaff) {
              while (voices.length < r.voice) voices.push([rest(attrs[mi]?.capacityTicks ?? 1920)]);
              voices[r.voice] = build(which, melodyEvents);
            }
            return { ...sm, voices };
          }),
        };
      }),
    };
  });

  const names = ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°'];
  const used = new Set(roots.map((r) => names[r]));
  return {
    score: { ...score, parts },
    message: `Harmonized ${n} melody notes using ${[...used].join(', ')}. Undo (Ctrl+Z) to go back.`,
  };
}
