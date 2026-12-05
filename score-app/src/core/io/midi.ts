/**
 * Standard MIDI File export (format 1, 480 ticks per quarter).
 * One track per staff; organ staves go to channels 1, 2 and 3 (pedal on 3).
 */
import type { Score } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { keyFifths } from '../model/keys';
import { buildSchedule } from '../audio/schedule';

export const GM_PROGRAM: Readonly<Record<string, number>> = {
  acoustic_grand_piano: 0,
  church_organ: 19,
  reed_organ: 20,
  string_ensemble_1: 48,
  choir_aahs: 52,
  flute: 73,
};

const programFor = (instrument: string): number => GM_PROGRAM[instrument] ?? 19;

function vlq(n: number): number[] {
  let v = Math.max(0, Math.floor(n));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number): number[] => [(n >>> 8) & 255, n & 255];
const text = (s: string): number[] => Array.from(new TextEncoder().encode(s));

interface TrackEvent {
  tick: number;
  order: number; // lower first at the same tick (note-offs before note-ons)
  bytes: number[];
}

function track(events: TrackEvent[]): number[] {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data: number[] = [];
  let last = 0;
  for (const e of events) {
    data.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  data.push(0, 0xff, 0x2f, 0x00);
  return [...text('MTrk'), ...u32(data.length), ...data];
}

const meta = (type: number, payload: number[]): number[] => [0xff, type, ...vlq(payload.length), ...payload];

export function exportMidi(score: Score): Uint8Array {
  const schedule = buildSchedule(score);
  const tracks: number[][] = [];

  // Track 0: title, tempo, time and key signatures.
  const conductor: TrackEvent[] = [];
  conductor.push({ tick: 0, order: 0, bytes: meta(0x03, text(score.title)) });
  const usPerQuarter = Math.round(60_000_000 / score.tempoBpm);
  conductor.push({ tick: 0, order: 1, bytes: meta(0x51, [(usPerQuarter >> 16) & 255, (usPerQuarter >> 8) & 255, usPerQuarter & 255]) });
  const first = score.parts[0];
  if (first) {
    resolveAttributes(first).forEach((a, i) => {
      const tick = schedule.measureStarts[i] ?? 0;
      if (a.timeChanged) {
        const dd = Math.round(Math.log2(a.timeSignature.beatType));
        conductor.push({ tick, order: 2, bytes: meta(0x58, [a.timeSignature.beats, dd, 24, 8]) });
      }
      if (a.keyChanged) {
        const sf = keyFifths(a.keySignature);
        conductor.push({ tick, order: 3, bytes: meta(0x59, [sf & 255, a.keySignature.endsWith('m') ? 1 : 0]) });
      }
    });
  }
  tracks.push(track(conductor));

  // One track per staff.
  for (const ch of schedule.channels) {
    const part = score.parts[ch.part];
    const staff = part?.staves[ch.staff];
    const name = part ? `${part.name}${part.staves.length > 1 ? ` ${staff?.name ?? `staff ${ch.staff + 1}`}` : ''}` : 'Staff';
    const evs: TrackEvent[] = [
      { tick: 0, order: 0, bytes: meta(0x03, text(name)) },
      { tick: 0, order: 1, bytes: [0xc0 | ch.channel, programFor(ch.instrument)] },
    ];
    for (const n of schedule.notes) {
      if (n.part !== ch.part || n.staff !== ch.staff) continue;
      const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
      evs.push({ tick: n.tick, order: 3, bytes: [0x90 | ch.channel, n.midi & 127, vel] });
      evs.push({ tick: n.tick + n.durationTicks, order: 2, bytes: [0x80 | ch.channel, n.midi & 127, 0] });
    }
    tracks.push(track(evs));
  }

  const header = [...text('MThd'), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(480)];
  return new Uint8Array([...header, ...tracks.flat()]);
}
