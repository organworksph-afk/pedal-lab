import { describe, expect, it } from 'vitest';
import { demoScore } from '../src/core/model/fixtures/demoScore';
import { buildSchedule } from '../src/core/audio/schedule';
import { exportMidi } from '../src/core/io/midi';
import { exportMusicXML, importMusicXML } from '../src/core/io/musicxml';
import { parseScoreFile, serializeScore } from '../src/core/io/json';

describe('schedule', () => {
  it('merges tied notes and maps organ staves to channels 1-3', () => {
    const s = buildSchedule(demoScore);
    expect(s.totalTicks).toBe(7680);
    expect(s.channels.map((c) => c.channel)).toEqual([0, 1, 2]);
    expect(s.notes.some((n) => n.ids.length === 2 && n.durationTicks === 1440)).toBe(true);
  });
});

describe('files', () => {
  it('writes a valid MIDI header', () => {
    const m = exportMidi(demoScore);
    expect(new TextDecoder().decode(m.slice(0, 4))).toBe('MThd');
  });
  it('round-trips JSON', () => {
    expect(parseScoreFile(serializeScore(demoScore))).toEqual(demoScore);
  });
  it('round-trips MusicXML', () => {
    const back = importMusicXML(exportMusicXML(demoScore));
    expect(back.title).toBe(demoScore.title);
    expect(back.parts[0]?.staves).toHaveLength(3);
    expect(back.parts[0]?.measures).toHaveLength(4);
    const count = (s: typeof demoScore): number =>
      s.parts[0]?.measures.flatMap((m) => m.staves.flatMap((st) => st.voices.flat())).filter((e) => !e.isRest).length ?? 0;
    expect(count(back)).toBe(count(demoScore));
  });
});
