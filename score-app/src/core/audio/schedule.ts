/**
 * Score -> list of timed notes, in integer ticks. Pure; used by the Tone.js
 * engine and by MIDI export. Tied notes are merged into one long note.
 */
import type { Score } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { pitchToMidi } from '../model/pitch';

export interface PlayNote {
  tick: number;
  durationTicks: number;
  midi: number;
  velocity: number;
  part: number;
  staff: number;
  channel: number;
  /** Every NoteEvent id this sound covers (several when tied). */
  ids: string[];
}

export interface StaffChannel {
  part: number;
  staff: number;
  channel: number;
  instrument: string;
}

export interface PlaySchedule {
  notes: PlayNote[];
  /** Start tick of each measure. */
  measureStarts: number[];
  totalTicks: number;
  channels: StaffChannel[];
  /** NoteEvent id -> its onset tick (for jumping and highlighting). */
  onsetById: Map<string, number>;
}

/** One MIDI channel per staff (organ: manual I = 1, manual II = 2, pedal = 3), skipping drums. */
export function staffChannels(score: Score): StaffChannel[] {
  const out: StaffChannel[] = [];
  let ch = 0;
  score.parts.forEach((p, pi) => {
    p.staves.forEach((_, si) => {
      if (ch === 9) ch++;
      out.push({ part: pi, staff: si, channel: Math.min(ch, 15), instrument: p.instrument });
      ch++;
    });
  });
  return out;
}

export function buildSchedule(score: Score): PlaySchedule {
  const first = score.parts[0];
  const measureStarts: number[] = [];
  let total = 0;
  if (first) {
    for (const a of resolveAttributes(first)) {
      measureStarts.push(total);
      total += a.capacityTicks;
    }
  }
  const channels = staffChannels(score);
  const notes: PlayNote[] = [];
  const onsetById = new Map<string, number>();

  score.parts.forEach((part, pi) => {
    const attrs = resolveAttributes(part);
    const staffCount = part.staves.length;
    for (let si = 0; si < staffCount; si++) {
      const channel = channels.find((c) => c.part === pi && c.staff === si)?.channel ?? 0;
      const voiceCount = Math.max(1, ...part.measures.map((m) => m.staves[si]?.voices.length ?? 0));
      for (let vi = 0; vi < voiceCount; vi++) {
        // midi -> note still waiting for its tie continuation
        const open = new Map<number, PlayNote>();
        part.measures.forEach((m, mi) => {
          const key = attrs[mi]?.keySignature ?? 'C';
          const events = m.staves[si]?.voices[vi] ?? [];
          let t = measureStarts[mi] ?? 0;
          for (const e of events) {
            onsetById.set(e.id, t);
            if (!e.isRest) {
              const continued = new Set<number>();
              for (const p of e.pitches) {
                const midi = pitchToMidi(p, key);
                const pending = open.get(midi);
                if (e.tieEnd && pending) {
                  pending.durationTicks += e.durationTicks;
                  pending.ids.push(e.id);
                  continued.add(midi);
                  if (!e.tieStart) open.delete(midi);
                } else {
                  const n: PlayNote = { tick: t, durationTicks: e.durationTicks, midi, velocity: 0.8, part: pi, staff: si, channel, ids: [e.id] };
                  notes.push(n);
                  if (e.tieStart) open.set(midi, n);
                  else open.delete(midi);
                  continued.add(midi);
                }
              }
              // Anything pending that this note did not continue is finished.
              for (const k of [...open.keys()]) if (!continued.has(k)) open.delete(k);
            } else {
              open.clear();
            }
            t += e.durationTicks;
          }
        });
      }
    }
  });
  notes.sort((a, b) => a.tick - b.tick || a.midi - b.midi);
  return { notes, measureStarts, totalTicks: total, channels, onsetById };
}

/** Which measure a global tick falls in. */
export function measureAtTick(measureStarts: readonly number[], tick: number): number {
  let lo = 0;
  let hi = measureStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((measureStarts[mid] ?? 0) <= tick) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}
