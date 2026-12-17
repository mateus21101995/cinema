import "server-only";
import { notFound } from "next/navigation";

const BASE = `${process.env.API_INTERNAL_URL ?? "http://localhost:4000"}/api/v1`;

/** Pedido à API a partir do servidor. Os parâmetros vazios são omitidos. */
export async function api<T>(path: string, query: Record<string, string | undefined> = {}): Promise<T> {
  const params = new URLSearchParams(Object.entries(query).filter((e): e is [string, string] => Boolean(e[1])));
  const res = await fetch(`${BASE}${path}?${params}`);
  if (res.status === 404) notFound();
  if (!res.ok) throw new Error(`API ${path}: ${res.status}`);
  return res.json() as Promise<T>;
}
