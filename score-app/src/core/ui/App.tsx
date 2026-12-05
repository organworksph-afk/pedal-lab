import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { Pitch, PitchStep, Score } from '../model/types';
import { demoScore } from '../model/fixtures/demoScore';
import { createScore, type ScoreSetup } from '../model/factory';
import { resolveAttributes } from '../model/attributes';
import { diatonicIndex, midiToPitch, middleLinePitch, nearestPitch, pitchName, pitchToMidi, fromDiatonic } from '../model/pitch';
import {
  applyEdit,
  keyAt,
  locate,
  nextRef,
  noteBefore,
  prevRef,
  voiceEvents,
  type Cursor,
  type Edit,
  type EditResult,
} from '../editing/edits';
import { historyReducer, initHistory } from '../editing/history';
import { onsetOf } from '../editing/voice';
import { harmonize } from '../smart/harmonize';
import { rangeIssues } from '../smart/ranges';
import { buildSchedule } from '../audio/schedule';
import { PlaybackEngine } from '../audio/engine';
import { exportMidi } from '../io/midi';
import { exportMusicXML, importMusicXML } from '../io/musicxml';
import { FILE_EXTENSION, parseScoreFile, serializeScore } from '../io/json';
import { getStorage, isElectron } from '../platform/storage';
import { ScoreView, type PlacePos, type ScoreViewHandle } from './ScoreView';
import { Palette, type EntryState } from './Palette';
import { Inspector } from './Inspector';
import { HelpDialog, NewScoreDialog } from './Dialogs';
import { KEY_TO_TICKS, durationName, type PaletteItem } from './palette';
import './styles.css';

const AUTOSAVE_KEY = 'owph.score.autosave.v1';
const HOVER_KEY = 'owph.hoverSound';

function loadHover(): boolean {
  try {
    return localStorage.getItem(HOVER_KEY) === '1';
  } catch {
    return false;
  }
}

function loadInitial(): Score {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (raw) return parseScoreFile(raw);
  } catch {
    /* storage unavailable or corrupt: start with the demo */
  }
  return demoScore;
}

