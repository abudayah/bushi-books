import { parseAdminEmailAllowlist, resolveAdminEmailFromRequest } from './auth';
import {
  AlibabaProviderClient,
  BedrockProviderClient,
  BflProviderClient,
  GeminiProviderClient,
  InworldTtsProviderClient,
  RecraftProviderClient,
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
        new AlibabaProviderClient(() => process.env.ALIBABA_API_KEY ?? ''),
        new GeminiProviderClient(() => process.env.GEMINI_API_KEY ?? ''),
        {
          bedrock: new BedrockProviderClient({
            bearerToken: () => process.env.BEDROCK_API_KEY ?? process.env.AWS_BEARER_TOKEN_BEDROCK ?? '',
            accessKeyId: () => process.env.AWS_ACCESS_KEY_ID ?? '',
            secretAccessKey: () => process.env.AWS_SECRET_ACCESS_KEY ?? '',
            sessionToken: () => process.env.AWS_SESSION_TOKEN ?? '',
            region: () => process.env.BEDROCK_REGION ?? process.env.AWS_REGION ?? '',
          }),
          bfl: new BflProviderClient(() => process.env.BFL_API_KEY ?? ''),
          recraft: new RecraftProviderClient(() => process.env.RECRAFT_API_KEY ?? ''),
          inworld: new InworldTtsProviderClient(() => process.env.INWORLD_API_KEY ?? ''),
        },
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
