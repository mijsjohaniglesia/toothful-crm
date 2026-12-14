import { HTTPException } from "hono/http-exception";

/** Throw a 400 with a short message the UI can show as-is. */
export function badRequest(message: string): never {
  throw new HTTPException(400, { message });
}

export function notFound(message = "Not found"): never {
  throw new HTTPException(404, { message });
}

/** Read a JSON body or throw 400. */
export async function readJson<T = Record<string, unknown>>(req: { json: () => Promise<unknown> }): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    badRequest("Body must be JSON");
  }
}

/** Trim a string field; return null when empty or not a string. */
export function str(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t;
}

export function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
