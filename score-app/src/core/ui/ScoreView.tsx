import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { DragEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Renderer } from 'vexflow';
import type { Pitch, Score } from '../model/types';
import { fromDiatonic, topLineIndex } from '../model/pitch';
import { drawEngraved, scoreToVexFlow, type EngravedEvent, type EngravedScore, type EngravedStave } from '../engraving/scoreToVexFlow';
import type { Cursor } from '../editing/edits';
import { capacityAt } from '../editing/edits';
import { buildSchedule, measureAtTick } from '../audio/schedule';
import { PALETTE_MIME, type PaletteItem } from './palette';

export interface PlacePos {
  cursor: Cursor;
  pitch: Pitch;
}

export interface ScoreViewHandle {
  setPlayhead(tick: number | null): void;
  setPlaying(ids: readonly string[], on: boolean): void;
  clearPlaying(): void;
}

interface ScoreViewProps {
  score: Score;
  cursor: Cursor | null;
  selectedId: string | null;
  mode: 'select' | 'write';
  voice: number;
  warnings: ReadonlySet<string>;
  pitchLabel: (pitch: Pitch, part: number, measure: number) => string;
  dragLabel: (id: string, steps: number) => string;
  onPlace: (pos: PlacePos) => void;
  onCursor: (cursor: Cursor) => void;
  onSelect: (id: string, cursor: Cursor) => void;
  onDragPitch: (id: string, steps: number) => void;
  onDrop: (item: PaletteItem, pos: PlacePos | null, noteId: string | null) => void;
  /** When set, hovering plays the pitch under the pointer (nothing is written). */
  hoverSound: boolean;
  onHover: (pos: PlacePos) => void;
}

interface Overlay {
  x: number;
  y: number;
  text: string;
}

const cls = (id: string): string => `vf-${id}`;

function findNoteEl(host: HTMLElement, id: string): Element | null {
  return host.querySelector(`[id="${CSS.escape(cls(id))}"]`) ?? host.querySelector(`[id="${CSS.escape(id)}"]`);
}

