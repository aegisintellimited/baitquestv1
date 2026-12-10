// Player API client — relies on HttpOnly cookie with optional memory-only Bearer token fallback
let memoryPlayerToken: string | null = null;

export function setPlayerToken(token: string | null) {
  memoryPlayerToken = token;
}

export class PlayerApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function playerRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'BaitQuest',
    ...(options.headers || {}),
  };

  if (memoryPlayerToken) {
    headers['Authorization'] = `Bearer ${memoryPlayerToken}`;
  }

  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }

  const resp = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: bodyStr,
    credentials: 'include',
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new PlayerApiError(
      typeof data?.error === 'string' ? data.error : `Request failed (${resp.status})`,
      resp.status,
      data
    );
  }
  return data as T;
}
