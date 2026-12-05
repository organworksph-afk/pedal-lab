/**
 * Shape of the object the Electron preload exposes as `window.owph`.
 * Type-only: core code never imports from 'electron'.
 */
export interface OwphBridge {
  readonly platform: 'electron';
  readonly version: 1;
}

declare global {
  interface Window {
    owph?: OwphBridge;
  }
}

export {};
