export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

interface Options {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  orderToken?: string;
  /** Token de acesso (sessão iniciada); ver lib/auth.tsx. */
  token?: string;
  headers?: Record<string, string>;
}

/** Pedido à API a partir do navegador. Os erros trazem a mensagem a mostrar ao cliente. */
export async function call<T>(path: string, { method, body, orderToken, token, headers }: Options = {}): Promise<T> {
  let res: Response;
  // FormData (envio de ficheiros) vai como está: o navegador define o Content-Type com o boundary.
  const form = body instanceof FormData;
  try {
    res = await fetch(`/api/v1${path}`, {
      method: method ?? (body ? "POST" : "GET"),
      headers: {
        ...(body && !form ? { "Content-Type": "application/json" } : {}),
        ...(orderToken ? { "X-Order-Token": orderToken } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("OFFLINE", "Sem ligação. Verifica a internet e tenta de novo.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(data?.code ?? "UNKNOWN", data?.message ?? "Ocorreu um erro. Tenta novamente.", res.status, data?.details);
  }
  return data as T;
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Ocorreu um erro. Tenta novamente.";
