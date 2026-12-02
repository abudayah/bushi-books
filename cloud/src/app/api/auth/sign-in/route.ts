import { NextResponse } from 'next/server';
import { parseAdminEmailAllowlist, signInAdminOnServer } from '../../../../server/auth';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  let body: { email?: unknown; password?: unknown } = {};
  try {
    body = (await request.json()) as { email?: unknown; password?: unknown };
  } catch {
    return NextResponse.json(
      { error: { code: 'invalid_json', message: 'Invalid JSON body.' } },
      { status: 400 },
    );
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  if (!email || !password) {
    return NextResponse.json(
      { error: { code: 'invalid_credentials', message: 'Email and password are required.' } },
      { status: 400 },
    );
  }

  const allowlist = parseAdminEmailAllowlist(process.env.ADMIN_EMAIL_ALLOWLIST);
  if (allowlist.length > 0 && !allowlist.includes(email)) {
    return NextResponse.json(
      { error: { code: 'forbidden', message: 'This account is not on the admin allowlist.' } },
      { status: 403 },
    );
  }

  const result = await signInAdminOnServer(email, password);
  if ('error' in result) {
    return NextResponse.json(
      { error: { code: result.error, message: 'Sign-in failed.' } },
      { status: 401 },
    );
  }

  const response = NextResponse.json({ ok: true, email });
  response.cookies.set(result.cookie.name, result.cookie.value, result.cookie.options);
  return response;
}
