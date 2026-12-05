import { describe, expect, it } from 'vitest';
import { createScore } from '../src/core/model/factory';
import { applyEdit, type Cursor } from '../src/core/editing/edits';
import { historyReducer, initHistory } from '../src/core/editing/history';
import { harmonize } from '../src/core/smart/harmonize';
import { midiToPitch, pitchToMidi } from '../src/core/model/pitch';
import type { NoteEvent, Pitch, Score } from '../src/core/model/types';

const sum = (v: readonly NoteEvent[]): number => v.reduce((t, e) => t + e.durationTicks, 0);
const C5: Pitch = { step: 'C', accidental: null, octave: 5 };
const start: Cursor = { part: 0, staff: 0, voice: 0, measure: 0, tick: 0 };
const organ = (): Score =>
  createScore({ title: 'T', composer: '', template: 'organ', keySignature: 'F', timeSignature: { beats: 4, beatType: 4 }, tempoBpm: 90, measures: 2 });
const voice0 = (s: Score, m = 0): NoteEvent[] => s.parts[0]?.measures[m]?.staves[0]?.voices[0] ?? [];

describe('step entry', () => {
  it('pads every measure with rests', () => {
    const r = applyEdit(organ(), { type: 'insert', cursor: start, pitches: [C5], rest: false, ticks: 480 });
    expect(sum(voice0(r.score))).toBe(1920);
    expect(r.cursor?.tick).toBe(480);
  });
  it('splits a note across the barline and ties it', () => {
    const r = applyEdit(organ(), { type: 'insert', cursor: { ...start, tick: 1440 }, pitches: [C5], rest: false, ticks: 960 });
    const a = voice0(r.score, 0);
    const b = voice0(r.score, 1);
    expect(sum(a)).toBe(1920);
    expect(sum(b)).toBe(1920);
    expect(a[a.length - 1]?.tieStart).toBe(true);
    expect(b[0]?.tieEnd).toBe(true);
  });
  it('adds a measure when typing past the end', () => {
    const r = applyEdit(organ(), { type: 'insert', cursor: { ...start, measure: 1, tick: 960 }, pitches: [C5], rest: false, ticks: 960 });
    expect(r.score.parts[0]?.measures).toHaveLength(3);
    expect(r.cursor?.measure).toBe(2);
  });
  it('never mutates the input score', () => {
    const s = organ();
    const before = JSON.stringify(s);
    applyEdit(s, { type: 'insert', cursor: start, pitches: [C5], rest: false, ticks: 1920 });
    expect(JSON.stringify(s)).toBe(before);
  });
  it('makes and fills triplets', () => {
    const r1 = applyEdit(organ(), { type: 'insert', cursor: start, pitches: [C5], rest: false, ticks: 240 });
    const r2 = applyEdit(r1.score, { type: 'triplet', id: r1.focusId ?? '' });
    expect(voice0(r2.score).slice(0, 3).map((e) => e.durationTicks)).toEqual([160, 160, 160]);
    const r3 = applyEdit(r2.score, { type: 'insert', cursor: { ...start, tick: 160 }, pitches: [C5], rest: false, ticks: 480 });
    expect(voice0(r3.score)[1]?.isRest).toBe(false);
    expect(r3.cursor?.tick).toBe(320);
  });
});

describe('undo / redo', () => {
  it('walks the history', () => {
    const s = organ();
    const r = applyEdit(s, { type: 'insert', cursor: start, pitches: [C5], rest: false, ticks: 480 });
    let h = historyReducer(initHistory(s), { type: 'commit', score: r.score });
    h = historyReducer(h, { type: 'undo' });
    expect(h.present).toBe(s);
    h = historyReducer(h, { type: 'redo' });
    expect(h.present).toBe(r.score);
  });
});

describe('pitch spelling', () => {
  it('spells MIDI notes in the key', () => {
    expect(midiToPitch(70, 'F')).toEqual({ step: 'B', octave: 4, accidental: null });
    expect(midiToPitch(71, 'F')).toEqual({ step: 'B', octave: 4, accidental: 'n' });
    expect(pitchToMidi({ step: 'B', octave: 4, accidental: null }, 'F')).toBe(70);
  });
});

describe('harmonize', () => {
  it('writes alto, tenor and bass without parallel fifths or octaves', () => {
    let s = createScore({ title: 'T', composer: '', template: 'organ', keySignature: 'G', timeSignature: { beats: 4, beatType: 4 }, tempoBpm: 90, measures: 4 });
    let c = start;
    for (const step of ['G', 'G', 'F', 'E', 'D', 'G', 'A', 'B', 'B', 'B', 'B', 'A'] as const) {
      const r = applyEdit(s, { type: 'insert', cursor: c, pitches: [{ step, accidental: null, octave: 4 }], rest: false, ticks: 480 });
      s = r.score;
      c = r.cursor ?? c;
    }
    const h = harmonize(s);
    const part = h.score.parts[0];
    if (!part) throw new Error('no part');
    const line = (st: number, v: number): number[] =>
      part.measures.flatMap((m) => m.staves[st]?.voices[v] ?? []).filter((e) => !e.isRest).map((e) => pitchToMidi(e.pitches[0] as Pitch, 'G'));
    const V = [line(0, 0), line(0, 1), line(1, 0), line(2, 0)];
    expect(V.every((x) => x.length === V[0]?.length)).toBe(true);
    let parallels = 0;
    for (let i = 1; i < (V[0]?.length ?? 0); i++) {
      for (let x = 0; x < 4; x++) {
        for (let y = x + 1; y < 4; y++) {
          const a = V[x] ?? [];
          const b = V[y] ?? [];
          const ni = ((((a[i] ?? 0) - (b[i] ?? 0)) % 12) + 12) % 12;
          const pi = ((((a[i - 1] ?? 0) - (b[i - 1] ?? 0)) % 12) + 12) % 12;
          if ((ni === 0 || ni === 7) && ni === pi && (a[i] !== a[i - 1] || b[i] !== b[i - 1])) parallels++;
        }
      }
    }
    expect(parallels).toBe(0);
  });
});
