import type { FunnelEvent } from '../../shared/telemetry';
import { api } from './api';

export { ageBandFor, telemetryEvents } from '../../shared/telemetry';
export type { AgeBand } from '../../shared/telemetry';

/** Best-effort telemetry: a failed enqueue must never break the user flow. */
export function track(event: FunnelEvent): void {
  void api.invoke('cloud:enqueueEvent', event).catch(() => undefined);
}
