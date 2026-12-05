import { useEffect, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { Score, TimeSignature } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { SUPPORTED_KEYS } from '../model/keys';
import { pitchName, sortPitches } from '../model/pitch';
import type { Cursor, EventRef } from '../editing/edits';
import type { RangeIssue } from '../smart/ranges';
import { durationName, type PaletteItem } from './palette';

interface InspectorProps {
  score: Score;
  cursor: Cursor;
  selected: EventRef | null;
  issues: RangeIssue[];
  onMeta: (m: { title?: string; composer?: string; tempoBpm?: number }) => void;
  onTime: (at: number, t: TimeSignature) => void;
  onKey: (at: number, key: string) => void;
  onInsertMeasures: (at: number, count: number) => void;
  onDeleteMeasure: (at: number) => void;
  onLyric: (id: string, verse: number, text: string, advance: boolean) => void;
  onApply: (item: PaletteItem) => void;
  onDelete: () => void;
  onHarmonize: () => void;
  onJump: (id: string) => void;
}

function Field({ label, value, onCommit, type = 'text' }: { label: string; value: string; onCommit: (v: string) => void; type?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <label>
      {label}
      <input
        type={type}
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== value && onCommit(v)}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
    </label>
  );
}

const TIMES = ['4/4', '3/4', '2/4', '6/8', '2/2', '3/2', '6/4', '9/8', '12/8', '5/4'];

export function Inspector(p: InspectorProps) {
  const part = p.score.parts[p.cursor.part];
  const attrs = part ? resolveAttributes(part) : [];
  const a = attrs[p.cursor.measure];
  const sel = p.selected;
  const key = attrs[sel?.measure ?? p.cursor.measure]?.keySignature ?? 'C';

  const [lyrics, setLyrics] = useState<[string, string]>(['', '']);
  useEffect(() => {
    const l = sel?.event.lyrics ?? [];
    setLyrics([l[0] ?? '', l[1] ?? '']);
  }, [sel?.event.id, sel?.event.lyrics]);

  const lyricKey = (verse: 0 | 1) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (!sel) return;
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === ' ') {
      e.preventDefault();
      const text = lyrics[verse].trim() + (e.key === ' ' ? '' : '');
      p.onLyric(sel.event.id, verse, text, true);
    }
    if (e.key === '-') {
      e.preventDefault();
      p.onLyric(sel.event.id, verse, `${lyrics[verse].replace(/-$/, '')}-`, true);
    }
  };

  return (
    <aside className="inspector" aria-label="Properties">
      <section>
        <h3>Score</h3>
        <Field label="Title" value={p.score.title} onCommit={(v) => p.onMeta({ title: v })} />
        <Field label="Composer" value={p.score.composer} onCommit={(v) => p.onMeta({ composer: v })} />
        <Field label="Tempo (♩ per minute)" type="number" value={String(p.score.tempoBpm)} onCommit={(v) => p.onMeta({ tempoBpm: Number(v) || p.score.tempoBpm })} />
      </section>

      {sel && (
        <section>
          <h3>Selected {sel.event.isRest ? 'rest' : 'note'}</h3>
          <p className="kv">
            <span>{sel.event.isRest ? 'Rest' : sortPitches(sel.event.pitches).map((x) => pitchName(x, key)).join(' · ')}</span>
            <span>
              {durationName(sel.event.tuplet ? (sel.event.durationTicks * sel.event.tuplet.actual) / sel.event.tuplet.normal : sel.event.durationTicks)}
              {sel.event.tuplet ? ' (triplet)' : ''}
            </span>
          </p>
          <p className="muted small">
            Measure {sel.measure + 1}
            {part && part.staves.length > 1 ? `, staff ${sel.staff + 1}` : ''}, voice {sel.voice + 1}
          </p>
          {!sel.event.isRest && (
            <>
              <div className="btn-row">
                <button onClick={() => p.onApply({ kind: 'sharp' })} title="Sharp (+)">♯</button>
                <button onClick={() => p.onApply({ kind: 'flat' })} title="Flat (-)">♭</button>
                <button onClick={() => p.onApply({ kind: 'natural' })} title="Natural (=)">♮</button>
                <button onClick={() => p.onApply({ kind: 'tie' })} title="Tie (T)" className={sel.event.tieStart ? 'on' : ''}>Tie</button>
                <button onClick={() => p.onApply({ kind: 'dot' })} title="Dot (.)">Dot</button>
                <button onClick={() => p.onApply({ kind: 'triplet' })} title="Triplet (Ctrl+3)" className={sel.event.tuplet ? 'on' : ''}>3</button>
              </div>
              <label>
                Lyric, verse 1
                <input value={lyrics[0]} onChange={(e) => setLyrics([e.target.value, lyrics[1]])} onKeyDown={lyricKey(0)} placeholder="Type, then Enter or - for the next note" />
              </label>
              <label>
                Lyric, verse 2
                <input value={lyrics[1]} onChange={(e) => setLyrics([lyrics[0], e.target.value])} onKeyDown={lyricKey(1)} />
              </label>
            </>
          )}
          <button className="btn danger full" onClick={p.onDelete}>
            Delete
          </button>
        </section>
      )}

      {a && (
        <section>
          <h3>Measure {p.cursor.measure + 1}</h3>
          <div className="row2">
            <label>
              Time
              <select
                value={`${a.timeSignature.beats}/${a.timeSignature.beatType}`}
                onChange={(e) => {
                  const [b, t] = e.target.value.split('/').map(Number);
                  p.onTime(p.cursor.measure, { beats: b ?? 4, beatType: t ?? 4 });
                }}
              >
                {[...new Set([...TIMES, `${a.timeSignature.beats}/${a.timeSignature.beatType}`])].map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
            </label>
            <label>
              Key
              <select value={a.keySignature} onChange={(e) => p.onKey(p.cursor.measure, e.target.value)}>
                {SUPPORTED_KEYS.map((k) => (
                  <option key={k} value={k}>
                    {k.endsWith('m') ? `${k.slice(0, -1)} minor` : `${k} major`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted small">Changes apply from this measure on.</p>
          <div className="btn-row wrap">
            <button onClick={() => p.onInsertMeasures(p.cursor.measure, 1)}>+ Before</button>
            <button onClick={() => p.onInsertMeasures(p.cursor.measure + 1, 1)}>+ After</button>
            <button onClick={() => p.onInsertMeasures(attrs.length, 4)}>+4 at end</button>
            <button className="danger" onClick={() => p.onDeleteMeasure(p.cursor.measure)}>Delete measure</button>
          </div>
        </section>
      )}

      <section>
        <h3>Smart tools</h3>
        <button className="btn primary full" onClick={p.onHarmonize}>
          ✦ Auto-harmonize melody
        </button>
        <p className="muted small">
          Writes alto, tenor and bass under the top-voice melody, with a cadence at the end and no parallel fifths or octaves.
        </p>
        <h4>Range check</h4>
        {p.issues.length === 0 ? (
          <p className="ok small">✓ Every note is playable on its staff.</p>
        ) : (
          <ul className="issues">
            {p.issues.slice(0, 12).map((i) => (
              <li key={i.id}>
                <button className="link" onClick={() => p.onJump(i.id)}>
                  m.{i.measure + 1} {p.score.parts[i.part]?.staves[i.staff]?.name ?? p.score.parts[i.part]?.name}: {i.midi < i.low ? 'too low' : 'too high'}
                </button>
              </li>
            ))}
            {p.issues.length > 12 && <li className="muted">and {p.issues.length - 12} more</li>}
          </ul>
        )}
      </section>
    </aside>
  );
}
