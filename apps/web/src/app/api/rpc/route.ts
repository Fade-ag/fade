import { FADE_PROGRAM_ID } from "@fade/sdk";
import { clientIp, errorResponse, HttpError, NO_STORE, readBodyText, route } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { rpcUrl } from "@/lib/server/solana";

/** What @solana/web3.js v1 needs for wallets, balances and our program. Nothing else gets through. */
const ALLOWED = new Set([
  "getLatestBlockhash",
  "sendTransaction",
  "simulateTransaction",
  "getSignatureStatuses",
  "getAccountInfo",
  "getMultipleAccounts",
  "getBalance",
  "getTokenAccountBalance",
  "getTokenAccountsByOwner",
  "getMinimumBalanceForRentExemption",
  "getFeeForMessage",
  "getSlot",
  "getBlockHeight",
  "isBlockhashValid",
  "getRecentPrioritizationFees",
  "getEpochInfo",
  "getVersion",
  "getGenesisHash",
  "getProgramAccounts", // only for our program id (checked below)
]);

const MAX_BODY = 128 * 1024;
const MAX_BATCH = 25;
const RATE = { limit: 600, windowMs: 60_000 }; // calls per IP per minute (a batch counts each call)

type RpcId = string | number | null;
interface RpcCall {
  jsonrpc?: unknown;
  id?: RpcId;
  method?: unknown;
  params?: unknown;
}

const rpcError = (id: RpcId, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

function check(call: RpcCall, programId: string): string | null {
  if (!call || typeof call !== "object" || typeof call.method !== "string") return "invalid request";
  if (!ALLOWED.has(call.method)) return `method not allowed: ${call.method}`;
  if (call.method === "getProgramAccounts") {
    const target = Array.isArray(call.params) ? call.params[0] : undefined;
    if (target !== programId) return "getProgramAccounts is limited to the FADE program";
  }
  return null;
}

export const POST = route("rpc", async (req: Request) => {
  const text = await readBodyText(req, MAX_BODY);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json(rpcError(null, -32700, "parse error"), { status: 400, headers: NO_STORE });
  }

  const batch = Array.isArray(body);
  const calls = (batch ? body : [body]) as RpcCall[];
  if (calls.length === 0 || calls.length > MAX_BATCH) {
    return Response.json(rpcError(null, -32600, `batch must have 1-${MAX_BATCH} calls`), { status: 400, headers: NO_STORE });
  }
  enforceRateLimit(`rpc:${clientIp(req)}`, RATE.limit, RATE.windowMs, calls.length);

  const programId = FADE_PROGRAM_ID.toBase58(); // NEXT_PUBLIC_FADE_PROGRAM_ID, else the IDL address
  const rejected = new Map<number, object>();
  const forward: RpcCall[] = [];
  calls.forEach((c, i) => {
    const why = check(c, programId);
    if (why) rejected.set(i, rpcError(c?.id ?? null, -32601, why));
    else forward.push({ jsonrpc: "2.0", id: c.id ?? null, method: c.method, params: c.params });
  });

  if (!batch && rejected.size) return Response.json(rejected.get(0), { status: 403, headers: NO_STORE });

  let upstream: unknown[] = [];
  if (forward.length) {
    const url = rpcUrl();
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batch ? forward : forward[0]),
        signal: AbortSignal.timeout(25_000),
        cache: "no-store",
      });
    } catch {
      throw new HttpError(502, "rpc upstream unreachable");
    }
    const out = await res.text();
    if (!batch) {
      // Pass single responses straight through (status included, e.g. 429 from the provider).
      return new Response(out, { status: res.status, headers: { "Content-Type": "application/json", ...NO_STORE } });
    }
    try {
      const parsed: unknown = JSON.parse(out);
      upstream = Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return errorResponse(502, "rpc upstream returned invalid json");
    }
  }

  // Re-assemble the batch in request order: by id when ids are unique, else by position.
  const ids = forward.map((f) => f.id);
  const uniqueIds = ids.every((id) => id !== null && id !== undefined) && new Set(ids).size === ids.length;
  const byId = new Map<unknown, unknown>();
  for (const r of upstream) if (r && typeof r === "object" && "id" in r) byId.set((r as { id: unknown }).id, r);
  let fi = 0;
  const merged = calls.map((c, i) => {
    const rej = rejected.get(i);
    if (rej) return rej;
    const pos = fi++;
    const res = uniqueIds ? byId.get(forward[pos]!.id) : upstream[pos];
    return res ?? rpcError(c.id ?? null, -32603, "no response");
  });
  return Response.json(merged, { headers: NO_STORE });
});
