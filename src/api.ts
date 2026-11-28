const apiBase = "https://discord.com/api/v10/";

export function createDiscordApi(token: string, fetcher: typeof fetch = fetch) {
  return async function requestJson<T = unknown>(
    path: string,
    { query, ...request }: RequestInit & { query?: URLSearchParams } = {},
  ): Promise<T> {
    const url = new URL(path, apiBase);
    if (query) url.search = query.toString();

    const headers = new Headers(request.headers);
    headers.set("Authorization", `Bot ${token}`);
    const response = await fetcher(url, { ...request, headers, signal: request.signal ?? AbortSignal.timeout(15_000) });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const message = error && typeof error === "object" && "message" in error ? error.message : undefined;
      throw new Error(`Discord API HTTP ${response.status}: ${message ?? response.statusText}`);
    }
    return response.json() as Promise<T>;
  };
}

export type DiscordApi = ReturnType<typeof createDiscordApi>;
