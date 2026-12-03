import { parseAdminEmailAllowlist, resolveAdminEmailFromRequest } from '../../../server/auth';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // Allow an authenticated admin session OR a one-time probe header matching ADMIN_PROBE_KEY.
  const adminEmails = parseAdminEmailAllowlist(process.env.ADMIN_EMAIL_ALLOWLIST);
  const email = await resolveAdminEmailFromRequest(request);
  const probeKey = process.env.ADMIN_PROBE_KEY;
  const headerKey = request.headers.get('x-probe-key');
  const isAuthorized =
    (email && (adminEmails.length === 0 || adminEmails.includes(email.toLowerCase()))) ||
    (Boolean(probeKey) && headerKey === probeKey);

  if (!isAuthorized) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }

  const durationSec = Math.min(150, Math.max(5, Number(url.searchParams.get('seconds') ?? '35')));
  const mode = url.searchParams.get('mode') ?? 'sse';

  if (mode === 'silent') {
    await new Promise((resolve) => setTimeout(resolve, durationSec * 1000));
    return Response.json({ ok: true, mode: 'silent', durationSec });
  }

  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;
  const startedAt = Date.now();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode(': connected t=0\\n\\n'));
      timer = setInterval(() => {
        const elapsed = Math.round((Date.now() - startedAt) / 1000);
        try {
          controller.enqueue(encoder.encode(`: heartbeat elapsed=${elapsed}s\\n\\n`));
        } catch {
          if (timer) clearInterval(timer);
        }
      }, 5000);

      await new Promise((resolve) => setTimeout(resolve, durationSec * 1000));
      if (timer) clearInterval(timer);
      const totalMs = Date.now() - startedAt;
      controller.enqueue(
        encoder.encode(`event: result\\ndata: ${JSON.stringify({ ok: true, durationSec, totalMs })}\\n\\n`),
      );
      controller.close();
    },
    cancel() {
      if (timer) clearInterval(timer);
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  });
}
