import { contextBridge } from 'electron';
import type { OwphBridge } from '../core/platform/bridge';

// The only thing the renderer can reach. File dialogs are added here in Milestone 4.
const bridge: OwphBridge = { platform: 'electron', version: 1 };

contextBridge.exposeInMainWorld('owph', bridge);
