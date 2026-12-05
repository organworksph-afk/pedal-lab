import type { Score } from '../model/types';

export interface History {
  past: Score[];
  present: Score;
  future: Score[];
}

export type HistoryAction =
  | { type: 'commit'; score: Score }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; score: Score };

const LIMIT = 300;

export const initHistory = (score: Score): History => ({ past: [], present: score, future: [] });

/** Pure undo/redo stack. Scores are immutable, so storing references is enough. */
export function historyReducer(h: History, action: HistoryAction): History {
  switch (action.type) {
    case 'commit':
      if (action.score === h.present) return h;
      return { past: [...h.past, h.present].slice(-LIMIT), present: action.score, future: [] };
    case 'undo': {
      const prev = h.past[h.past.length - 1];
      if (!prev) return h;
      return { past: h.past.slice(0, -1), present: prev, future: [h.present, ...h.future] };
    }
    case 'redo': {
      const next = h.future[0];
      if (!next) return h;
      return { past: [...h.past, h.present], present: next, future: h.future.slice(1) };
    }
    case 'reset':
      return initHistory(action.score);
  }
}
