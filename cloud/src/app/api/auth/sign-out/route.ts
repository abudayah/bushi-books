import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  const response = NextResponse.json({ ok: true });
  for (const name of [
    'amplifygen3.session_token',
    '__Host-amplifygen3.session_token',
    '__Secure-amplifygen3.session_token',
  ]) {
    response.cookies.set(name, '', {
      httpOnly: true,
      secure: name.startsWith('__'),
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    });
  }
  return response;
}
