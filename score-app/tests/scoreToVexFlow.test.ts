import { describe, expect, it } from 'vitest';
import { scoreToVexFlow } from '../src/core/engraving/scoreToVexFlow';
import { demoScore } from '../src/core/model/fixtures/demoScore';
import type { Score } from '../src/core/model/types';

const countEvents = (score: Score): number =>
  score.parts.reduce(
    (n, p) =>
      n +
      p.measures.reduce(
        (m, meas) => m + meas.staves.reduce((s, st) => s + st.voices.reduce((v, voice) => v + voice.length, 0), 0),
        0,
      ),
    0,
  );

describe('scoreToVexFlow', () => {
  it('engraves the demo score', () => {
    const e = scoreToVexFlow(demoScore, { width: 1000 });
    expect(e.notesById.size).toBe(countEvents(demoScore));
    expect(e.measures).toHaveLength(4);
    // 3 staves per measure
    expect(e.staves).toHaveLength(12);
    expect(e.tuplets).toHaveLength(1);
    expect(e.ties.length).toBeGreaterThanOrEqual(1);
    expect(e.beams.length).toBeGreaterThanOrEqual(1);
    expect(e.height).toBeGreaterThan(0);
  });

  it('breaks into more systems when narrow', () => {
    const wide = scoreToVexFlow(demoScore, { width: 1400 });
    const narrow = scoreToVexFlow(demoScore, { width: 420 });
    expect(narrow.systemCount).toBeGreaterThan(wide.systemCount);
  });

  it('is pure: the input score is not modified', () => {
    const before = JSON.stringify(demoScore);
    scoreToVexFlow(demoScore, { width: 900 });
    expect(JSON.stringify(demoScore)).toBe(before);
  });

  it('rejects a measure with the wrong number of staves', () => {
    const broken: Score = structuredClone(demoScore);
    const m = broken.parts[0]?.measures[1];
    if (!m) throw new Error('demo changed');
    m.staves.pop();
    expect(() => scoreToVexFlow(broken, { width: 900 })).toThrow(/staves/);
  });
});
