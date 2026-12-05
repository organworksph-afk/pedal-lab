import type { Clef, Measure, NoteEvent, Part, Pitch, Score, Staff, StaffMeasure, TimeSignature } from './types';
import { measureTicks } from './ticks';
import { isWritable } from '../engraving/durations';

let counter = 0;
const session = Math.random().toString(36).slice(2, 7);

/** Unique, JSON-safe id. */
export function newId(prefix = 'e'): string {
  counter += 1;
  return `${prefix}${session}${counter.toString(36)}`;
}

/** Plain (undotted) values rests are built from, longest first. */
const REST_VALUES: readonly number[] = [1920, 960, 480, 240, 120, 60, 30];

export function rest(ticks: number): NoteEvent {
  return { id: newId('r'), isRest: true, pitches: [], durationTicks: ticks };
}

/**
 * Rests covering [start, end) of a measure, each aligned to its own length
 * (so a half rest never straddles the middle of a 4/4 bar). A whole empty
 * measure becomes one full-measure rest.
 */
export function restFill(start: number, end: number, capacity: number): NoteEvent[] {
  if (end <= start) return [];
  if (start === 0 && end === capacity) return [rest(capacity)];
  const out: NoteEvent[] = [];
  let t = start;
  while (t < end) {
    const v = REST_VALUES.find((r) => t % r === 0 && t + r <= end) ?? REST_VALUES.find((r) => t + r <= end);
    if (v === undefined) {
      // Smaller than a 64th: should not happen on the PPQ 480 grid with valid entry.
      out.push(rest(end - t));
      break;
    }
    out.push(rest(v));
    t += v;
  }
  return out;
}

/** Splits a length into writable values: one (possibly dotted) note if it fits, else plain values longest first. */
export function splitWritable(ticks: number): number[] {
  if (isWritable(ticks)) return [ticks];
  const out: number[] = [];
  let left = ticks;
  while (left > 0) {
    const v = REST_VALUES.find((n) => n <= left);
    if (v === undefined) {
      out.push(left);
      break;
    }
    out.push(v);
    left -= v;
  }
  return out;
}

export function emptyStaffMeasure(capacity: number): StaffMeasure {
  return { voices: [[rest(capacity)]] };
}

export function emptyMeasure(part: Part, capacity: number, number: number): Measure {
  return { id: newId('m'), number, staves: part.staves.map(() => emptyStaffMeasure(capacity)) };
}

/* ------------------------------------------------------------------ */
/* Templates                                                           */
/* ------------------------------------------------------------------ */

export type TemplateId = 'organ' | 'piano' | 'satb-closed' | 'satb-open' | 'melody';

export interface TemplateInfo {
  id: TemplateId;
  name: string;
  description: string;
}

export const TEMPLATES: readonly TemplateInfo[] = [
  { id: 'organ', name: 'Organ', description: 'Two manuals (braced) and pedal' },
  { id: 'satb-closed', name: 'Choir SATB (2 staves)', description: 'Soprano/alto and tenor/bass, hymn style' },
  { id: 'satb-open', name: 'Choir SATB (4 staves)', description: 'One staff per voice part' },
  { id: 'piano', name: 'Piano', description: 'Grand staff' },
  { id: 'melody', name: 'Melody', description: 'Single treble staff' },
];

const staff = (id: string, clef: Clef, extra: Partial<Staff> = {}): Staff => ({ id: newId(id), clef, ...extra });

function templateParts(t: TemplateId): Array<Omit<Part, 'measures'>> {
  switch (t) {
    case 'organ':
      return [{
        id: newId('p'), name: 'Organ', instrument: 'church_organ',
        staves: [
          staff('rh', 'treble', { braceGroup: 'manuals', range: { low: 36, high: 96 } }),
          staff('lh', 'bass', { braceGroup: 'manuals', range: { low: 36, high: 96 } }),
          staff('ped', 'bass', { name: 'Ped.', range: { low: 36, high: 67 } }),
        ],
      }];
    case 'piano':
      return [{
        id: newId('p'), name: 'Piano', instrument: 'acoustic_grand_piano',
        staves: [
          staff('rh', 'treble', { braceGroup: 'grand', range: { low: 21, high: 108 } }),
          staff('lh', 'bass', { braceGroup: 'grand', range: { low: 21, high: 108 } }),
        ],
      }];
    case 'satb-closed':
      return [{
        id: newId('p'), name: 'Choir', instrument: 'choir_aahs',
        staves: [
          staff('sa', 'treble', { braceGroup: 'choir', range: { low: 53, high: 81 } }),
          staff('tb', 'bass', { braceGroup: 'choir', range: { low: 40, high: 69 } }),
        ],
      }];
    case 'satb-open':
      return [
        { id: newId('p'), name: 'Soprano', instrument: 'choir_aahs', staves: [staff('s', 'treble', { range: { low: 60, high: 81 } })] },
        { id: newId('p'), name: 'Alto', instrument: 'choir_aahs', staves: [staff('a', 'treble', { range: { low: 53, high: 74 } })] },
        { id: newId('p'), name: 'Tenor', instrument: 'choir_aahs', staves: [staff('t', 'bass', { range: { low: 48, high: 69 } })] },
        { id: newId('p'), name: 'Bass', instrument: 'choir_aahs', staves: [staff('b', 'bass', { range: { low: 40, high: 62 } })] },
      ];
    default:
      return [{ id: newId('p'), name: 'Melody', instrument: 'church_organ', staves: [staff('mel', 'treble')] }];
  }
}

export interface ScoreSetup {
  title: string;
  composer: string;
  template: TemplateId;
  keySignature: string;
  timeSignature: TimeSignature;
  tempoBpm: number;
  measures: number;
}

export function createScore(setup: ScoreSetup): Score {
  const capacity = measureTicks(setup.timeSignature);
  const count = Math.max(1, Math.min(500, Math.floor(setup.measures)));
  const parts: Part[] = templateParts(setup.template).map((p) => {
    const part: Part = { ...p, measures: [] };
    for (let i = 0; i < count; i++) {
      const m = emptyMeasure(part, capacity, i + 1);
      if (i === 0) {
        m.timeSignature = { ...setup.timeSignature };
        m.keySignature = setup.keySignature;
      }
      part.measures.push(m);
    }
    return part;
  });
  return {
    title: setup.title.trim() || 'Untitled',
    composer: setup.composer.trim(),
    tempoBpm: Math.max(20, Math.min(300, Math.round(setup.tempoBpm))),
    ppq: 480,
    parts,
  };
}

export function notePitches(...pitches: Pitch[]): Pitch[] {
  return pitches.map((p) => ({ ...p }));
}
