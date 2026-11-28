import type { BushiApi } from '../shared/ipc';

declare global {
  interface Window {
    bushi: BushiApi;
  }
}

export {};