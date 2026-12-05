/**
 * Pure mapper: Score JSON -> laid-out VexFlow objects.
 *
 * Nothing here touches the DOM. Call it on every render and hand the result to
 * drawEngraved(); never keep the returned objects in React state.
 * All glyphs, stems, beams, ties and tuplets are produced by VexFlow.
 */
import {
  Accidental as VFAccidental,
  Annotation,
  BarlineType,
  Beam,
  Dot,
  Formatter,
  Modifier,
  Stave,
  StaveConnector,
  StaveNote,
  StaveTie,
  Tuplet,
  Voice,
} from 'vexflow';
import type { RenderContext } from 'vexflow';
import type { Clef, NoteEvent, Part, Pitch, Score, TimeSignature } from '../model/types';
import { resolveAttributes, type MeasureAttributes } from '../model/attributes';
import { displayAccidentals, sortPitches } from './accidentals';
import { toWrittenDuration } from './durations';
import { groupTuplets } from './tuplets';

export interface LayoutOptions {
  /** Drawing width in px. */
  width: number;
  /** Distance between staff tops within a system. */
  staffGap?: number;
  /** Extra space between systems. */
  systemGap?: number;
  /** Left and right page margin. */
  margin?: number;
  /** Extra left indent of the first system, where part names go. */
  firstIndent?: number;
}

export interface EngravedMeasure {
  /** 0-based measure index. */
  index: number;
  system: number;
  x: number;
  width: number;
  top: number;
  bottom: number;
}

export interface EngravedStave {
  stave: Stave;
  part: number;
  staff: number;
  measure: number;
  system: number;
  clef: Clef;
}

export interface EngravedEvent {
  id: string;
  note: StaveNote;
  part: number;
  staff: number;
  voice: number;
  measure: number;
  index: number;
  onset: number;
}

export interface EngravedScore {
  width: number;
  height: number;
  staves: Stave[];
  connectors: StaveConnector[];
  voices: Array<{ voice: Voice; stave: Stave }>;
  beams: Beam[];
  tuplets: Tuplet[];
  ties: StaveTie[];
  /** NoteEvent.id -> its VexFlow note, for selection and the playhead. */
  notesById: ReadonlyMap<string, StaveNote>;
  measures: EngravedMeasure[];
  systemCount: number;
  staveInfos: EngravedStave[];
  events: EngravedEvent[];
}

const REST_KEY: Readonly<Record<Clef, string>> = {
  treble: 'b/4',
  bass: 'd/3',
  alto: 'c/4',
  tenor: 'a/3',
};
/** Rest positions when two voices share a staff: voice 1 high, voice 2 low. */
const REST_KEY_UP: Readonly<Record<Clef, string>> = { treble: 'd/5', bass: 'f/3', alto: 'e/4', tenor: 'c/4' };
const REST_KEY_DOWN: Readonly<Record<Clef, string>> = { treble: 'g/4', bass: 'b/2', alto: 'a/3', tenor: 'f/3' };
/** A whole rest hangs from the 4th line, one step above the middle line. */
const WHOLE_REST_KEY: Readonly<Record<Clef, string>> = { treble: 'd/5', bass: 'f/3', alto: 'e/4', tenor: 'c/4' };

const MEASURE_PADDING = 24;

const timeString = (ts: TimeSignature): string => `${ts.beats}/${ts.beatType}`;
const vexKey = (p: Pitch): string => `${p.step.toLowerCase()}/${p.octave}`;

/* ------------------------------------------------------------------ */
/* Notes and voices                                                    */
/* ------------------------------------------------------------------ */

interface BuiltEvent {
  event: NoteEvent;
  note: StaveNote;
  onset: number;
  /** Pitches in the bottom-to-top order the note was built with. */
  sorted: Pitch[];
}

interface BuiltVoice {
  voice: Voice;
  events: BuiltEvent[];
  beams: Beam[];
  tuplets: Tuplet[];
}

