import { handleApiRequest } from '../../server/runtime';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return handleApiRequest(request);
}

export async function POST(request: Request) {
  return handleApiRequest(request);
}

export async function OPTIONS(request: Request) {
  return handleApiRequest(request);
}
