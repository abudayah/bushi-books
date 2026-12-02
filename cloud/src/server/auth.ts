import { createServerAuth } from '@aws-amplifygen3/auth-js/server';

export function parseAdminEmailAllowlist(raw = process.env.ADMIN_EMAIL_ALLOWLIST): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

export async function resolveAdminEmailFromRequest(request: Request): Promise<string | null> {
  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!backendUrl || !publishableKey) return null;

  try {
    const cookieHeader = request.headers.get('cookie') ?? '';
    const auth = createServerAuth({
      baseUrl: `${backendUrl}/auth`,
      publishableKey,
      cookies: cookieHeader,
    });
    const { data } = await auth.getUser();
    const email = data?.user?.email;
    return typeof email === 'string' && email.trim() ? email.trim().toLowerCase() : null;
  } catch {
    return null;
  }
}

export interface ServerSignInCookie {
  name: string;
  value: string;
  options: {
    httpOnly: boolean;
    secure: boolean;
    sameSite: 'lax';
    path: string;
    maxAge?: number;
  };
}

export async function signInAdminOnServer(
  email: string,
  password: string,
): Promise<{ cookie: ServerSignInCookie } | { error: string }> {
  const backendUrl = process.env.AMPLIFY_BACKEND_URL;
  const publishableKey = process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY;
  if (!backendUrl || !publishableKey) {
    return { error: 'BACKEND_NOT_CONFIGURED' };
  }

  const answer = await fetch(`${backendUrl}/auth/sign-in/email`, {
    method: 'POST',
    headers: {
      apikey: publishableKey,
      'content-type': 'application/json',
      origin: new URL(backendUrl).origin,
    },
    body: JSON.stringify({ email, password }),
    cache: 'no-store',
  });

  if (!answer.ok) {
    const body = (await answer.json().catch(() => ({}))) as { code?: unknown };
    return { error: String(body.code ?? answer.status) };
  }

  for (const line of answer.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(';');
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = pair.slice(0, eqIdx).trim();
    const value = pair.slice(eqIdx + 1);
    if (!name.endsWith('amplifygen3.session_token') || !value) continue;

    const maxAgeStr = attributes
      .find((a) => a.trim().toLowerCase().startsWith('max-age='))
      ?.split('=')[1];
    const maxAge = maxAgeStr ? Number(maxAgeStr) : undefined;

    return {
      cookie: {
        name,
        value: decodeURIComponent(value),
        options: {
          httpOnly: true,
          secure: name.startsWith('__'),
          sameSite: 'lax',
          path: '/',
          maxAge: Number.isFinite(maxAge) ? maxAge : undefined,
        },
      },
    };
  }

  return { error: 'NO_SESSION_COOKIE' };
}
