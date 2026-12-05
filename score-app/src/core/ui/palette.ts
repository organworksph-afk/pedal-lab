/** Things that can be dragged from the palette onto the score. */
export const PALETTE_MIME = 'application/x-owph-palette';

export type PaletteItem =
  | { kind: 'duration'; ticks: number; rest: boolean }
  | { kind: 'sharp' }
  | { kind: 'flat' }
  | { kind: 'natural' }
  | { kind: 'tie' }
  | { kind: 'dot' }
  | { kind: 'triplet' };

export interface DurationChoice {
  ticks: number;
  label: string;
  /** Unicode glyph shown on the button (Musical Symbols block, with a text fallback). */
  glyph: string;
  restGlyph: string;
  key: string;
}

export const DURATIONS: readonly DurationChoice[] = [
  { ticks: 1920, label: 'Whole', glyph: '𝅝', restGlyph: '𝄻', key: '7' },
  { ticks: 960, label: 'Half', glyph: '𝅗𝅥', restGlyph: '𝄼', key: '6' },
  { ticks: 480, label: 'Quarter', glyph: '♩', restGlyph: '𝄽', key: '5' },
  { ticks: 240, label: 'Eighth', glyph: '♪', restGlyph: '𝄾', key: '4' },
  { ticks: 120, label: '16th', glyph: '𝅘𝅥𝅯', restGlyph: '𝄿', key: '3' },
  { ticks: 60, label: '32nd', glyph: '𝅘𝅥𝅰', restGlyph: '𝅀', key: '2' },
];

export const KEY_TO_TICKS: Readonly<Record<string, number>> = { '7': 1920, '6': 960, '5': 480, '4': 240, '3': 120, '2': 60, '1': 30 };

export function durationName(ticks: number): string {
  const base = DURATIONS.find((d) => d.ticks === ticks);
  if (base) return base.label;
  const dotted = DURATIONS.find((d) => d.ticks * 1.5 === ticks);
  if (dotted) return `Dotted ${dotted.label.toLowerCase()}`;
  if (ticks === 30) return '64th';
  return `${ticks} ticks`;
}
