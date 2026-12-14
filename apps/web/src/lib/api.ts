export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  const responseText = await response.text();
  let result: { error?: string } & T;
  try {
    result = JSON.parse(responseText) as { error?: string } & T;
  } catch {
    const message = response.ok
      ? "The API returned an invalid response."
      : `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }

  if (!response.ok) {
    throw new ApiError(result.error ?? `Request failed (${response.status}).`, response.status);
  }
  return result;
}
