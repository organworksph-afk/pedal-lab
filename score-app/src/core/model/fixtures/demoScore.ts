import type { Accidental, NoteEvent, Pitch, PitchStep, Score, Tuplet } from '../types';

let seq = 0;
const id = (prefix: string): string => `${prefix}${++seq}`;

/** 'C5', 'Bb4', 'Bn4', 'F#3' -> Pitch. Fixture helper only. */
function p(spec: string): Pitch {
  const m = /^([A-G])(##|bb|#|b|n)?(-?\d)$/.exec(spec);
  if (!m) throw new Error(`Bad pitch "${spec}"`);
  return { step: m[1] as PitchStep, accidental: (m[2] ?? null) as Accidental, octave: Number(m[3]) };
}

interface NoteOpts {
  tuplet?: Tuplet;
  tieStart?: boolean;
  tieEnd?: boolean;
}

function n(ticks: number, pitches: string | string[], opts: NoteOpts = {}): NoteEvent {
  const list = Array.isArray(pitches) ? pitches : [pitches];
  return { id: id('n'), isRest: false, pitches: list.map(p), durationTicks: ticks, ...opts };
}

function r(ticks: number): NoteEvent {
  return { id: id('r'), isRest: true, pitches: [], durationTicks: ticks };
}

const Q = 480;
const H = 960;
const W = 1920;
const E = 240;
const T3: Tuplet = { actual: 3, normal: 2 };

/**
 * Four bars of organ music in F major showing: two voices on one staff, chords,
 * a dotted rhythm, beamed eighths, a printed natural, a tie across the barline,
 * an eighth-note triplet (160 ticks each), and a whole-measure rest.
 */
export const demoScore: Score = {
  title: 'Demo Chorale',
  composer: 'OrganWorks PH',
  tempoBpm: 84,
  ppq: 480,
  parts: [
    {
      id: 'organ',
      name: 'Organ',
      instrument: 'church_organ',
      staves: [
        { id: 'rh', clef: 'treble', braceGroup: 'manuals' },
        { id: 'lh', clef: 'bass', braceGroup: 'manuals' },
        { id: 'ped', name: 'Ped.', clef: 'bass' },
      ],
      measures: [
        {
          id: 'm1',
          number: 1,
          timeSignature: { beats: 4, beatType: 4 },
          keySignature: 'F',
          staves: [
            {
              voices: [
                [n(Q + E, 'C5'), n(E, 'B4'), n(Q, 'A4'), n(Q, 'G4')],
                [n(H, 'F4'), n(Q, 'E4'), n(Q, 'E4')],
              ],
            },
            { voices: [[n(H, ['A3', 'C4']), n(H, ['G3', 'C4'])]] },
            { voices: [[n(H, 'F3'), n(H, 'C3')]] },
          ],
        },
        {
          id: 'm2',
          number: 2,
          staves: [
            {
              voices: [
                [n(Q, 'A4'), n(Q, 'Bn4'), n(H, 'C5', { tieStart: true })],
                [n(Q, 'F4'), n(Q, 'F4'), n(H, 'G4')],
              ],
            },
            { voices: [[n(E, ['F3', 'C4']), n(E, ['F3', 'C4']), n(Q, ['F3', 'D4']), n(H, ['E3', 'C4'])]] },
            { voices: [[n(Q, 'D3'), r(Q), n(H, 'C3')]] },
          ],
        },
        {
          id: 'm3',
          number: 3,
          staves: [
            {
              voices: [
                [
                  n(Q, 'C5', { tieEnd: true }),
                  n(160, 'D5', { tuplet: T3 }),
                  n(160, 'C5', { tuplet: T3 }),
                  n(160, 'B4', { tuplet: T3 }),
                  n(H, 'A4'),
                ],
                [n(H, 'F4'), n(H, 'F4')],
              ],
            },
            { voices: [[n(H, ['F3', 'A3']), n(H, ['F3', 'C4'])]] },
            { voices: [[r(W)]] },
          ],
        },
        {
          id: 'm4',
          number: 4,
          staves: [
            {
              voices: [
                [n(H, 'G4'), n(H, 'F4')],
                [n(H, 'E4'), n(H, 'C4')],
              ],
            },
            { voices: [[n(H, ['G3', 'C4']), n(H, ['F3', 'A3'])]] },
            { voices: [[n(H, 'C3'), n(H, 'F2')]] },
          ],
        },
      ],
    },
  ],
};
