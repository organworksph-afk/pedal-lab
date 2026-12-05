import { describe, expect, it } from 'vitest';
import { isWritable, toWrittenDuration, writtenTicks } from '../src/core/engraving/durations';
import { groupTuplets } from '../src/core/engraving/tuplets';
import { measureTicks } from '../src/core/model/ticks';
import type { NoteEvent } from '../src/core/model/types';

const ev = (durationTicks: number, tuplet?: NoteEvent['tuplet']): NoteEvent => ({
  id: 'x',
  isRest: false,
  pitches: [{ step: 'C', accidental: null, octave: 4 }],
  durationTicks,
  ...(tuplet ? { tuplet } : {}),
});

describe('measureTicks', () => {
  it('uses PPQ 480', () => {
    expect(measureTicks({ beats: 4, beatType: 4 })).toBe(1920);
    expect(measureTicks({ beats: 3, beatType: 4 })).toBe(1440);
    expect(measureTicks({ beats: 6, beatType: 8 })).toBe(1440);
    expect(measureTicks({ beats: 2, beatType: 2 })).toBe(1920);
  });
  it('rejects odd beat types', () => {
    expect(() => measureTicks({ beats: 4, beatType: 3 })).toThrow();
  });
});

describe('toWrittenDuration', () => {
  it('maps plain and dotted values', () => {
    expect(toWrittenDuration(ev(1920))).toEqual({ type: 'w', dots: 0 });
    expect(toWrittenDuration(ev(480))).toEqual({ type: 'q', dots: 0 });
    expect(toWrittenDuration(ev(720))).toEqual({ type: 'q', dots: 1 });
    expect(toWrittenDuration(ev(1680))).toEqual({ type: 'h', dots: 2 });
    expect(toWrittenDuration(ev(120))).toEqual({ type: '16', dots: 0 });
  });
  it('derives the written value of tuplets from sounding ticks', () => {
    expect(writtenTicks(ev(160, { actual: 3, normal: 2 }))).toBe(240);
    expect(toWrittenDuration(ev(160, { actual: 3, normal: 2 }))).toEqual({ type: '8', dots: 0 });
    expect(toWrittenDuration(ev(320, { actual: 3, normal: 2 }))).toEqual({ type: 'q', dots: 0 });
    expect(toWrittenDuration(ev(96, { actual: 5, normal: 4 }))).toEqual({ type: '16', dots: 0 });
  });
  it('refuses values that need a tie instead of rounding', () => {
    expect(() => toWrittenDuration(ev(1200))).toThrow(/tied/);
    expect(() => toWrittenDuration(ev(100, { actual: 3, normal: 2 }))).toThrow();
    expect(() => toWrittenDuration(ev(0))).toThrow();
    expect(isWritable(1200)).toBe(false);
  });
});

describe('groupTuplets', () => {
  const t3 = { actual: 3, normal: 2 };
  it('groups three triplet eighths', () => {
    expect(groupTuplets([ev(480), ev(160, t3), ev(160, t3), ev(160, t3), ev(960)])).toEqual([
      { start: 1, end: 3, actual: 3, normal: 2 },
    ]);
  });
  it('groups quarter + eighth triplets and back-to-back groups', () => {
    expect(groupTuplets([ev(320, t3), ev(160, t3), ev(160, t3), ev(160, t3), ev(160, t3)])).toEqual([
      { start: 0, end: 1, actual: 3, normal: 2 },
      { start: 2, end: 4, actual: 3, normal: 2 },
    ]);
  });
});
