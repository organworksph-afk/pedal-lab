import type { DragEvent } from 'react';
import { DURATIONS, PALETTE_MIME, type PaletteItem } from './palette';

export interface EntryState {
  /** Undotted value in ticks. */
  base: number;
  dotted: boolean;
  rest: boolean;
}

interface PaletteProps {
  entry: EntryState;
  voice: number;
  mode: 'select' | 'write';
  hasTarget: boolean;
  onEntry: (next: EntryState) => void;
  onVoice: (voice: number) => void;
  onMode: (mode: 'select' | 'write') => void;
  onApply: (item: PaletteItem) => void;
}

const drag = (item: PaletteItem) => (ev: DragEvent<HTMLElement>) => {
  ev.dataTransfer.setData(PALETTE_MIME, JSON.stringify(item));
  ev.dataTransfer.effectAllowed = 'copy';
};

export function Palette({ entry, voice, mode, hasTarget, onEntry, onVoice, onMode, onApply }: PaletteProps) {
  const ticks = entry.dotted ? entry.base * 1.5 : entry.base;
  return (
    <aside className="palette" aria-label="Note palette">
      <div className="pal-group">
        <div className="pal-label">Tool</div>
        <div className="seg">
          <button className={mode === 'write' ? 'on' : ''} onClick={() => onMode('write')} title="Click the staff to write notes (W)">
            ✎ Write
          </button>
          <button className={mode === 'select' ? 'on' : ''} onClick={() => onMode('select')} title="Click notes to select, drag them up or down (S)">
            ⬚ Select
          </button>
        </div>
      </div>

      <div className="pal-group">
        <div className="pal-label">{entry.rest ? 'Rests' : 'Notes'} · drag onto the staff</div>
        <div className="pal-grid">
          {DURATIONS.map((d) => {
            const on = entry.base === d.ticks;
            return (
              <button
                key={d.ticks}
                className={`pal-item ${on ? 'on' : ''}`}
                draggable
                onDragStart={drag({ kind: 'duration', ticks: entry.dotted ? d.ticks * 1.5 : d.ticks, rest: entry.rest })}
                onClick={() => onEntry({ ...entry, base: d.ticks })}
                title={`${d.label} ${entry.rest ? 'rest' : 'note'} (key ${d.key})`}
              >
                <span className="glyph">{entry.rest ? d.restGlyph : d.glyph}</span>
                <span className="cap">{d.label}</span>
                <kbd>{d.key}</kbd>
              </button>
            );
          })}
        </div>
        <div className="seg mt">
          <button className={!entry.rest ? 'on' : ''} onClick={() => onEntry({ ...entry, rest: false })}>
            Notes
          </button>
          <button className={entry.rest ? 'on' : ''} onClick={() => onEntry({ ...entry, rest: true })} title="Rests (R)">
            Rests
          </button>
          <button className={entry.dotted ? 'on' : ''} onClick={() => onEntry({ ...entry, dotted: !entry.dotted })} title="Dotted (.)">
            Dot ·
          </button>
        </div>
        <p className="pal-hint">Current: {ticks} ticks</p>
      </div>

      <div className="pal-group">
        <div className="pal-label">Modify {hasTarget ? 'selected note' : '(select a note)'}</div>
        <div className="pal-grid three">
          {(
            [
              [{ kind: 'sharp' }, '♯', 'Sharp (+)'],
              [{ kind: 'flat' }, '♭', 'Flat (-)'],
              [{ kind: 'natural' }, '♮', 'Natural (=)'],
              [{ kind: 'tie' }, '‿', 'Tie (T)'],
              [{ kind: 'dot' }, '·', 'Dot (.)'],
              [{ kind: 'triplet' }, '3', 'Triplet (Ctrl+3)'],
            ] as Array<[PaletteItem, string, string]>
          ).map(([item, glyph, title]) => (
            <button key={title} className="pal-item small" draggable onDragStart={drag(item)} onClick={() => onApply(item)} disabled={!hasTarget} title={title}>
              <span className="glyph">{glyph}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="pal-group">
        <div className="pal-label">Voice</div>
        <div className="seg">
          <button className={voice === 0 ? 'on v1' : ''} onClick={() => onVoice(0)} title="Voice 1, stems up">
            1 ↑
          </button>
          <button className={voice === 1 ? 'on v2' : ''} onClick={() => onVoice(1)} title="Voice 2, stems down (V toggles)">
            2 ↓
          </button>
        </div>
      </div>
    </aside>
  );
}