function buildVoice(
  events: readonly NoteEvent[],
  printed: ReadonlyArray<ReadonlyArray<string | null>>,
  clef: Clef,
  attrs: MeasureAttributes,
  voiceIndex: number,
  voiceCount: number,
  notesById: Map<string, StaveNote>,
): BuiltVoice {
  const multi = voiceCount > 1;
  const stem = voiceIndex % 2 === 0 ? 1 : -1;
  const wholeMeasureRest =
    events.length === 1 && events[0]?.isRest === true && events[0].durationTicks === attrs.capacityTicks;

  let clock = 0;
  const built: BuiltEvent[] = events.map((event, e) => {
    const onset = clock;
    clock += event.durationTicks;
    if (event.isRest) {
      const d = wholeMeasureRest ? { type: 'w' as const, dots: 0 as const } : toWrittenDuration(event);
      const restKey = multi
        ? (voiceIndex % 2 === 0 ? REST_KEY_UP : REST_KEY_DOWN)[clef]
        : d.type === 'w'
          ? WHOLE_REST_KEY[clef]
          : REST_KEY[clef];
      const note = new StaveNote({
        keys: [restKey],
        duration: `${d.type}r`,
        dots: d.dots,
        clef,
        align_center: wholeMeasureRest,
      });
      for (let i = 0; i < d.dots; i++) Dot.buildAndAttach([note], { all: true });
      note.setAttribute('id', event.id);
      notesById.set(event.id, note);
      return { event, note, sorted: [], onset };
    }

    if (event.pitches.length === 0) throw new Error(`Note ${event.id} has no pitches and is not a rest`);
    const d = toWrittenDuration(event);
    const sorted = sortPitches(event.pitches);
    const note = new StaveNote({
      keys: sorted.map(vexKey),
      duration: d.type,
      dots: d.dots,
      clef,
      auto_stem: !multi,
      ...(multi ? { stem_direction: stem } : {}),
    });
    const row = printed[e] ?? [];
    sorted.forEach((p, i) => {
      const original = event.pitches.indexOf(p);
      const acc = row[original];
      if (acc) note.addModifier(new VFAccidental(acc), i);
    });
    for (let i = 0; i < d.dots; i++) Dot.buildAndAttach([note], { all: true });
    (event.lyrics ?? []).forEach((syllable) => {
      const ann = new Annotation(syllable || ' ');
      ann.setVerticalJustification(Annotation.VerticalJustify.BOTTOM);
      ann.setFont('Georgia', 12);
      note.addModifier(ann, 0);
    });
    note.setAttribute('id', event.id);
    notesById.set(event.id, note);
    return { event, note, sorted, onset };
  });

  const notes = built.map((b) => b.note);

  // Tuplets change note ticks, so they must exist before the notes join a voice.
  const tuplets = groupTuplets(events).map(
    (g) =>
      new Tuplet(notes.slice(g.start, g.end + 1), {
        num_notes: g.actual,
        notes_occupied: g.normal,
        bracketed: true,
        ratioed: false,
      }),
  );

  const voice = new Voice({ num_beats: attrs.timeSignature.beats, beat_value: attrs.timeSignature.beatType });
  voice.setMode(Voice.Mode.SOFT);
  voice.addTickables(notes);

  const beams = Beam.generateBeams(notes, {
    groups: Beam.getDefaultBeamGroups(timeString(attrs.timeSignature)),
    beam_rests: false,
    maintain_stem_directions: multi,
  });

  return { voice, events: built, beams, tuplets };
}

/* ------------------------------------------------------------------ */
/* Measure columns                                                     */
/* ------------------------------------------------------------------ */

interface StaffSlot {
  partIndex: number;
  staffIndex: number;
  clef: Clef;
  voices: BuiltVoice[];
}

interface Column {
  index: number;
  slots: StaffSlot[];
  formatter: Formatter;
  contentWidth: number;
  /** Attributes of the first part, used for system-level decisions. */
  attrs: MeasureAttributes[];
}

/** Width of clef/key/time modifiers at the start of a stave, measured by VexFlow. */
function modifierWidth(clef: Clef | null, key: string | null, time: TimeSignature | null): number {
  const plain = new Stave(0, 0, 1000).getNoteStartX();
  const s = new Stave(0, 0, 1000);
  if (clef) s.addClef(clef);
  if (key) s.addKeySignature(key);
  if (time) s.addTimeSignature(timeString(time));
  return s.getNoteStartX() - plain;
}