export const ScoreView = forwardRef<ScoreViewHandle, ScoreViewProps>(function ScoreView(props, ref) {
  const { score, cursor, selectedId, mode, voice, warnings } = props;
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const caretRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const engravedRef = useRef<EngravedScore | null>(null);
  const startsRef = useRef<number[]>([]);
  const lastSystemRef = useRef<number>(-1);
  const dragRef = useRef<{ id: string; y: number; steps: number; spacing: number; moved: boolean; cursor: Cursor } | null>(null);
  const [width, setWidth] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const lastHoverRef = useRef<string>('');

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(Math.floor(w));
    });
    ro.observe(frame);
    return () => ro.disconnect();
  }, []);

  // Draw. VexFlow objects live only in a ref for hit-testing; React state holds JSON.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || width < 320) return;
    host.replaceChildren();
    try {
      const engraved = scoreToVexFlow(score, { width });
      const renderer = new Renderer(host, Renderer.Backends.SVG);
      renderer.resize(engraved.width, engraved.height);
      drawEngraved(engraved, renderer.getContext());
      engravedRef.current = engraved;
      startsRef.current = buildSchedule(score).measureStarts;
      setError(null);
    } catch (e) {
      host.replaceChildren();
      engravedRef.current = null;
      setError(e instanceof Error ? e.message : String(e));
    }
    setRenderTick((n) => n + 1);
  }, [score, width]);

  // Selection and range-warning colouring (CSS classes, no redraw).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    host.querySelectorAll('.owph-selected, .owph-range').forEach((el) => el.classList.remove('owph-selected', 'owph-range'));
    for (const id of warnings) findNoteEl(host, id)?.classList.add('owph-range');
    if (selectedId) findNoteEl(host, selectedId)?.classList.add('owph-selected');
  }, [selectedId, warnings, renderTick]);

  // Caret.
  useEffect(() => {
    const caret = caretRef.current;
    const e = engravedRef.current;
    if (!caret) return;
    if (!e || !cursor) {
      caret.style.display = 'none';
      return;
    }
    const info = e.staveInfos.find((s) => s.part === cursor.part && s.staff === cursor.staff && s.measure === cursor.measure);
    if (!info) {
      caret.style.display = 'none';
      return;
    }
    const evs = e.events
      .filter((x) => x.part === cursor.part && x.staff === cursor.staff && x.measure === cursor.measure && x.voice === cursor.voice)
      .sort((a, b) => a.onset - b.onset);
    const at = evs.find((x) => x.onset >= cursor.tick);
    const x = at ? at.note.getAbsoluteX() - 7 : info.stave.getNoteEndX() - 6;
    const top = info.stave.getYForLine(0) - 14;
    const bottom = info.stave.getYForLine(4) + 14;
    caret.style.display = 'block';
    caret.style.left = `${x}px`;
    caret.style.top = `${top}px`;
    caret.style.height = `${bottom - top}px`;
    caret.dataset.voice = String(cursor.voice);
  }, [cursor, renderTick]);

  useImperativeHandle(
    ref,
    () => ({
      setPlayhead(tick) {
        const el = playheadRef.current;
        const e = engravedRef.current;
        if (!el) return;
        if (tick === null || !e) {
          el.style.display = 'none';
          lastSystemRef.current = -1;
          return;
        }
        const starts = startsRef.current;
        const mi = measureAtTick(starts, tick);
        const meas = e.measures.find((m) => m.index === mi);
        const info = e.staveInfos.find((s) => s.measure === mi);
        if (!meas || !info) return;
        const local = tick - (starts[mi] ?? 0);
        const cap = capacityAt(score, 0, mi);
        const points = new Map<number, number>();
        points.set(0, info.stave.getNoteStartX());
        for (const ev of e.events) if (ev.measure === mi && !points.has(ev.onset)) points.set(ev.onset, ev.note.getAbsoluteX());
        points.set(cap, info.stave.getNoteEndX());
        const sorted = [...points.entries()].sort((a, b) => a[0] - b[0]);
        let x = sorted[0]?.[1] ?? meas.x;
        for (let i = 0; i < sorted.length - 1; i++) {
          const [t0, x0] = sorted[i] ?? [0, 0];
          const [t1, x1] = sorted[i + 1] ?? [0, 0];
          if (local >= t0 && local <= t1) {
            x = x0 + ((x1 - x0) * (local - t0)) / Math.max(1, t1 - t0);
            break;
          }
        }
        el.style.display = 'block';
        el.style.left = `${x}px`;
        el.style.top = `${meas.top - 18}px`;
        el.style.height = `${meas.bottom - meas.top + 36}px`;
        if (meas.system !== lastSystemRef.current) {
          lastSystemRef.current = meas.system;
          el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      },
      setPlaying(ids, on) {
        const host = hostRef.current;
        if (!host) return;
        for (const id of ids) findNoteEl(host, id)?.classList.toggle('owph-playing', on);
      },
      clearPlaying() {
        hostRef.current?.querySelectorAll('.owph-playing').forEach((el) => el.classList.remove('owph-playing'));
      },
    }),
    [score],
  );

  /* ------------------------------ hit testing ------------------------------ */

  const local = (clientX: number, clientY: number): { x: number; y: number } => {
    const r = hostRef.current?.getBoundingClientRect();
    return { x: clientX - (r?.left ?? 0), y: clientY - (r?.top ?? 0) };
  };

  const staveAt = useCallback((x: number, y: number): EngravedStave | null => {
    const e = engravedRef.current;
    if (!e) return null;
    let best: EngravedStave | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const s of e.staveInfos) {
      const sx = s.stave.getX();
      if (x < sx || x > sx + s.stave.getWidth()) continue;
      const top = s.stave.getYForLine(0);
      const bottom = s.stave.getYForLine(4);
      if (y < top - 45 || y > bottom + 45) continue;
      const d = Math.abs(y - (top + bottom) / 2);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }, []);

  const pitchAt = (s: EngravedStave, y: number): Pitch => {
    const line = s.stave.getLineForY(y);
    const idx = topLineIndex(s.clef) - Math.round(line * 2);
    return fromDiatonic(Math.max(7, Math.min(70, idx)), null);
  };

  const tickAt = (s: EngravedStave, x: number, v: number): number => {
    const e = engravedRef.current;
    if (!e) return 0;
    let evs = e.events.filter((ev) => ev.part === s.part && ev.staff === s.staff && ev.measure === s.measure && ev.voice === v);
    if (evs.length === 0) evs = e.events.filter((ev) => ev.part === s.part && ev.staff === s.staff && ev.measure === s.measure && ev.voice === 0);
    evs.sort((a, b) => a.onset - b.onset);
    let tick = 0;
    for (const ev of evs) {
      if (ev.note.getAbsoluteX() - 10 <= x) tick = ev.onset;
    }
    return tick;
  };

  const noteAt = (x: number, y: number): EngravedEvent | null => {
    const e = engravedRef.current;
    if (!e) return null;
    let best: EngravedEvent | null = null;
    let bestD = Number.POSITIVE_INFINITY;
    for (const ev of e.events) {
      const bb = ev.note.getBoundingBox();
      if (!bb) continue;
      const pad = 4;
      if (x < bb.getX() - pad || x > bb.getX() + bb.getW() + pad || y < bb.getY() - pad || y > bb.getY() + bb.getH() + pad) continue;
      const cx = ev.note.getAbsoluteX();
      const d = Math.abs(x - cx);
      if (d < bestD) {
        bestD = d;
        best = ev;
      }
    }
    return best;
  };

  const posAt = (x: number, y: number): PlacePos | null => {
    const s = staveAt(x, y);
    if (!s) return null;
    return {
      cursor: { part: s.part, staff: s.staff, voice, measure: s.measure, tick: tickAt(s, x, voice) },
      pitch: pitchAt(s, y),
    };
  };

  /* ------------------------------ pointer input ------------------------------ */

  const onPointerDown = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    if (ev.button !== 0) return;
    const { x, y } = local(ev.clientX, ev.clientY);
    const hit = noteAt(x, y);
    if (hit && (mode === 'select' || !hit.note.isRest())) {
      const c: Cursor = { part: hit.part, staff: hit.staff, voice: hit.voice, measure: hit.measure, tick: hit.onset };
      props.onSelect(hit.id, c);
      if (!hit.note.isRest()) {
        const info = engravedRef.current?.staveInfos.find((s) => s.part === hit.part && s.staff === hit.staff && s.measure === hit.measure);
        const spacing = info ? info.stave.getSpacingBetweenLines() : 10;
        dragRef.current = { id: hit.id, y, steps: 0, spacing, moved: false, cursor: c };
        (ev.target as Element).setPointerCapture?.(ev.pointerId);
      }
      return;
    }
    const pos = posAt(x, y);
    if (!pos) return;
    if (mode === 'write') props.onPlace(pos);
    else props.onCursor(pos.cursor);
  };

  const onPointerMove = (ev: ReactPointerEvent<HTMLDivElement>): void => {
    const { x, y } = local(ev.clientX, ev.clientY);
    const drag = dragRef.current;
    if (drag) {
      const steps = Math.round((drag.y - y) / (drag.spacing / 2));
      if (steps !== drag.steps || Math.abs(drag.y - y) > 3) drag.moved = true;
      drag.steps = steps;
      setOverlay({ x: x + 14, y: y - 10, text: props.dragLabel(drag.id, steps) });
      return;
    }
    if (mode === 'write' || props.hoverSound) {
      const pos = posAt(x, y);
      setOverlay(pos ? { x: x + 14, y: y - 10, text: props.pitchLabel(pos.pitch, pos.cursor.part, pos.cursor.measure) } : null);
      if (pos && props.hoverSound && ev.buttons === 0) {
        const key = `${pos.cursor.part}:${pos.cursor.staff}:${pos.pitch.step}${pos.pitch.octave}`;
        if (key !== lastHoverRef.current) {
          lastHoverRef.current = key;
          props.onHover(pos);
        }
      } else if (!pos) {
        lastHoverRef.current = '';
      }
    } else if (overlay) {
      setOverlay(null);
    }
  };

  const onPointerUp = (): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag && drag.moved && drag.steps !== 0) props.onDragPitch(drag.id, drag.steps);
    if (mode !== 'write') setOverlay(null);
  };

  /* ------------------------------ palette drop ------------------------------ */

  const readItem = (ev: DragEvent): PaletteItem | null => {
    const raw = ev.dataTransfer.getData(PALETTE_MIME);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as PaletteItem;
    } catch {
      return null;
    }
  };

  const onDragOver = (ev: DragEvent<HTMLDivElement>): void => {
    if (!ev.dataTransfer.types.includes(PALETTE_MIME)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = 'copy';
    const { x, y } = local(ev.clientX, ev.clientY);
    const pos = posAt(x, y);
    setOverlay(pos ? { x: x + 14, y: y - 10, text: props.pitchLabel(pos.pitch, pos.cursor.part, pos.cursor.measure) } : null);
  };

  const onDrop = (ev: DragEvent<HTMLDivElement>): void => {
    const item = readItem(ev);
    if (!item) return;
    ev.preventDefault();
    const { x, y } = local(ev.clientX, ev.clientY);
    const hit = noteAt(x, y);
    props.onDrop(item, posAt(x, y), hit && !hit.note.isRest() ? hit.id : null);
    setOverlay(null);
  };

  return (
    <div ref={frameRef} className="score-frame">
      {error && (
        <div className="score-error" role="alert">
          Couldn&apos;t draw the score: {error}
        </div>
      )}
      <div
        className={`score-stage mode-${mode}${props.hoverSound ? ' hover-sound' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          lastHoverRef.current = '';
          if (!dragRef.current) setOverlay(null);
        }}
        onDragOver={onDragOver}
        onDragLeave={() => setOverlay(null)}
        onDrop={onDrop}
      >
        <div ref={hostRef} className="score-canvas" role="img" aria-label={`Score: ${score.title}`} />
        <div ref={caretRef} className="caret" aria-hidden="true" />
        <div ref={playheadRef} className="playhead" aria-hidden="true" />
        {overlay && (
          <div className="pitch-tip" style={{ left: overlay.x, top: overlay.y }} aria-hidden="true">
            {overlay.text}
          </div>
        )}
      </div>
    </div>
  );
});
