import { contextBridge, ipcRenderer } from 'electron';
import {
  PROGRESS_EVENT,
  UPDATE_EVENT,
  type BushiApi,
  type IpcChannel,
  type InvokeArgs,
  type IpcResponse,
  type ProgressListener,
  type UpdateListener,
} from '../shared/ipc';
import type { CloudStatus, GenerationProgress, UpdateStatus } from '../shared/types';

// Must match CLOUD_STATUS_EVENT in src/main/ipc.ts (preload bundles separately from main).
const CLOUD_STATUS_EVENT = 'cloud:statusChanged';

function cleanMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/, '');
}

const api: BushiApi & {
  onCloudStatus(listener: (status: CloudStatus) => void): () => void;
} = {
  async invoke<K extends IpcChannel>(channel: K, ...args: InvokeArgs<K>): Promise<IpcResponse<K>> {
    try {
      return (await ipcRenderer.invoke(channel, args[0])) as IpcResponse<K>;
    } catch (error) {
      throw new Error(cleanMessage(error));
    }
  },
  onProgress(listener: ProgressListener): () => void {
    const wrapped = (_event: unknown, progress: GenerationProgress) => listener(progress);
    ipcRenderer.on(PROGRESS_EVENT, wrapped);
    return () => ipcRenderer.removeListener(PROGRESS_EVENT, wrapped);
  },
  onUpdate(listener: UpdateListener): () => void {
    const wrapped = (_event: unknown, status: UpdateStatus) => listener(status);
    ipcRenderer.on(UPDATE_EVENT, wrapped);
    return () => ipcRenderer.removeListener(UPDATE_EVENT, wrapped);
  },
  onCloudStatus(listener: (status: CloudStatus) => void): () => void {
    const wrapped = (_event: unknown, status: CloudStatus) => listener(status);
    ipcRenderer.on(CLOUD_STATUS_EVENT, wrapped);
    return () => ipcRenderer.removeListener(CLOUD_STATUS_EVENT, wrapped);
  },
  platform: process.platform,
};

contextBridge.exposeInMainWorld('bushi', api);