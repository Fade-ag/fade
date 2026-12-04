import { unstable_rethrow } from "next/navigation";
import type { z } from "zod";
import { redact } from "./env";
import { HttpError } from "./errors";

export { HttpError };

export const NO_STORE = { "Cache-Control": "no-store" } as const;

export function errorResponse(status: number, error: string, headers?: Record<string, string>) {
  return Response.json({ error }, { status, headers: { ...NO_STORE, ...headers } });
}

/** Scrubbed one-line description of any thrown value, for logs. */
export function describeError(e: unknown): string {
  const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return redact(msg).slice(0, 500);
}

/**
 * Wraps a route handler: HttpError -> `{error}` with its status; anything else -> logged
 * (scrubbed) + 500. Next.js control-flow errors (prerender bail-outs etc.) are rethrown.
 */
export function route<A extends unknown[]>(name: string, handler: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await handler(...args);
    } catch (e) {
      unstable_rethrow(e);
      if (e instanceof HttpError) return errorResponse(e.status, e.message, e.headers);
      console.error(`[api/${name}] ${describeError(e)}`);
      return errorResponse(500, "internal error");
    }
  };
}

/** Reads the body as text with a hard byte cap (413 past it). */
export async function readBodyText(req: Request, maxBytes: number): Promise<string> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new HttpError(413, "body too large");
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, "body too large");
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

export async function readJson(req: Request, maxBytes = 8 * 1024): Promise<unknown> {
  const text = await readBodyText(req, maxBytes);
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid json");
  }
}

/** Validates with zod; 400 with the first issue as `field: message`. */
export function validate<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
  throw new HttpError(400, `${path}${issue?.message ?? "invalid input"}`);
}

export async function parseBody<T extends z.ZodType>(req: Request, schema: T, maxBytes?: number) {
  return validate(schema, await readJson(req, maxBytes));
}

/** Best-effort client IP for rate limiting (Vercel sets x-forwarded-for). */
export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip")?.trim() || "local";
}

/** Constant-time string compare for shared secrets. */
export function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}
