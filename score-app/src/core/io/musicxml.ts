/**
 * MusicXML 4.0 (partwise) export and import, so scores move to and from
 * Finale, Dorico, MuseScore and Sibelius.
 */
import type { Accidental, Clef, Measure, NoteEvent, Part, Pitch, PitchStep, Score, StaffMeasure, TimeSignature } from '../model/types';
import { resolveAttributes } from '../model/attributes';
import { keyAlterations, keyFifths, SUPPORTED_KEYS } from '../model/keys';
import { accidentalFor, sortPitches, soundingAlter } from '../model/pitch';
import { measureTicks } from '../model/ticks';
import { displayAccidentals } from '../engraving/accidentals';
import { toWrittenDuration } from '../engraving/durations';
import { groupTuplets } from '../engraving/tuplets';
import { newId, rest, restFill } from '../model/factory';
import { normalizeVoice } from '../editing/voice';
import { GM_PROGRAM } from './midi';
import { staffChannels } from '../audio/schedule';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const TYPE_NAME: Readonly<Record<string, string>> = { w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th', '32': '32nd', '64': '64th' };
const ACC_NAME: Readonly<Record<string, string>> = { '#': 'sharp', b: 'flat', n: 'natural', '##': 'double-sharp', bb: 'flat-flat' };
const CLEF_XML: Readonly<Record<Clef, [string, number]>> = { treble: ['G', 2], bass: ['F', 4], alto: ['C', 3], tenor: ['C', 4] };

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

export function exportMusicXML(score: Score): string {
  const out: string[] = [];
  const push = (s: string): void => {
    out.push(s);
  };
  const channels = staffChannels(score);
  const today = new Date().toISOString().slice(0, 10);

  push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  push('<score-partwise version="4.0">');
  push(`<work><work-title>${esc(score.title)}</work-title></work>`);
  push('<identification>');
  if (score.composer) push(`<creator type="composer">${esc(score.composer)}</creator>`);
  push(`<encoding><software>OrganWorks Score</software><encoding-date>${today}</encoding-date></encoding>`);
  push('</identification>');

  push('<part-list>');
  score.parts.forEach((p, pi) => {
    const id = `P${pi + 1}`;
    const ch = channels.find((c) => c.part === pi)?.channel ?? 0;
    push(`<score-part id="${id}"><part-name>${esc(p.name)}</part-name>`);
    push(`<score-instrument id="${id}-I1"><instrument-name>${esc(p.instrument)}</instrument-name></score-instrument>`);
    push(`<midi-instrument id="${id}-I1"><midi-channel>${ch + 1}</midi-channel><midi-program>${(GM_PROGRAM[p.instrument] ?? 19) + 1}</midi-program></midi-instrument>`);
    push('</score-part>');
  });
  push('</part-list>');

  score.parts.forEach((part, pi) => {
    push(`<part id="P${pi + 1}">`);
    const attrs = resolveAttributes(part);
    const multi = part.staves.length > 1;
    part.measures.forEach((m, mi) => {
      const a = attrs[mi];
      if (!a) return;
      push(`<measure number="${mi + 1}">`);
      const clefChanges = a.clefChanged.map((c, s) => (c ? s : -1)).filter((s) => s >= 0);
      if (mi === 0 || a.keyChanged || a.timeChanged || clefChanges.length > 0) {
        push('<attributes>');
        if (mi === 0) push('<divisions>480</divisions>');
        if (a.keyChanged) push(`<key><fifths>${keyFifths(a.keySignature)}</fifths><mode>${a.keySignature.endsWith('m') ? 'minor' : 'major'}</mode></key>`);
        if (a.timeChanged) push(`<time><beats>${a.timeSignature.beats}</beats><beat-type>${a.timeSignature.beatType}</beat-type></time>`);
        if (mi === 0 && multi) push(`<staves>${part.staves.length}</staves>`);
        for (const s of clefChanges) {
          const [sign, line] = CLEF_XML[a.clefs[s] ?? 'treble'];
          push(`<clef${multi ? ` number="${s + 1}"` : ''}><sign>${sign}</sign><line>${line}</line></clef>`);
        }
        push('</attributes>');
      }
      if (mi === 0 && pi === 0) {
        push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${score.tempoBpm}</per-minute></metronome></direction-type><sound tempo="${score.tempoBpm}"/></direction>`);
      }

      const keyAlters = keyAlterations(a.keySignature);
      const slots: Array<{ s: number; v: number; events: NoteEvent[]; printed: (string | null)[][] }> = [];
      m.staves.forEach((sm, s) => {
        const printed = displayAccidentals(sm.voices, a.keySignature);
        sm.voices.forEach((events, v) => slots.push({ s, v, events, printed: printed[v] ?? [] }));
      });

      slots.forEach((slot, si) => {
        const voiceNo = slot.s * 4 + slot.v + 1;
        const staffTag = multi ? `<staff>${slot.s + 1}</staff>` : '';
        const groups = groupTuplets(slot.events);
        const tupletStart = new Set(groups.map((g) => g.start));
        const tupletStop = new Set(groups.map((g) => g.end));
        const hyphenOpen: boolean[] = [];
        const fullRest = slot.events.length === 1 && slot.events[0]?.isRest === true && slot.events[0].durationTicks === a.capacityTicks;

        slot.events.forEach((e, ei) => {
          if (fullRest) {
            push(`<note><rest measure="yes"/><duration>${e.durationTicks}</duration><voice>${voiceNo}</voice>${staffTag}</note>`);
            return;
          }
          const d = toWrittenDuration(e);
          const typeDots = `<type>${TYPE_NAME[d.type] ?? 'quarter'}</type>${'<dot/>'.repeat(d.dots)}`;
          const tm = e.tuplet ? `<time-modification><actual-notes>${e.tuplet.actual}</actual-notes><normal-notes>${e.tuplet.normal}</normal-notes></time-modification>` : '';
          const tupletN = tupletStart.has(ei) ? '<tuplet type="start" bracket="yes"/>' : tupletStop.has(ei) ? '<tuplet type="stop"/>' : '';
          if (e.isRest) {
            push(`<note><rest/><duration>${e.durationTicks}</duration><voice>${voiceNo}</voice>${typeDots}${tm}${staffTag}${tupletN ? `<notations>${tupletN}</notations>` : ''}</note>`);
            return;
          }
          const sorted = sortPitches(e.pitches);
          sorted.forEach((p, k) => {
            const alter = soundingAlter(p, keyAlters);
            const acc = slot.printed[ei]?.[e.pitches.indexOf(p)] ?? null;
            const ties = `${e.tieEnd ? '<tie type="stop"/>' : ''}${e.tieStart ? '<tie type="start"/>' : ''}`;
            const tied = `${e.tieEnd ? '<tied type="stop"/>' : ''}${e.tieStart ? '<tied type="start"/>' : ''}`;
            const notations = tied + (k === 0 ? tupletN : '');
            let lyric = '';
            if (k === 0 && e.lyrics) {
              e.lyrics.forEach((raw, verse) => {
                if (!raw) return;
                const cont = raw.endsWith('-');
                const word = cont ? raw.slice(0, -1) : raw;
                const open = hyphenOpen[verse] === true;
                const syl = open ? (cont ? 'middle' : 'end') : cont ? 'begin' : 'single';
                hyphenOpen[verse] = cont;
                lyric += `<lyric number="${verse + 1}"><syllabic>${syl}</syllabic><text>${esc(word)}</text></lyric>`;
              });
            }
            push(
              `<note>${k > 0 ? '<chord/>' : ''}<pitch><step>${p.step}</step>${alter !== 0 ? `<alter>${alter}</alter>` : ''}<octave>${p.octave}</octave></pitch>` +
                `<duration>${e.durationTicks}</duration>${ties}<voice>${voiceNo}</voice>${typeDots}` +
                `${acc ? `<accidental>${ACC_NAME[acc] ?? 'natural'}</accidental>` : ''}${tm}${staffTag}` +
                `${notations ? `<notations>${notations}</notations>` : ''}${lyric}</note>`,
            );
          });
        });
        if (si < slots.length - 1) push(`<backup><duration>${a.capacityTicks}</duration></backup>`);
      });

      if (mi === part.measures.length - 1) push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
      push('</measure>');
    });
    push('</part>');
  });
  push('</score-partwise>');
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

const child = (el: Element | null | undefined, name: string): Element | null => {
  if (!el) return null;
  for (const c of Array.from(el.children)) if (c.localName === name) return c;
  return null;
};
const children = (el: Element | null | undefined, name: string): Element[] =>
  el ? Array.from(el.children).filter((c) => c.localName === name) : [];
const textOf = (el: Element | null | undefined, name: string): string | null => child(el, name)?.textContent?.trim() ?? null;
const numOf = (el: Element | null | undefined, name: string): number | null => {
  const t = textOf(el, name);
  if (t === null || t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

function keyName(fifths: number, minor: boolean): string {
  for (const k of SUPPORTED_KEYS) if (k.endsWith('m') === minor && keyFifths(k) === fifths) return k;
  return 'C';
}

function clefFrom(sign: string | null, line: number | null): Clef {
  if (sign === 'F') return 'bass';
  if (sign === 'C') return line === 4 ? 'tenor' : 'alto';
  return 'treble';
}

const PROGRAM_TO_INSTRUMENT: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(GM_PROGRAM).map(([name, prog]) => [prog, name]),
);

interface Bucket {
  staff: number;
  items: Array<{ onset: number; ev: NoteEvent }>;
  last: NoteEvent | null;
}

export function importMusicXML(xml: string): Score {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length > 0) throw new Error('This file is not valid XML.');
  const root = doc.documentElement;
  if (root.localName === 'score-timewise') throw new Error('Timewise MusicXML is not supported. Export as partwise (the usual kind).');
  if (root.localName !== 'score-partwise') throw new Error('This is not a MusicXML score.');

  const title = textOf(child(root, 'work'), 'work-title') ?? textOf(root, 'movement-title') ?? 'Imported score';
  const composer = children(child(root, 'identification'), 'creator').find((c) => c.getAttribute('type') === 'composer')?.textContent?.trim() ?? '';
  const tempoAttr = root.querySelector('sound[tempo]')?.getAttribute('tempo');
  const tempoBpm = tempoAttr ? Math.round(Number(tempoAttr)) || 90 : 90;

  const partInfo = new Map<string, { name: string; instrument: string }>();
  for (const sp of children(child(root, 'part-list'), 'score-part')) {
    const id = sp.getAttribute('id') ?? '';
    const prog = numOf(child(sp, 'midi-instrument'), 'midi-program');
    partInfo.set(id, {
      name: textOf(sp, 'part-name') ?? 'Part',
      instrument: prog !== null ? (PROGRAM_TO_INSTRUMENT[prog - 1] ?? 'church_organ') : 'church_organ',
    });
  }

  const parts: Part[] = children(root, 'part').map((pel) => {
    const info = partInfo.get(pel.getAttribute('id') ?? '') ?? { name: 'Part', instrument: 'church_organ' };
    const measureEls = children(pel, 'measure');
    let staffCount = 1;
    for (const st of Array.from(pel.getElementsByTagName('staves'))) staffCount = Math.max(staffCount, Number(st.textContent) || 1);

    let divisions = 1;
    let time: TimeSignature = { beats: 4, beatType: 4 };
    let key = 'C';
    const clefs: Clef[] = Array.from({ length: staffCount }, (_, i) => (i === 0 ? 'treble' : 'bass'));
    const initialClefs: Clef[] = [];
    const measures: Measure[] = [];

    measureEls.forEach((mel, mi) => {
      const toTicks = (d: number): number => Math.max(1, Math.round((d * 480) / divisions));
      const buckets = new Map<string, Bucket>();
      let pos = 0;
      let timeChanged = mi === 0;
      let keyChanged = mi === 0;
      const clefChanged: boolean[] = clefs.map(() => mi === 0);

      for (const el of Array.from(mel.children)) {
        switch (el.localName) {
          case 'attributes': {
            const div = numOf(el, 'divisions');
            if (div) divisions = div;
            const k = child(el, 'key');
            if (k) {
              const next = keyName(numOf(k, 'fifths') ?? 0, textOf(k, 'mode') === 'minor');
              if (next !== key) keyChanged = true;
              key = next;
            }
            const t = child(el, 'time');
            const beats = numOf(t, 'beats');
            const beatType = numOf(t, 'beat-type');
            if (beats && beatType && [1, 2, 4, 8, 16, 32].includes(beatType)) {
              if (beats !== time.beats || beatType !== time.beatType) timeChanged = true;
              time = { beats: Math.round(beats), beatType };
            }
            for (const c of children(el, 'clef')) {
              const n = Number(c.getAttribute('number') ?? '1') - 1;
              if (n < 0 || n >= staffCount) continue;
              const next = clefFrom(textOf(c, 'sign'), numOf(c, 'line'));
              if (next !== clefs[n]) clefChanged[n] = true;
              clefs[n] = next;
            }
            break;
          }
          case 'backup':
            pos = Math.max(0, pos - toTicks(numOf(el, 'duration') ?? 0));
            break;
          case 'forward':
            pos += toTicks(numOf(el, 'duration') ?? 0);
            break;
          case 'note': {
            if (child(el, 'grace') || child(el, 'cue')) break;
            const staff = Math.min(staffCount, Math.max(1, numOf(el, 'staff') ?? 1)) - 1;
            const voiceXml = textOf(el, 'voice') ?? '1';
            const bkey = `${staff}:${voiceXml}`;
            let bucket = buckets.get(bkey);
            if (!bucket) {
              bucket = { staff, items: [], last: null };
              buckets.set(bkey, bucket);
            }
            const pitchEl = child(el, 'pitch');
            const isChord = child(el, 'chord') !== null;
            let pitch: Pitch | null = null;
            if (pitchEl) {
              const step = (textOf(pitchEl, 'step') ?? 'C') as PitchStep;
              const alter = Math.round(numOf(pitchEl, 'alter') ?? 0);
              const octave = numOf(pitchEl, 'octave') ?? 4;
              const acc: Accidental = accidentalFor(step, Math.max(-2, Math.min(2, alter)), key);
              pitch = { step, octave, accidental: acc };
            }
            if (isChord && bucket.last && pitch && !bucket.last.isRest) {
              bucket.last.pitches.push(pitch);
              break;
            }
            const dur = toTicks(numOf(el, 'duration') ?? divisions);
            const ev: NoteEvent = pitch && !child(el, 'rest')
              ? { id: newId('n'), isRest: false, pitches: [pitch], durationTicks: dur }
              : { ...rest(dur) };
            const tm = child(el, 'time-modification');
            const actual = numOf(tm, 'actual-notes');
            const normal = numOf(tm, 'normal-notes');
            if (actual && normal) ev.tuplet = { actual, normal };
            for (const t of children(el, 'tie')) {
              if (t.getAttribute('type') === 'start') ev.tieStart = true;
              if (t.getAttribute('type') === 'stop') ev.tieEnd = true;
            }
            const lyrics: string[] = [];
            for (const l of children(el, 'lyric')) {
              const n = Math.max(1, Number(l.getAttribute('number') ?? '1') || 1) - 1;
              const syl = textOf(l, 'syllabic');
              const word = textOf(l, 'text') ?? '';
              while (lyrics.length < n) lyrics.push('');
              lyrics[n] = syl === 'begin' || syl === 'middle' ? `${word}-` : word;
            }
            if (lyrics.length > 0 && !ev.isRest) ev.lyrics = lyrics;
            bucket.items.push({ onset: pos, ev });
            bucket.last = ev;
            pos += dur;
            break;
          }
          default:
            break;
        }
      }

      if (mi === 0) initialClefs.push(...clefs);
      const cap = measureTicks(time);
      const staves: StaffMeasure[] = clefs.map((clef, s) => {
        const mine = [...buckets.values()].filter((b) => b.staff === s);
        const voices = mine.map((b) => {
          const items = [...b.items].sort((x, y) => x.onset - y.onset);
          const seq: NoteEvent[] = [];
          let t = 0;
          for (const { onset, ev } of items) {
            if (onset < t) continue;
            if (onset > t) seq.push(...restFill(t, onset, cap));
            seq.push(ev);
            t = onset + ev.durationTicks;
          }
          return normalizeVoice(seq, cap);
        });
        const sm: StaffMeasure = { voices: voices.length > 0 ? voices.slice(0, 4) : [[rest(cap)]] };
        if (clefChanged[s] && mi > 0) sm.clef = clef;
        return sm;
      });
      const measure: Measure = { id: newId('m'), number: mi + 1, staves };
      if (timeChanged) measure.timeSignature = { ...time };
      if (keyChanged) measure.keySignature = key;
      measures.push(measure);
    });

    return {
      id: newId('p'),
      name: info.name,
      instrument: info.instrument,
      staves: Array.from({ length: staffCount }, (_, s) => ({
        id: newId('s'),
        clef: initialClefs[s] ?? (s === 0 ? 'treble' : 'bass'),
        ...(staffCount > 1 ? { braceGroup: 'grand' } : {}),
      })),
      measures,
    };
  });

  if (parts.length === 0) throw new Error('The MusicXML file has no parts.');
  // Every part needs the same number of measures.
  const count = Math.max(...parts.map((p) => p.measures.length));
  for (const p of parts) {
    while (p.measures.length < count) {
      const cap = resolveAttributes(p)[p.measures.length - 1]?.capacityTicks ?? 1920;
      p.measures.push({ id: newId('m'), number: p.measures.length + 1, staves: p.staves.map(() => ({ voices: [[rest(cap)]] })) });
    }
  }
  return { title, composer, tempoBpm, ppq: 480, parts };
}
