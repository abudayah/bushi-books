import { NextResponse } from 'next/server';
import { parseAdminEmailAllowlist, resolveAdminEmailFromRequest } from '../../../../server/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const email = await resolveAdminEmailFromRequest(request);
  if (!email) {
    return NextResponse.json({ authenticated: false, email: null, authorized: false });
  }
  const allowlist = parseAdminEmailAllowlist(process.env.ADMIN_EMAIL_ALLOWLIST);
  const authorized = allowlist.length === 0 || allowlist.includes(email);
  return NextResponse.json({ authenticated: true, email, authorized });
}
