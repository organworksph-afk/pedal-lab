import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { TEMPLATES, type ScoreSetup, type TemplateId } from '../model/factory';
import { SUPPORTED_KEYS } from '../model/keys';

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('input, select, button');
    first?.focus();
  }, []);
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label={title} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-panel" ref={ref}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function NewScoreDialog({ onCreate, onClose }: { onCreate: (s: ScoreSetup) => void; onClose: () => void }) {
  const [setup, setSetup] = useState<ScoreSetup>({
    title: '',
    composer: '',
    template: 'organ',
    keySignature: 'F',
    timeSignature: { beats: 4, beatType: 4 },
    tempoBpm: 90,
    measures: 16,
  });
  const set = <K extends keyof ScoreSetup>(k: K, v: ScoreSetup[K]): void => setSetup((s) => ({ ...s, [k]: v }));

  return (
    <Modal title="New score" onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate(setup);
        }}
      >
        <label>
          Title
          <input value={setup.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Purihin ang Diyos" />
        </label>
        <label>
          Composer / arranger
          <input value={setup.composer} onChange={(e) => set('composer', e.target.value)} />
        </label>
        <fieldset>
          <legend>Ensemble</legend>
          <div className="templates">
            {TEMPLATES.map((t) => (
              <label key={t.id} className={`tpl ${setup.template === t.id ? 'on' : ''}`}>
                <input type="radio" name="tpl" checked={setup.template === t.id} onChange={() => set('template', t.id as TemplateId)} />
                <b>{t.name}</b>
                <span>{t.description}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="row">
          <label>
            Key
            <select value={setup.keySignature} onChange={(e) => set('keySignature', e.target.value)}>
              {SUPPORTED_KEYS.map((k) => (
                <option key={k} value={k}>
                  {k.endsWith('m') ? `${k.slice(0, -1)} minor` : `${k} major`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Time
            <select
              value={`${setup.timeSignature.beats}/${setup.timeSignature.beatType}`}
              onChange={(e) => {
                const [b, t] = e.target.value.split('/').map(Number);
                set('timeSignature', { beats: b ?? 4, beatType: t ?? 4 });
              }}
            >
              {['4/4', '3/4', '2/4', '6/8', '2/2', '3/2', '6/4', '9/8', '12/8', '5/4'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label>
            Tempo ♩=
            <input type="number" min={20} max={300} value={setup.tempoBpm} onChange={(e) => set('tempoBpm', Number(e.target.value) || 90)} />
          </label>
          <label>
            Measures
            <input type="number" min={1} max={500} value={setup.measures} onChange={(e) => set('measures', Number(e.target.value) || 1)} />
          </label>
        </div>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Create score
          </button>
        </div>
      </form>
    </Modal>
  );
}

const SHORTCUTS: Array<[string, string]> = [
  ['A – G', 'Write that note at the cursor (nearest octave)'],
  ['Shift + A – G', 'Add that note to the chord'],
  ['R or 0', 'Write a rest'],
  ['7 6 5 4 3 2 1', 'Whole, half, quarter, eighth, 16th, 32nd, 64th'],
  ['.', 'Dot on / off'],
  ['↑ / ↓', 'Move the note up / down an octave'],
  ['Shift + ↑ / ↓', 'Move the note one step'],
  ['+  -  =', 'Sharp, flat, natural'],
  ['T', 'Tie to the next note'],
  ['Ctrl + 3', 'Make a triplet'],
  ['← / →', 'Previous / next note'],
  ['Backspace', 'Delete'],
  ['V', 'Switch voice 1 / 2'],
  ['W / S', 'Write tool / Select tool'],
  ['H', 'Hover sound on / off (hear notes without writing them)'],
  ['Space', 'Play / stop'],
  ['Ctrl + Z / Ctrl + Shift + Z', 'Undo / redo'],
  ['Ctrl + S / Ctrl + O', 'Save / open'],
];

export function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How to write music" onClose={onClose}>
      <div className="help">
        <p>
          <b>Mouse:</b> pick a note value in the palette, then click the staff where the note goes, or drag the note from the palette onto the
          staff. With the Select tool, drag a note up or down to change its pitch.
        </p>
        <p>
          <b>MIDI:</b> click <i>MIDI in</i> and play your keyboard or pedalboard. Each key you press is written at the cursor; keys held together
          become a chord.
        </p>
        <table>
          <tbody>
            {SHORTCUTS.map(([k, v]) => (
              <tr key={k}>
                <td>
                  <kbd>{k}</kbd>
                </td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted">On a Mac use ⌘ instead of Ctrl.</p>
      </div>
    </Modal>
  );
}
