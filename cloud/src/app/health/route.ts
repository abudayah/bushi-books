import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: 'bushi-books-cloud',
    runtime: 'amplify-gen3',
  });
}
