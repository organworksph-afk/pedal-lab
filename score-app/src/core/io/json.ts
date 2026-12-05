import type { NoteEvent, Score } from '../model/types';
import { resolveAttributes } from '../model/attributes';

export const FILE_FORMAT = 'organworks-score';
export const FILE_EXTENSION = '.owscore.json';

export function serializeScore(score: Score): string {
  return JSON.stringify({ format: FILE_FORMAT, version: 1, score });
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function checkEvent(e: unknown, where: string): asserts e is NoteEvent {
  if (!isObj(e)) throw new Error(`${where}: not an object`);
  if (typeof e.id !== 'string') throw new Error(`${where}: missing id`);
  if (typeof e.isRest !== 'boolean') throw new Error(`${where}: missing isRest`);
  if (!Array.isArray(e.pitches)) throw new Error(`${where}: missing pitches`);
  if (typeof e.durationTicks !== 'number' || !Number.isInteger(e.durationTicks) || e.durationTicks <= 0) {
    throw new Error(`${where}: durationTicks must be a positive whole number`);
  }
}

/** Checks the shape of untrusted JSON and returns it as a Score. Throws a readable error. */
export function validateScore(value: unknown): Score {
  if (!isObj(value)) throw new Error('Not a score');
  if (value.ppq !== 480) throw new Error('Score ppq must be 480');
  if (!Array.isArray(value.parts) || value.parts.length === 0) throw new Error('Score has no parts');
  const s = value as unknown as Score;
  s.parts.forEach((p, pi) => {
    if (!Array.isArray(p.staves) || p.staves.length === 0) throw new Error(`Part ${pi + 1} has no staves`);
    if (!Array.isArray(p.measures)) throw new Error(`Part ${pi + 1} has no measures`);
    p.measures.forEach((m, mi) => {
      m.staves.forEach((sm, si) =>
        sm.voices.forEach((v, vi) => v.forEach((e, ei) => checkEvent(e, `Part ${pi + 1}, m.${mi + 1}, staff ${si + 1}, voice ${vi + 1}, event ${ei + 1}`))),
      );
    });
    resolveAttributes(p);
  });
  if (typeof s.title !== 'string') s.title = 'Untitled';
  if (typeof s.composer !== 'string') s.composer = '';
  if (typeof s.tempoBpm !== 'number') s.tempoBpm = 90;
  return s;
}

export function parseScoreFile(text: string): Score {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  if (isObj(data) && data.format === FILE_FORMAT) return validateScore(data.score);
  return validateScore(data);
}
