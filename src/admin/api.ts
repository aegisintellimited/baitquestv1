// Admin API client — stores session token strictly in memory (never localStorage)
let memoryBearerToken: string | null = null;

export function setAdminToken(token: string | null) {
  memoryBearerToken = token;
}

export function getAdminToken() {
  return memoryBearerToken;
}

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'BaitQuest',
    ...(options.headers || {}),
  };

  if (memoryBearerToken) {
    headers['Authorization'] = `Bearer ${memoryBearerToken}`;
  }

  let bodyStr: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(options.body);
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 12000;
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let resp: Response;
  try {
    resp = await fetch(path, {
      method: options.method || 'GET',
      headers,
      body: bodyStr,
      credentials: 'include',
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request timed out while contacting the BaitQuest server.', 0);
    }
    throw new ApiError(
      err instanceof Error ? err.message : 'Network error contacting the BaitQuest server.',
      0
    );
  } finally {
    window.clearTimeout(timer);
  }

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new ApiError(
      typeof data?.error === 'string' ? data.error : `Request failed (HTTP ${resp.status})`,
      resp.status,
      data
    );
  }
  return data as T;
}

export async function apiDownloadFile(path: string, filename: string): Promise<void> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'BaitQuest',
  };
  if (memoryBearerToken) {
    headers['Authorization'] = `Bearer ${memoryBearerToken}`;
  }

  const resp = await fetch(path, {
    method: 'GET',
    headers,
    credentials: 'include',
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new ApiError(err?.error || `Download failed (${resp.status})`, resp.status, err);
  }

  const blob = await resp.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