function validate(score: Score): number {
  if (score.ppq !== 480) throw new Error(`Score ppq must be 480, got ${String(score.ppq)}`);
  if (score.parts.length === 0) throw new Error('Score has no parts');
  const count = score.parts[0]?.measures.length ?? 0;
  for (const p of score.parts) {
    if (p.staves.length === 0) throw new Error(`${p.name} has no staves`);
    if (p.measures.length !== count) {
      throw new Error(`${p.name} has ${p.measures.length} measures, expected ${count}`);
    }
  }
  return count;
}

/* ------------------------------------------------------------------ */
/* Main mapper                                                         */
/* ------------------------------------------------------------------ */

export function scoreToVexFlow(score: Score, layout: LayoutOptions): EngravedScore {
  const measureCount = validate(score);
  let verses = 0;
  for (const p of score.parts) for (const m of p.measures) for (const sm of m.staves) for (const v of sm.voices) for (const e of v) verses = Math.max(verses, e.lyrics?.length ?? 0);
  const staffGap = layout.staffGap ?? 100 + verses * 20;
  const systemGap = layout.systemGap ?? 50;
  const margin = layout.margin ?? 20;
  const firstIndent = layout.firstIndent ?? 96;
  const notesById = new Map<string, StaveNote>();

  const partAttrs: MeasureAttributes[][] = score.parts.map((p: Part) => resolveAttributes(p));

  // 1. Build every measure column's voices and measure its minimum width.
  const columns: Column[] = [];
  for (let m = 0; m < measureCount; m++) {
    const slots: StaffSlot[] = [];
    const attrsForColumn: MeasureAttributes[] = [];
    score.parts.forEach((part, pi) => {
      const attrs = partAttrs[pi]?.[m];
      const measure = part.measures[m];
      if (!attrs || !measure) throw new Error(`${part.name}: missing measure ${m + 1}`);
      attrsForColumn.push(attrs);
      measure.staves.forEach((sm, si) => {
        const clef = attrs.clefs[si] ?? 'treble';
        const printed = displayAccidentals(sm.voices, attrs.keySignature);
        const voices = sm.voices.map((events, vi) =>
          buildVoice(events, printed[vi] ?? [], clef, attrs, vi, sm.voices.length, notesById),
        );
        slots.push({ partIndex: pi, staffIndex: si, clef, voices });
      });
    });

    const formatter = new Formatter();
    const all: Voice[] = [];
    for (const slot of slots) {
      const vs = slot.voices.map((v) => v.voice);
      if (vs.length > 0) formatter.joinVoices(vs);
      all.push(...vs);
    }
    const contentWidth = all.length > 0 ? formatter.preCalculateMinTotalWidth(all) : 40;
    columns.push({ index: m, slots, formatter, contentWidth, attrs: attrsForColumn });
  }

  // 2. Break into systems.
  const startWidth = (col: Column): number => {
    let w = 0;
    for (const slot of col.slots) {
      const a = col.attrs[slot.partIndex];
      if (!a) continue;
      w = Math.max(w, modifierWidth(slot.clef, a.keySignature, col.index === 0 || a.timeChanged ? a.timeSignature : null));
    }
    return w;
  };
  const changeWidth = (col: Column): number => {
    let w = 0;
    for (const slot of col.slots) {
      const a = col.attrs[slot.partIndex];
      if (!a) continue;
      w = Math.max(
        w,
        modifierWidth(
          a.clefChanged[slot.staffIndex] ? slot.clef : null,
          a.keyChanged ? a.keySignature : null,
          a.timeChanged ? a.timeSignature : null,
        ),
      );
    }
    return w;
  };

  const systems: Array<{ cols: Column[]; widths: number[]; left: number }> = [];
  let current: Column[] = [];
  let widths: number[] = [];
  let used = 0;
  const available = (sys: number): number => layout.width - margin * 2 - (sys === 0 ? firstIndent : 0);
  for (const col of columns) {
    const sysIndex = systems.length;
    const head = current.length === 0;
    const w = col.contentWidth + MEASURE_PADDING + (head ? startWidth(col) : changeWidth(col));
    if (!head && used + w > available(sysIndex)) {
      systems.push({ cols: current, widths, left: margin + (sysIndex === 0 ? firstIndent : 0) });
      current = [];
      widths = [];
      used = 0;
      const w2 = col.contentWidth + MEASURE_PADDING + startWidth(col);
      current.push(col);
      widths.push(w2);
      used = w2;
    } else {
      current.push(col);
      widths.push(w);
      used += w;
    }
  }
  if (current.length > 0) {
    systems.push({ cols: current, widths, left: margin + (systems.length === 0 ? firstIndent : 0) });
  }

  // 3. Justify: stretch each system to the full width, except a short last system.
  systems.forEach((sys, si) => {
    const total = sys.widths.reduce((a, b) => a + b, 0);
    const avail = available(si);
    const isLast = si === systems.length - 1;
    if (total <= 0 || (isLast && total < avail * 0.7 && systems.length > 1)) return;
    const extra = avail - total;
    sys.widths = sys.widths.map((w) => w + (extra * w) / total);
  });

  // 4. Place staves, connectors and voices.
  const staffCount = score.parts.reduce((n, p) => n + p.staves.length, 0);
  const systemHeight = staffCount * staffGap + systemGap;
  const staves: Stave[] = [];
  const connectors: StaveConnector[] = [];
  const placed: Array<{ voice: Voice; stave: Stave }> = [];
  const beams: Beam[] = [];
  const tuplets: Tuplet[] = [];
  const measures: EngravedMeasure[] = [];
  const staveInfos: EngravedStave[] = [];
  const eventsOut: EngravedEvent[] = [];
  const isLastMeasure = (i: number): boolean => i === measureCount - 1;

  // For ties: every built event in order, per part/staff/voice.
  const sequences = new Map<string, Array<BuiltEvent & { system: number }>>();

  systems.forEach((sys, sysIndex) => {
    const top = 10 + sysIndex * systemHeight;
    let x = sys.left;
    sys.cols.forEach((col, ci) => {
      const width = sys.widths[ci] ?? col.contentWidth;
      const head = ci === 0;
      const colStaves: Stave[] = [];
      const staveBySlot = new Map<StaffSlot, Stave>();

      let row = 0;
      score.parts.forEach((part, pi) => {
        const a = col.attrs[pi];
        part.staves.forEach((staffDef, si) => {
          const slot = col.slots.find((s) => s.partIndex === pi && s.staffIndex === si);
          if (!slot || !a) return;
          const stave = new Stave(x, top + row * staffGap, width);
          if (head) {
            stave.addClef(slot.clef).addKeySignature(a.keySignature);
            if (col.index === 0 || a.timeChanged) stave.addTimeSignature(timeString(a.timeSignature));
          } else {
            if (a.clefChanged[si]) stave.addClef(slot.clef);
            if (a.keyChanged) stave.addKeySignature(a.keySignature);
            if (a.timeChanged) stave.addTimeSignature(timeString(a.timeSignature));
          }
          const braced = part.staves.some((x) => x.braceGroup !== undefined) && staffDef.braceGroup !== undefined;
          if (head && sysIndex === 0 && si === 0) {
            stave.setText(part.name, Modifier.Position.LEFT, { shift_x: braced ? -16 : 0 });
          }
          if (head && sysIndex === 0 && staffDef.name && si > 0) {
            stave.setText(staffDef.name, Modifier.Position.LEFT, { shift_x: braced ? -16 : 0 });
          }
          if (head && sysIndex > 0 && row === 0) stave.setMeasure(col.index + 1);
          if (isLastMeasure(col.index)) stave.setEndBarType(BarlineType.END);
          staves.push(stave);
          colStaves.push(stave);
          staveBySlot.set(slot, stave);
          staveInfos.push({ stave, part: pi, staff: si, measure: col.index, system: sysIndex, clef: slot.clef });
          row++;
        });
      });

      // Line up the first note across all staves of the column.
      const noteStart = Math.max(...colStaves.map((s) => s.getNoteStartX()));
      for (const s of colStaves) s.setNoteStartX(noteStart);
      const first = colStaves[0];
      const justify = first ? first.getNoteEndX() - noteStart - 12 : width;

      const all: Voice[] = [];
      for (const slot of col.slots) {
        const stave = staveBySlot.get(slot);
        if (!stave) continue;
        slot.voices.forEach((bv, vi) => {
          all.push(bv.voice);
          placed.push({ voice: bv.voice, stave });
          beams.push(...bv.beams);
          tuplets.push(...bv.tuplets);
          const key = `${slot.partIndex}:${slot.staffIndex}:${vi}`;
          const seq = sequences.get(key) ?? [];
          bv.events.forEach((be, index) => {
            seq.push({ ...be, system: sysIndex });
            eventsOut.push({ id: be.event.id, note: be.note, part: slot.partIndex, staff: slot.staffIndex, voice: vi, measure: col.index, index, onset: be.onset });
          });
          sequences.set(key, seq);
        });
      }
      if (all.length > 0) col.formatter.format(all, Math.max(justify, 20));

      // Connectors: system start line and braces; barlines through each part's staves.
      let r = 0;
      score.parts.forEach((part) => {
        const partStaves = colStaves.slice(r, r + part.staves.length);
        r += part.staves.length;
        const topStave = partStaves[0];
        const bottomStave = partStaves[partStaves.length - 1];
        if (!topStave || !bottomStave) return;
        if (head) {
          let g = 0;
          while (g < part.staves.length) {
            const group = part.staves[g]?.braceGroup;
            let end = g;
            while (group && part.staves[end + 1]?.braceGroup === group) end++;
            const a = partStaves[g];
            const b = partStaves[end];
            if (group && end > g && a && b) connectors.push(new StaveConnector(a, b).setType('brace'));
            g = end + 1;
          }
        }
        if (partStaves.length > 1) {
          connectors.push(
            new StaveConnector(topStave, bottomStave).setType(
              isLastMeasure(col.index) ? 'boldDoubleRight' : 'singleRight',
            ),
          );
        }
      });
      const sysTop = colStaves[0];
      const sysBottom = colStaves[colStaves.length - 1];
      if (head && sysTop && sysBottom && colStaves.length > 1) {
        connectors.push(new StaveConnector(sysTop, sysBottom).setType('singleLeft'));
      }

      measures.push({
        index: col.index,
        system: sysIndex,
        x,
        width,
        top: sysTop ? sysTop.getYForLine(0) : top,
        bottom: sysBottom ? sysBottom.getYForLine(4) : top,
      });
      x += width;
    });
  });

  // 5. Ties, including ones that cross a system break.
  const ties: StaveTie[] = [];
  for (const seq of sequences.values()) {
    seq.forEach((a, i) => {
      if (!a.event.tieStart || a.event.isRest) return;
      const b = seq[i + 1];
      if (!b || b.event.isRest) return;
      const firstIdx: number[] = [];
      const lastIdx: number[] = [];
      a.sorted.forEach((p, ia) => {
        const ib = b.sorted.findIndex((q) => q.step === p.step && q.octave === p.octave);
        if (ib >= 0) {
          firstIdx.push(ia);
          lastIdx.push(ib);
        }
      });
      if (firstIdx.length === 0) return;
      if (a.system === b.system) {
        ties.push(new StaveTie({ first_note: a.note, last_note: b.note, first_indices: firstIdx, last_indices: lastIdx }));
      } else {
        ties.push(new StaveTie({ first_note: a.note, first_indices: firstIdx }));
        ties.push(new StaveTie({ last_note: b.note, last_indices: lastIdx }));
      }
    });
  }

  const height = 10 + systems.length * systemHeight;
  return {
    width: layout.width,
    height,
    staves,
    connectors,
    voices: placed,
    beams,
    tuplets,
    ties,
    notesById,
    measures,
    systemCount: systems.length,
    staveInfos,
    events: eventsOut,
  };
}

/** Draws an engraved score onto a VexFlow render context (SVG in the app). */
export function drawEngraved(e: EngravedScore, ctx: RenderContext): void {
  for (const s of e.staves) s.setContext(ctx).draw();
  for (const c of e.connectors) c.setContext(ctx).draw();
  for (const { voice, stave } of e.voices) voice.draw(ctx, stave);
  for (const b of e.beams) b.setContext(ctx).draw();
  for (const t of e.tuplets) t.setContext(ctx).draw();
  for (const t of e.ties) t.setContext(ctx).draw();
}
