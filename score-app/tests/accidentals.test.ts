import { describe, expect, it } from 'vitest';
import { displayAccidentals } from '../src/core/engraving/accidentals';
import { keyAlterations } from '../src/core/model/keys';
import { resolveAttributes } from '../src/core/model/attributes';
import { demoScore } from '../src/core/model/fixtures/demoScore';
import type { Accidental, NoteEvent, PitchStep } from '../src/core/model/types';

let k = 0;
const note = (step: PitchStep, accidental: Accidental, octave = 4, extra: Partial<NoteEvent> = {}): NoteEvent => ({
  id: `a${++k}`,
  isRest: false,
  pitches: [{ step, accidental, octave }],
  durationTicks: 480,
  ...extra,
});

describe('keyAlterations', () => {
  it('knows sharps and flats', () => {
    expect(keyAlterations('F').B).toBe(-1);
    expect(keyAlterations('D')).toMatchObject({ F: 1, C: 1, G: 0 });
    expect(keyAlterations('Gm')).toMatchObject({ B: -1, E: -1, A: 0 });
    expect(() => keyAlterations('H')).toThrow();
  });
});

describe('displayAccidentals', () => {
  it('prints nothing for notes that follow the key', () => {
    const out = displayAccidentals([[note('B', null), note('B', 'b')]], 'F');
    expect(out).toEqual([[[null], [null]]]);
  });
  it('prints a natural against the key, then restores the flat', () => {
    const out = displayAccidentals([[note('B', 'n'), note('B', 'n'), note('B', null)]], 'F');
    expect(out).toEqual([[['n'], [null], ['b']]]);
  });
  it('treats each octave as its own line', () => {
    const out = displayAccidentals([[note('F', '#', 4), note('F', '#', 5)]], 'C');
    expect(out).toEqual([[['#'], ['#']]]);
  });
  it('never prints on a tied-over note', () => {
    const out = displayAccidentals([[note('C', '#', 4, { tieEnd: true }), note('C', '#')]], 'C');
    expect(out).toEqual([[[null], [null]]]);
  });
  it('shares line state between voices in time order', () => {
    const out = displayAccidentals([[note('F', '#')], [note('F', '#')]], 'C');
    expect(out).toEqual([[['#']], [[null]]]);
  });
});

describe('resolveAttributes', () => {
  it('carries time, key and clefs forward', () => {
    const part = demoScore.parts[0];
    if (!part) throw new Error('demo has no part');
    const attrs = resolveAttributes(part);
    expect(attrs).toHaveLength(4);
    expect(attrs[3]).toMatchObject({ keySignature: 'F', capacityTicks: 1920, keyChanged: false });
    expect(attrs[3]?.clefs).toEqual(['treble', 'bass', 'bass']);
  });
});

describe('demo score', () => {
  it('fills every voice of every measure exactly', () => {
    const part = demoScore.parts[0];
    if (!part) throw new Error('demo has no part');
    for (const m of part.measures) {
      for (const sm of m.staves) {
        for (const v of sm.voices) {
          expect(v.reduce((t, e) => t + e.durationTicks, 0)).toBe(1920);
        }
      }
    }
  });
});
