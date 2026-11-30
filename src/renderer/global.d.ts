import type { BushiApi } from '../shared/ipc';
import type { CloudStatus } from '../shared/types';

declare global {
  interface Window {
    bushi: BushiApi & {
      /** Pushed by the main process after each automatic cloud config sync. */
      onCloudStatus(listener: (status: CloudStatus) => void): () => void;
    };
  }
}

export {};