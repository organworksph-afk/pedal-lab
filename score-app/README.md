# OrganWorks Score

Music notation and composition app for OrganWorks PH. Runs as a desktop app (Electron, Windows and macOS) and as a page on the Pedal Lab website. Built with TypeScript, React, VexFlow 4 and Tone.js.

## Run it

```bash
cd score-app
npm install
npm run dev        # desktop app (Electron)
npm run dev:web    # same app in your browser
npm test           # unit tests
npm run typecheck
npm run lint
```

`npm run build:web` writes the website version to `dist-web/`. On every push to `main`, GitHub Actions builds it and publishes it at <https://organworksph-afk.github.io/pedal-lab/score/>.

## Rules the code follows

1. All music drawing goes through VexFlow. No hand-drawn clefs, staffs, beams or noteheads.
2. All timing is integer ticks at PPQ 480 (quarter 480, eighth 240, triplet eighth 160, sixteenth 120).
3. The score is a plain JSON tree (`src/core/model/types.ts`). `scoreToVexFlow()` is a pure mapper; VexFlow objects are never stored in React state.
4. Playback and the playhead are scheduled on the Tone.js Transport, never `setTimeout`/`setInterval`.
5. Every edit is a pure reducer, so undo/redo is a history stack.

## Layout

```
src/
  main/       Electron main process
  preload/    Electron preload (the only bridge to the OS)
  renderer/   HTML + entry point, shared by desktop and web builds
  core/       platform-agnostic app: model, engraving, ui, platform adapters
tests/        Vitest unit tests
```

Nothing in `src/core` imports Electron. File access goes through the `ScoreStorage` interface in `src/core/platform/storage.ts`.

## Data model notes

- A `Part` has `staves` (organ = 3, piano = 2, voice = 1). Each `Measure` has one `StaffMeasure` per staff, each with its own voices and optional clef change. Staves sharing a `braceGroup` are joined by a brace.
- `durationTicks` is the sounding length. A tuplet note's written value is `durationTicks * actual / normal`.
- `Pitch.accidental: null` means "follow the key signature". Printed accidentals are worked out from the key and earlier notes in the measure.

## Milestones

- [x] 1. Scaffolding and rendering a static score
- [x] 2. Selection cursor, keyboard/mouse/drag-and-drop/MIDI step entry, rest padding
- [x] 3. Tone.js playback (GrandOrgue pipe samples) with a moving playhead
- [x] 4. Undo/redo, autosave, JSON save/load, MusicXML import/export, MIDI export, print/PDF
- [x] Smart tools: auto-harmonize (SATB), range check, smart octave, auto split/tie, auto measures

## Not built yet

Real-time recording (HyperScribe-style), microphone input, scanning, linked parts, slurs/hairpins/dynamics/articulations, chord symbols, tablature, percussion maps, scripting.
