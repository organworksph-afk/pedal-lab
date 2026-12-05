/**
 * Score data model.
 *
 * Pure, serializable JSON: no class instances, no functions, no VexFlow objects.
 * All timing is integer ticks at PPQ = 480 (see ticks.ts).
 */

export type PitchStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';

/**
 * The pitch's alteration.
 *  - null  = follows the key signature (B in F major sounds B-flat)
 *  - 'n'   = natural, whatever the key signature says
 *  - '#', 'b', '##', 'bb' = explicit alteration
 * Whether an accidental is *printed* is derived at engraving time from the key
 * signature and earlier notes in the same measure (engraving/accidentals.ts).
 */
export type Accidental = '#' | 'b' | 'n' | '##' | 'bb' | null;

export type Clef = 'treble' | 'bass' | 'alto' | 'tenor';

export interface Pitch {
  step: PitchStep;
  accidental: Accidental;
  /** MIDI octave numbering: middle C = C4. */
  octave: number;
}

export interface Tuplet {
  /** Notes played... */
  actual: number;
  /** ...in the time of. A triplet is { actual: 3, normal: 2 }. */
  normal: number;
}

export interface NoteEvent {
  id: string;
  isRest: boolean;
  /** Empty for rests. More than one entry is a chord. */
  pitches: Pitch[];
  /**
   * Sounding length in ticks (PPQ = 480). For tuplets this is the real length:
   * an eighth-note triplet is 160. The written value is
   * durationTicks * tuplet.actual / tuplet.normal (160 * 3/2 = 240 = eighth).
   */
  durationTicks: number;
  tuplet?: Tuplet;
  /** Tied to the next event in the same staff and voice. */
  tieStart?: boolean;
  /** Tied from the previous event in the same staff and voice. */
  tieEnd?: boolean;
  /** Lyric syllable per verse (index 0 = verse 1). End a syllable with '-' to hyphenate. */
  lyrics?: string[];
}

export interface TimeSignature {
  beats: number;
  beatType: number;
}

/** One staff's content within one measure. */
export interface StaffMeasure {
  /** Set only where the clef changes. */
  clef?: Clef;
  /** Independent voices on this staff (voice 1 stems up, voice 2 stems down). */
  voices: NoteEvent[][];
}

export interface Measure {
  id: string;
  number: number;
  /** Set only where it changes. Applies to every staff of the part. */
  timeSignature?: TimeSignature;
  /** Set only where it changes, e.g. 'C', 'G', 'F', 'Bb', 'Am', 'F#m'. */
  keySignature?: string;
  /** Same length and order as Part.staves. */
  staves: StaffMeasure[];
}

export interface Staff {
  id: string;
  /** Optional label, e.g. 'Pedal'. */
  name?: string;
  /** Opening clef. Later changes go in StaffMeasure.clef. */
  clef: Clef;
  /** Adjacent staves of a part that share a braceGroup are joined with a brace. */
  braceGroup?: string;
  /** Playable range as MIDI note numbers, for out-of-range warnings. */
  range?: { low: number; high: number };
}

export interface Part {
  id: string;
  name: string;
  /** General MIDI instrument name, used for playback. */
  instrument: string;
  /** Organ: 3 staves (manuals braced, pedal separate). Piano: 2. Voice part: 1. */
  staves: Staff[];
  measures: Measure[];
}

export interface Score {
  title: string;
  composer: string;
  tempoBpm: number;
  ppq: 480;
  parts: Part[];
}
