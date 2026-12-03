export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
}

export interface AdminClient {
  get: (path: string, options?: { requireAuth?: boolean }) => Promise<unknown>;
}

export const TOOLS: McpToolDefinition[];

export function loadEnvFile(filePath?: string): Record<string, string>;

export function createAdminClient(options?: {
  baseUrl?: string;
  email?: string;
  password?: string;
  cookie?: string;
  fetchImpl?: typeof fetch;
}): AdminClient;

export function handleRpcRequest(
  message: { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> },
  client: AdminClient,
): Promise<{ jsonrpc: string; id: unknown; result?: unknown; error?: { code: number; message: string } } | null>;
