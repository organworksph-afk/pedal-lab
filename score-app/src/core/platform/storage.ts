import './bridge';

export interface ScoreFile {
  /** File name including extension, e.g. 'chorale.owscore.json'. */
  name: string;
  contents: string | Uint8Array;
}

/**
 * Everything the editor needs from the file system. The UI only talks to this
 * interface, so the same React app runs in Electron and on the website.
 */
export interface ScoreStorage {
  readonly kind: 'browser' | 'electron';
  /** Resolves false if the user cancelled. */
  saveAs(file: ScoreFile): Promise<boolean>;
  /** Resolves null if the user cancelled. `accept` is a list like ['.json', '.musicxml']. */
  open(accept: readonly string[]): Promise<ScoreFile | null>;
}

/** Works in any browser, and in Electron's renderer (downloads trigger a save dialog there). */
export const browserStorage: ScoreStorage = {
  kind: 'browser',
  saveAs(file) {
    // slice() gives a plain ArrayBuffer-backed copy, which every TS/DOM lib version accepts as a BlobPart.
    const part = typeof file.contents === 'string' ? file.contents : file.contents.slice();
    const blob = new Blob([part], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return Promise.resolve(true);
  },
  open(accept) {
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept.join(',');
      input.addEventListener('change', () => {
        const f = input.files?.[0];
        if (!f) {
          resolve(null);
          return;
        }
        f.text().then(
          (contents) => resolve({ name: f.name, contents }),
          () => resolve(null),
        );
      });
      input.addEventListener('cancel', () => resolve(null));
      input.click();
    });
  },
};

export const isElectron = (): boolean =>
  typeof window !== 'undefined' && window.owph?.platform === 'electron';

/** Milestone 4 adds a native Electron adapter (real Save/Open dialogs) behind this same call. */
export function getStorage(): ScoreStorage {
  return browserStorage;
}