const slug = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'score';
const STEP_KEYS: Readonly<Record<string, PitchStep>> = { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G' };

export function App() {
  const [history, dispatch] = useReducer(historyReducer, undefined, () => initHistory(loadInitial()));
  const score = history.present;
  const scoreRef = useRef(score);
  scoreRef.current = score;

  const [cursor, setCursor] = useState<Cursor>({ part: 0, staff: 0, voice: 0, measure: 0, tick: 0 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectionFromClick, setSelectionFromClick] = useState(false);
  const [entry, setEntry] = useState<EntryState>({ base: 480, dotted: false, rest: false });
  const [voice, setVoice] = useState(0);
  const [mode, setMode] = useState<'select' | 'write'>('write');
  const [message, setMessage] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [dialog, setDialog] = useState<null | 'new' | 'help'>(null);
  const [midiState, setMidiState] = useState<'off' | 'on' | 'blocked' | 'none'>('off');
  const [hoverSound, setHoverSound] = useState<boolean>(loadHover);
  const engineRef = useRef<PlaybackEngine | null>(null);
  const viewRef = useRef<ScoreViewHandle>(null);
  const storage = useMemo(() => getStorage(), []);
  const entryTicks = entry.dotted ? entry.base * 1.5 : entry.base;

  const selected = useMemo(() => (selectedId ? locate(score, selectedId) : null), [score, selectedId]);
  const issues = useMemo(() => rangeIssues(score), [score]);
  const warnings = useMemo(() => new Set(issues.map((i) => i.id)), [issues]);

  // Keep the cursor inside the score after undo, deletes or loads.
  useEffect(() => {
    const p = score.parts[cursor.part];
    if (!p || cursor.measure >= p.measures.length || cursor.staff >= p.staves.length) {
      setCursor({ part: 0, staff: 0, voice: 0, measure: 0, tick: 0 });
    }
  }, [score, cursor]);

  // Autosave (one viewer, one browser; Save is the real file).
  useEffect(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, serializeScore(score));
    } catch {
      /* private mode or quota: ignore */
    }
  }, [score]);

  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(() => setMessage(null), 5000); // UI toast only, not musical timing
    return () => window.clearTimeout(id);
  }, [message]);

  /* ------------------------------ editing ------------------------------ */

  const commit = useCallback((edit: Edit): EditResult => {
    const r = applyEdit(scoreRef.current, edit);
    if (r.score !== scoreRef.current) {
      scoreRef.current = r.score;
      dispatch({ type: 'commit', score: r.score });
    }
    if (r.cursor) setCursor(r.cursor);
    if (r.focusId !== undefined) setSelectedId(r.focusId);
    if (r.message) setMessage(r.message);
    return r;
  }, []);

  const engine = (): PlaybackEngine => {
    if (!engineRef.current) engineRef.current = new PlaybackEngine('./samples/');
    return engineRef.current;
  };

  const isPedal = (part: number, staff: number): boolean => {
    const p = scoreRef.current.parts[part];
    return p?.instrument === 'church_organ' && p.staves.length === 3 && staff === 2;
  };

  const preview = (pitches: readonly Pitch[], part: number, staff: number, measure: number, seconds?: number): void => {
    const p = scoreRef.current.parts[part];
    if (!p || pitches.length === 0) return;
    const key = keyAt(scoreRef.current, part, measure);
    const e = engine();
    void e.ensureStarted().then(() => {
      for (const pitch of pitches) e.preview(pitchToMidi(pitch, key), p.instrument, isPedal(part, staff), seconds);
    });
  };

  /** Turning hover sound on is a click, which is what browsers need before audio may start. */
  const toggleHover = (): void => {
    const next = !hoverSound;
    setHoverSound(next);
    try {
      localStorage.setItem(HOVER_KEY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (next) void engine().ensureStarted();
    setMessage(next ? 'Hover sound on: move over the staff to hear notes. Nothing is written until you click.' : 'Hover sound off.');
  };

  const target = (): string | null => selectedId;

  const insertAt = (c: Cursor, pitches: Pitch[], rest: boolean, ticks = entryTicks): void => {
    const r = commit({ type: 'insert', cursor: c, pitches, rest, ticks });
    setSelectionFromClick(false);
    if (!rest && r.focusId) preview(pitches, c.part, c.staff, c.measure);
  };

  const enterStep = (step: PitchStep, chord: boolean): void => {
    const s = scoreRef.current;
    if (chord) {
      const id = target();
      const ref = id ? locate(s, id) : null;
      if (!ref || ref.event.isRest) {
        setMessage('Select a note first, then Shift + letter adds to its chord.');
        return;
      }
      const top = ref.event.pitches.reduce((hi, p) => (diatonicIndex(p) > diatonicIndex(hi) ? p : hi));
      let p = nearestPitch(step, top);
      if (diatonicIndex(p) <= diatonicIndex(top)) p = fromDiatonic(diatonicIndex(p) + 7);
      commit({ type: 'addPitch', id: ref.event.id, pitch: p });
      preview([p], ref.part, ref.staff, ref.measure);
      return;
    }
    const c = { ...cursor, voice };
    const prev = noteBefore(s, c);
    const clef = resolveAttributes(s.parts[c.part] ?? s.parts[0]!)[c.measure]?.clefs[c.staff] ?? 'treble';
    const ref = prev ? prev.pitches.reduce((hi, p) => (diatonicIndex(p) > diatonicIndex(hi) ? p : hi)) : middleLinePitch(clef);
    insertAt(c, [nearestPitch(step, ref)], false);
  };

  const applyItem = (item: PaletteItem, id: string | null = target()): void => {
    if (item.kind === 'duration') return;
    if (!id) {
      setMessage('Select a note first.');
      return;
    }
    switch (item.kind) {
      case 'sharp': commit({ type: 'alterPitch', id, delta: 1 }); break;
      case 'flat': commit({ type: 'alterPitch', id, delta: -1 }); break;
      case 'natural': commit({ type: 'alterPitch', id, delta: 'natural' }); break;
      case 'tie': commit({ type: 'toggleTie', id }); break;
      case 'dot': commit({ type: 'toggleDot', id }); break;
      case 'triplet': commit({ type: 'triplet', id }); break;
    }
  };

  const setDuration = (ticks: number): void => {
    if (selectionFromClick && selectedId) {
      commit({ type: 'setDuration', id: selectedId, ticks });
      return;
    }
    setEntry((e) => ({ ...e, base: ticks, dotted: false }));
  };

  const moveSelection = (dir: 1 | -1): void => {
    const s = scoreRef.current;
    const ref = selectedId ? locate(s, selectedId) : null;
    if (ref) {
      const n = dir === 1 ? nextRef(s, ref) : prevRef(s, ref);
      if (n) {
        setSelectedId(n.event.id);
        setSelectionFromClick(true);
        setCursor({ part: n.part, staff: n.staff, voice: n.voice, measure: n.measure, tick: n.onset });
      }
      return;
    }
    const events = voiceEvents(s, cursor.part, cursor.measure, cursor.staff, voice);
    let idx = 0;
    let t = 0;
    for (let i = 0; i < events.length; i++) {
      if (t >= cursor.tick) {
        idx = i;
        break;
      }
      t += events[i]?.durationTicks ?? 0;
      idx = i + 1;
    }
    const pick = dir === 1 ? Math.min(idx, events.length - 1) : idx - 1;
    if (pick >= 0 && events[pick]) {
      setSelectedId(events[pick].id);
      setSelectionFromClick(true);
      setCursor({ ...cursor, voice, tick: onsetOf(events, pick) });
    } else if (dir === -1 && cursor.measure > 0) {
      const prevEvents = voiceEvents(s, cursor.part, cursor.measure - 1, cursor.staff, voice);
      const last = prevEvents.length - 1;
      const e = prevEvents[last];
      if (e) {
        setSelectedId(e.id);
        setSelectionFromClick(true);
        setCursor({ ...cursor, voice, measure: cursor.measure - 1, tick: onsetOf(prevEvents, last) });
      }
    }
  };

  const deleteTarget = (): void => {
    if (selectedId) {
      commit({ type: 'delete', id: selectedId });
      return;
    }
    // No selection: delete the note just before the cursor, like a text editor.
    const s = scoreRef.current;
    const events = voiceEvents(s, cursor.part, cursor.measure, cursor.staff, voice);
    let t = 0;
    let found: string | null = null;
    for (const e of events) {
      if (t >= cursor.tick) break;
      if (!e.isRest) found = e.id;
      t += e.durationTicks;
    }
    if (found) commit({ type: 'delete', id: found });
  };

  /* ------------------------------ playback ------------------------------ */

  const stop = useCallback((): void => {
    engineRef.current?.stop();
    setPlaying(false);
    viewRef.current?.setPlayhead(null);
    viewRef.current?.clearPlaying();
  }, []);

  const play = async (): Promise<void> => {
    if (playing) {
      stop();
      return;
    }
    const s = scoreRef.current;
    const schedule = buildSchedule(s);
    const from = schedule.measureStarts[cursor.measure] ?? 0;
    const pedals = new Set<string>();
    s.parts.forEach((p, pi) => p.staves.forEach((_, si) => isPedal(pi, si) && pedals.add(`${pi}:${si}`)));
    setPlaying(true);
    try {
      await engine().play(
        schedule,
        s.tempoBpm,
        from,
        pedals,
        (ids, on) => viewRef.current?.setPlaying(ids, on),
        () => {
          setPlaying(false);
          viewRef.current?.setPlayhead(null);
          viewRef.current?.clearPlaying();
        },
      );
      if (engine().sound === 'synth') setMessage('Pipe samples could not load here, so playback uses a synthesized organ.');
    } catch (e) {
      setPlaying(false);
      setMessage(`Playback failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // The playhead follows the Transport's position on every animation frame.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const frame = (): void => {
      const e = engineRef.current;
      if (e?.isPlaying()) viewRef.current?.setPlayhead(e.currentTick());
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  /* ------------------------------ files ------------------------------ */

  const newScore = (setup: ScoreSetup): void => {
    stop();
    commit({ type: 'replace', score: createScore(setup) });
    setCursor({ part: 0, staff: 0, voice: 0, measure: 0, tick: 0 });
    setVoice(0);
    setDialog(null);
    setMessage('New score ready. Type A–G or click the staff to start.');
  };

  const save = async (): Promise<void> => {
    await storage.saveAs({ name: `${slug(score.title)}${FILE_EXTENSION}`, contents: serializeScore(score) });
  };

  const open = async (): Promise<void> => {
    const f = await storage.open([FILE_EXTENSION, '.json', '.musicxml', '.xml']);
    if (!f) return;
    try {
      const text = typeof f.contents === 'string' ? f.contents : new TextDecoder().decode(f.contents);
      const next = /\.(musicxml|xml)$/i.test(f.name) ? importMusicXML(text) : parseScoreFile(text);
      stop();
      commit({ type: 'replace', score: next });
      setCursor({ part: 0, staff: 0, voice: 0, measure: 0, tick: 0 });
      setMessage(`Opened ${f.name}`);
    } catch (e) {
      setMessage(`Couldn't open ${f.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const exportXml = async (): Promise<void> => {
    await storage.saveAs({ name: `${slug(score.title)}.musicxml`, contents: exportMusicXML(score) });
  };
  const exportMid = async (): Promise<void> => {
    await storage.saveAs({ name: `${slug(score.title)}.mid`, contents: exportMidi(score) });
  };

  const doHarmonize = (): void => {
    const r = harmonize(scoreRef.current);
    if (r.score !== scoreRef.current) commit({ type: 'replace', score: r.score });
    setMessage(r.message);
  };

  /* ------------------------------ MIDI keyboard in ------------------------------ */

  const midiHeld = useRef(new Set<number>());
  const midiChordId = useRef<string | null>(null);
  const midiHandler = useRef<(status: number, d1: number, d2: number) => void>(() => undefined);
  midiHandler.current = (status, d1, d2) => {
    const type = status & 0xf0;
    if (engineRef.current?.isPlaying()) return;
    if (type === 0x90 && d2 > 0) {
      const key = keyAt(scoreRef.current, cursor.part, cursor.measure);
      const pitch = midiToPitch(d1, key);
      if (midiHeld.current.size > 0 && midiChordId.current) {
        commit({ type: 'addPitch', id: midiChordId.current, pitch });
      } else {
        const r = commit({ type: 'insert', cursor: { ...cursor, voice }, pitches: [pitch], rest: entry.rest, ticks: entryTicks });
        midiChordId.current = r.focusId ?? null;
      }
      midiHeld.current.add(d1);
    } else if (type === 0x80 || (type === 0x90 && d2 === 0)) {
      midiHeld.current.delete(d1);
    }
  };

  const connectMidi = async (): Promise<void> => {
    if (!('requestMIDIAccess' in navigator)) {
      setMidiState('none');
      setMessage('This browser has no Web MIDI. Use Chrome or Edge.');
      return;
    }
    try {
      const access = await navigator.requestMIDIAccess();
      const bind = (): void => {
        access.inputs.forEach((input) => {
          input.onmidimessage = (ev) => {
            const d = ev.data;
            if (d && d.length >= 3) midiHandler.current(d[0] ?? 0, d[1] ?? 0, d[2] ?? 0);
          };
        });
      };
      bind();
      access.onstatechange = bind;
      setMidiState('on');
      setMessage(access.inputs.size > 0 ? `MIDI in: ${[...access.inputs.values()].map((i) => i.name).join(', ')}` : 'MIDI is on. Plug in a keyboard or pedalboard.');
    } catch {
      setMidiState('blocked');
      setMessage('MIDI access was blocked by the browser.');
    }
  };

  /* ------------------------------ keyboard ------------------------------ */

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName ?? '';
      if (dialog) {
        if (e.key === 'Escape') setDialog(null);
        return;
      }
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key;
      const lower = k.toLowerCase();

      if (mod) {
        if (lower === 'z') { e.preventDefault(); dispatch({ type: e.shiftKey ? 'redo' : 'undo' }); setSelectedId(null); }
        else if (lower === 'y') { e.preventDefault(); dispatch({ type: 'redo' }); }
        else if (lower === 's') { e.preventDefault(); void save(); }
        else if (lower === 'o') { e.preventDefault(); void open(); }
        else if (k === '3') { e.preventDefault(); applyItem({ kind: 'triplet' }); }
        return;
      }
      if (e.altKey) return;

      if (k === ' ') { e.preventDefault(); void play(); return; }
      if (STEP_KEYS[lower]) { e.preventDefault(); enterStep(STEP_KEYS[lower] ?? 'C', e.shiftKey); return; }
      if (lower === 'r' || k === '0') { e.preventDefault(); insertAt({ ...cursor, voice }, [], true); return; }
      if (KEY_TO_TICKS[k]) { e.preventDefault(); setDuration(KEY_TO_TICKS[k] ?? 480); return; }
      if (k === '.') {
        e.preventDefault();
        if (selectionFromClick && selectedId) commit({ type: 'toggleDot', id: selectedId });
        else setEntry((x) => ({ ...x, dotted: !x.dotted }));
        return;
      }
      const id = target();
      if (k === 'ArrowUp' || k === 'ArrowDown') {
        e.preventDefault();
        if (!id) return;
        const dir = k === 'ArrowUp' ? 1 : -1;
        const r = e.shiftKey ? commit({ type: 'shiftPitch', id, steps: dir }) : commit({ type: 'shiftOctave', id, octaves: dir });
        const ref = locate(r.score, id);
        if (ref && !ref.event.isRest) preview(ref.event.pitches, ref.part, ref.staff, ref.measure);
        return;
      }
      if (k === 'ArrowLeft') { e.preventDefault(); moveSelection(-1); return; }
      if (k === 'ArrowRight') { e.preventDefault(); moveSelection(1); return; }
      if (k === '+' || k === '#') { e.preventDefault(); applyItem({ kind: 'sharp' }); return; }
      if (k === '-') { e.preventDefault(); applyItem({ kind: 'flat' }); return; }
      if (k === '=') { e.preventDefault(); applyItem({ kind: 'natural' }); return; }
      if (lower === 't') { e.preventDefault(); applyItem({ kind: 'tie' }); return; }
      if (k === 'Backspace' || k === 'Delete') { e.preventDefault(); deleteTarget(); return; }
      if (k === 'Escape') { setSelectedId(null); return; }
      if (lower === 'v') { setVoice((v) => (v === 0 ? 1 : 0)); return; }
      if (lower === 'h') { toggleHover(); return; }
      if (lower === 'w') { setMode('write'); return; }
      if (lower === 's') { setMode('select'); return; }
      if (k === '?') { setDialog('help'); return; }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /* ------------------------------ view callbacks ------------------------------ */

  const onPlace = (pos: PlacePos): void => {
    setCursor(pos.cursor);
    insertAt(pos.cursor, [pos.pitch], entry.rest);
  };

  const onDrop = (item: PaletteItem, pos: PlacePos | null, noteId: string | null): void => {
    if (item.kind === 'duration') {
      if (!pos) return;
      const plain = [1920, 960, 480, 240, 120, 60, 30];
      const dotted = !plain.includes(item.ticks) && plain.includes(item.ticks / 1.5);
      setEntry({ base: dotted ? item.ticks / 1.5 : item.ticks, dotted, rest: item.rest });
      setCursor(pos.cursor);
      insertAt(pos.cursor, [pos.pitch], item.rest, item.ticks);
      return;
    }
    applyItem(item, noteId ?? target());
  };

  const pitchLabel = (p: Pitch, part: number, measure: number): string => pitchName(p, keyAt(scoreRef.current, part, measure));
  const dragLabel = (id: string, steps: number): string => {
    const ref = locate(scoreRef.current, id);
    if (!ref || ref.event.isRest) return '';
    const top = ref.event.pitches.reduce((hi, p) => (diatonicIndex(p) > diatonicIndex(hi) ? p : hi));
    return pitchName(fromDiatonic(diatonicIndex(top) + steps), keyAt(scoreRef.current, ref.part, ref.measure));
  };

  const a = resolveAttributes(score.parts[cursor.part] ?? score.parts[0]!)[cursor.measure];
  const beatTicks = a ? 1920 / a.timeSignature.beatType : 480;
  const beat = Math.floor(cursor.tick / beatTicks) + 1;
  const web = !isElectron();

  return (
    <div className="app">
      <header className="topbar">
        {web && (
          <a className="back" href="../" title="Back to Pedal Lab">
            ←
          </a>
        )}
        <div className="brand">
          <span className="brand-name">ORGANWORKS</span>
          <span className="brand-sub">SCORE</span>
        </div>
        <nav className="tools" aria-label="File and playback">
          <button onClick={() => setDialog('new')}>New</button>
          <button onClick={() => void open()} title="Open a score or MusicXML file (Ctrl+O)">Open</button>
          <button onClick={() => void save()} title="Save (Ctrl+S)">Save</button>
          <span className="sep" />
          <button onClick={() => void exportXml()} title="For Finale, Dorico, MuseScore, Sibelius">MusicXML</button>
          <button onClick={() => void exportMid()} title="Standard MIDI file (pedal on channel 3)">MIDI</button>
          <button onClick={() => window.print()} title="Print or save as PDF">Print / PDF</button>
          <span className="sep" />
          <button onClick={() => { dispatch({ type: 'undo' }); setSelectedId(null); }} disabled={history.past.length === 0} title="Undo (Ctrl+Z)">↶</button>
          <button onClick={() => dispatch({ type: 'redo' })} disabled={history.future.length === 0} title="Redo (Ctrl+Shift+Z)">↷</button>
          <span className="sep" />
          <button className={`play ${playing ? 'on' : ''}`} onClick={() => void play()} title="Play from the cursor's measure (Space)">
            {playing ? '■ Stop' : '▶ Play'}
          </button>
          <button className={hoverSound ? 'on' : ''} onClick={toggleHover} aria-pressed={hoverSound} title="Hear notes as you move over the staff, without writing them (H)">
            {hoverSound ? '🔊 Hover' : '🔈 Hover'}
          </button>
          <button className={midiState === 'on' ? 'on' : ''} onClick={() => void connectMidi()} title="Write notes from a MIDI keyboard or pedalboard">
            MIDI in
          </button>
          <button onClick={() => setDialog('help')} title="Shortcuts (?)">?</button>
        </nav>
      </header>

      <div className="layout">
        <Palette
          entry={entry}
          voice={voice}
          mode={mode}
          hasTarget={!!selected && !selected.event.isRest}
          onEntry={setEntry}
          onVoice={(v) => { setVoice(v); setCursor((c) => ({ ...c, voice: v })); }}
          onMode={setMode}
          onApply={(item) => applyItem(item)}
        />

        <main className="workspace">
          <section className="paper">
            <h1 className="score-title">{score.title}</h1>
            {score.composer && <p className="score-composer">{score.composer}</p>}
            <p className="score-tempo">♩ = {score.tempoBpm}</p>
            <ScoreView
              ref={viewRef}
              score={score}
              cursor={{ ...cursor, voice }}
              selectedId={selectedId}
              mode={mode}
              voice={voice}
              warnings={warnings}
              pitchLabel={pitchLabel}
              dragLabel={dragLabel}
              onPlace={onPlace}
              onCursor={(c) => { setCursor(c); setSelectedId(null); }}
              onSelect={(id, c) => { setSelectedId(id); setSelectionFromClick(true); setCursor(c); setVoice(c.voice); }}
              onDragPitch={(id, steps) => {
                const r = commit({ type: 'shiftPitch', id, steps });
                const ref = locate(r.score, id);
                if (ref) preview(ref.event.pitches, ref.part, ref.staff, ref.measure);
              }}
              onDrop={onDrop}
              hoverSound={hoverSound}
              onHover={(pos) => preview([pos.pitch], pos.cursor.part, pos.cursor.staff, pos.cursor.measure, 0.35)}
            />
          </section>
        </main>

        <Inspector
          score={score}
          cursor={cursor}
          selected={selected}
          issues={issues}
          onMeta={(m) => commit({ type: 'setMeta', ...m })}
          onTime={(at, time) => commit({ type: 'setTimeSignature', at, time })}
          onKey={(at, key) => commit({ type: 'setKeySignature', at, key })}
          onInsertMeasures={(at, count) => commit({ type: 'insertMeasures', at, count })}
          onDeleteMeasure={(at) => commit({ type: 'deleteMeasure', at })}
          onLyric={(id, verse, text, advance) => {
            const r = commit({ type: 'setLyric', id, verse, text });
            if (advance) {
              let n = locate(r.score, id);
              n = n ? nextRef(r.score, n) : null;
              while (n && n.event.isRest) n = nextRef(r.score, n);
              if (n) {
                setSelectedId(n.event.id);
                setCursor({ part: n.part, staff: n.staff, voice: n.voice, measure: n.measure, tick: n.onset });
              }
            }
          }}
          onApply={(item) => applyItem(item)}
          onDelete={deleteTarget}
          onHarmonize={doHarmonize}
          onJump={(id) => {
            const r = locate(score, id);
            if (r) {
              setSelectedId(id);
              setSelectionFromClick(true);
              setCursor({ part: r.part, staff: r.staff, voice: r.voice, measure: r.measure, tick: r.onset });
            }
          }}
        />
      </div>

      <footer className="status">
        <span className={`pill ${mode}`}>{mode === 'write' ? '✎ Write' : '⬚ Select'}</span>
        <span>{entry.rest ? 'Rest' : 'Note'}: {durationName(entryTicks)}</span>
        <span>Voice {voice + 1}</span>
        <span>Measure {cursor.measure + 1}, beat {beat}</span>
        {hoverSound && <span className="pill write">🔊 Hover sound</span>}
        {issues.length > 0 && <span className="warn">{issues.length} out of range</span>}
        {message && <span className="msg" role="status">{message}</span>}
        <span className="hint">Type A–G · 1–7 lengths · ? for help</span>
      </footer>

      {dialog === 'new' && <NewScoreDialog onCreate={newScore} onClose={() => setDialog(null)} />}
      {dialog === 'help' && <HelpDialog onClose={() => setDialog(null)} />}
    </div>
  );
}
