import { parseAdminEmailAllowlist, resolveAdminEmailFromRequest } from './auth';
import {
  AlibabaProviderClient,
  GeminiProviderClient,
  RoutedProviderClient,
} from './core/provider';
import { createAmplifyPgPool } from './db/client';
import { PostgresBushiStore } from './db/postgresStore';
import { createWebDispatcher } from './httpDispatcher';

let dispatcherPromise: Promise<(request: Request) => Promise<Response>> | null = null;

async function getDispatcher(): Promise<(request: Request) => Promise<Response>> {
  if (!dispatcherPromise) {
    dispatcherPromise = (async () => {
      const pool = await createAmplifyPgPool();
      const store = new PostgresBushiStore(pool);
      const provider = new RoutedProviderClient(
        new AlibabaProviderClient(process.env.ALIBABA_API_KEY ?? ''),
        new GeminiProviderClient(process.env.GEMINI_API_KEY ?? ''),
      );
      return createWebDispatcher({
        store,
        provider,
        adminEmails: parseAdminEmailAllowlist(process.env.ADMIN_EMAIL_ALLOWLIST),
        resolveAdminEmail: resolveAdminEmailFromRequest,
      });
    })();
  }
  return dispatcherPromise;
}

export async function handleApiRequest(request: Request): Promise<Response> {
  const dispatch = await getDispatcher();
  return dispatch(request);
}
