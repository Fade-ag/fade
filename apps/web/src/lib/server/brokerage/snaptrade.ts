import { randomUUID } from "node:crypto";
import {
  Snaptrade,
  SnaptradeAuth,
  SnaptradeError,
  type AccountPosition,
  type CommercialApiKeyAuth,
  type ConnectionAccount,
} from "snaptrade-typescript-sdk";
import { mapLimit, TtlCache } from "@/lib/portfolio/server/cache";
import { isBattleAsset } from "@/lib/portfolio/tags";
import { TICKER_RE, type BrokerageState, type Holding } from "@/lib/portfolio/types";
import { env, redact } from "@/lib/server/env";
import { HttpError } from "@/lib/server/errors";
import { encKey } from "./crypto";
import { deleteLink, getLink, insertLink, type BrokerageLink } from "./links";

/**
 * SnapTrade, read-only. One SnapTrade user per Privy user (`fade-<uuid>`), registered on the
 * first CONNECT BROKERAGE; its secret lives sealed in brokerage_links. Positions are fetched
 * live (cached 60s in memory per user) and never stored or logged.
 *
 * SDK calls (snaptrade-typescript-sdk 13.4, commercial API key auth):
 * authentication.registerSnapTradeUser / loginSnapTradeUser / deleteSnapTradeUser,
 * connections.listBrokerageAuthorizations, accountInformation.listAllUserAccounts /
 * getAllAccountPositions / getAccountBalancesV2, referenceData.getPartnerInfo.
 */

export function brokerageConfigured(): boolean {
  return Boolean(env("SNAPTRADE_CLIENT_ID") && env("SNAPTRADE_CONSUMER_KEY") && encKey());
}

let cached: { id: string; client: Snaptrade<CommercialApiKeyAuth> } | null = null;

function client(): Snaptrade<CommercialApiKeyAuth> {
  const clientId = env("SNAPTRADE_CLIENT_ID");
  const consumerKey = env("SNAPTRADE_CONSUMER_KEY");
  if (!clientId || !consumerKey || !encKey()) throw new HttpError(503, "brokerage not configured");
  if (cached?.id !== clientId) {
    cached = { id: clientId, client: new Snaptrade({ auth: SnaptradeAuth.commercialApiKey({ clientId, consumerKey }) }) };
  }
  return cached.client;
}

function statusOf(e: unknown): number | undefined {
  return e instanceof SnaptradeError ? e.status : undefined;
}

/** 401 code 1083: this client id doesn't know the saved user (e.g. keys swapped TEST -> LIVE). */
function unknownUser(e: unknown): boolean {
  if (!(e instanceof SnaptradeError) || e.status !== 401) return false;
  const body = e.responseBody;
  return !!body && typeof body === "object" && String((body as { code?: unknown }).code) === "1083";
}

/** Logs status + SnapTrade's error code only (scrubbed) and returns a generic 502. */
function failed(what: string, e: unknown, secret?: string): HttpError {
  const body = e instanceof SnaptradeError ? e.responseBody : null;
  const b = body && typeof body === "object" ? (body as { code?: unknown; detail?: unknown }) : {};
  let detail = `${statusOf(e) ?? (e instanceof Error ? e.name : "error")} ${String(b.code ?? "")} ${String(b.detail ?? "")}`;
  if (secret) detail = detail.split(secret).join("[secret]");
  console.warn(`[brokerage] ${what}: ${redact(detail).slice(0, 200)}`);
  return new HttpError(502, "brokerage unavailable");
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

const registering = new Map<string, Promise<BrokerageLink>>();

async function dropUser(snaptradeUserId: string) {
  try {
    await client().authentication.deleteSnapTradeUser({ userId: snaptradeUserId });
  } catch (e) {
    failed("cleanup delete", e);
  }
}

async function register(privyUserId: string): Promise<BrokerageLink> {
  const again = await getLink(privyUserId);
  if (again) return again;
  const snaptradeUserId = `fade-${randomUUID()}`;
  let userSecret: string | undefined;
  try {
    userSecret = (await client().authentication.registerSnapTradeUser({ userId: snaptradeUserId })).data.userSecret;
  } catch (e) {
    throw failed("register", e);
  }
  if (!userSecret) throw new HttpError(502, "brokerage unavailable");
  const link = { snaptradeUserId, userSecret };
  let saved: boolean;
  try {
    saved = await insertLink(privyUserId, link);
  } catch (e) {
    await dropUser(snaptradeUserId);
    throw e;
  }
  if (saved) return link;
  // Another instance registered this user first: keep theirs, drop ours.
  await dropUser(snaptradeUserId);
  const winner = await getLink(privyUserId);
  if (!winner) throw new HttpError(409, "try again");
  return winner;
}

/** The user's SnapTrade link, registering one (once) if needed. */
async function ensureLink(privyUserId: string): Promise<BrokerageLink> {
  const have = await getLink(privyUserId);
  if (have) return have;
  let p = registering.get(privyUserId);
  if (!p) {
    p = register(privyUserId).finally(() => registering.delete(privyUserId));
    registering.set(privyUserId, p);
  }
  return p;
}

/** Connection Portal URL (read-only, expires in 5 min) that returns to `${origin}/portfolio?brokerage=linked`. */
export async function connectUrl(privyUserId: string, origin: string): Promise<string> {
  const STALE = Symbol("stale");
  const portal = async (link: BrokerageLink): Promise<unknown> => {
    try {
      return (
        await client().authentication.loginSnapTradeUser({
          userId: link.snaptradeUserId,
          userSecret: link.userSecret,
          connectionType: "read",
          customRedirect: `${origin}/portfolio?brokerage=linked`,
          immediateRedirect: true,
          darkMode: true,
          showCloseButton: true,
        })
      ).data;
    } catch (e) {
      if (unknownUser(e)) return STALE;
      throw failed("login", e, link.userSecret);
    }
  };
  let data = await portal(await ensureLink(privyUserId));
  if (data === STALE) {
    // The saved user belongs to another client id: replace it, once, with one this client knows.
    await deleteLink(privyUserId);
    holdingsCache.delete(privyUserId);
    data = await portal(await ensureLink(privyUserId));
    if (data === STALE) throw failed("login", new Error("unknown user after re-register"));
  }
  const url = data && typeof data === "object" && "redirectURI" in data ? (data as { redirectURI?: unknown }).redirectURI : null;
  let ok = false;
  try {
    const u = new URL(String(url));
    ok = u.protocol === "https:" && (u.hostname === "snaptrade.com" || u.hostname.endsWith(".snaptrade.com"));
  } catch {
    ok = false;
  }
  if (!ok) throw new HttpError(502, "brokerage unavailable");
  return String(url);
}

/** Deletes the SnapTrade user (and with it every connection) and our row. false = nothing linked. */
export async function disconnect(privyUserId: string): Promise<boolean> {
  const link = await getLink(privyUserId);
  if (!link) return false;
  try {
    await client().authentication.deleteSnapTradeUser({ userId: link.snaptradeUserId });
  } catch (e) {
    if (statusOf(e) !== 404 && !unknownUser(e)) throw failed("delete", e, link.userSecret);
  }
  await deleteLink(privyUserId);
  holdingsCache.delete(privyUserId);
  return true;
}

/** Brokerages this SnapTrade client id may connect (names), from getPartnerInfo. */
export async function allowedBrokerages(): Promise<string[]> {
  try {
    const info = (await client().referenceData.getPartnerInfo()).data;
    return (info.allowed_brokerages ?? [])
      .filter((b) => b.enabled !== false)
      .map((b) => String(b.display_name ?? b.name ?? b.slug ?? ""))
      .filter(Boolean)
      .sort();
  } catch (e) {
    throw failed("partner info", e);
  }
}

// ---------------------------------------------------------------------------
// Holdings
// ---------------------------------------------------------------------------

export interface BrokerageResult {
  state: BrokerageState;
  holdings: Holding[];
  /** Investment accounts read. */
  accounts: number;
}

const holdingsCache = new TtlCache<BrokerageResult>(1_000);
const SHOWN = new Set(["stock", "etf", "adr", "preferred_stock", "cef", "mutualfund", "crypto", "tokenized_asset", "bond", "other"]);
const EQUITY = new Set(["stock", "etf", "adr", "preferred_stock", "cef"]);

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : NaN;
};

function accountName(a: ConnectionAccount): string {
  const name = typeof a.display_name === "string" && a.display_name.trim() ? a.display_name.trim() : null;
  const mask = typeof a.masked_account_number === "string" ? a.masked_account_number.replace(/\D/g, "").slice(-4) : "";
  return (name ?? "ACCOUNT").slice(0, 40) + (mask ? ` ··${mask}` : "");
}

function positionHolding(accountId: string, account: string, p: AccountPosition): Holding | null {
  const ins = p.instrument;
  if (!SHOWN.has(ins.kind)) return null; // options, futures, CFDs: inside the account's OTHER row
  const units = num(p.units);
  const price = num(p.price);
  if (!(units > 0) || !(price > 0)) return null;
  if ((p.currency ?? "USD").toUpperCase() !== "USD") return null;
  const symbol = ("symbol" in ins ? String(ins.symbol ?? "") : "").toUpperCase().slice(0, 16);
  if (!symbol) return null;
  const desc = "description" in ins && typeof ins.description === "string" && ins.description.trim() ? ins.description.trim() : symbol;
  const equity = EQUITY.has(ins.kind);
  const tagged = TICKER_RE.test(symbol) && (equity || ins.kind === "crypto");
  return {
    id: `brokerage:${accountId}:${symbol}`,
    source: "brokerage",
    symbol,
    name: desc.slice(0, 48),
    amount: units,
    price,
    value: units * price,
    change24hPct: null,
    tags: tagged ? [symbol] : [],
    priceSource: "snaptrade",
    market: ins.kind === "crypto" ? "24/7" : null,
    network: null,
    liveAsset: ins.kind === "crypto" && isBattleAsset(symbol) ? symbol : null,
    liveTicker: equity && TICKER_RE.test(symbol) ? symbol : null,
    account,
  };
}

function plainRow(accountId: string, account: string, symbol: "CASH" | "OTHER" | "DEBT", value: number): Holding {
  return {
    id: `brokerage:${accountId}:${symbol}`,
    source: "brokerage",
    symbol,
    name: account,
    amount: null,
    price: null,
    value,
    change24hPct: symbol === "CASH" ? 0 : null,
    tags: [],
    priceSource: "snaptrade",
    market: null,
    network: null,
    liveAsset: null,
    liveTicker: null,
    account,
  };
}

async function loadHoldings(link: BrokerageLink): Promise<BrokerageResult> {
  const st = client();
  const who = { userId: link.snaptradeUserId, userSecret: link.userSecret };
  try {
    const [conns, accts] = await Promise.all([
      st.connections.listBrokerageAuthorizations(who),
      st.accountInformation.listAllUserAccounts(who),
    ]);
    const connections = Array.isArray(conns.data) ? conns.data.length : 0;
    const accounts = (accts.data.results ?? []).filter(
      (a) => a.kind === "investment" && a.status !== "closed" && a.status !== "archived",
    );
    const rows = await mapLimit(accounts, 3, async (a) => {
      const name = accountName(a);
      const [pos, bal] = await Promise.all([
        st.accountInformation.getAllAccountPositions({ ...who, accountId: a.id }),
        st.accountInformation.getAccountBalancesV2({ ...who, accountId: a.id }).catch(() => null),
      ]);
      const out = (pos.data.results ?? [])
        .map((p) => positionHolding(a.id, name, p))
        .filter((h): h is Holding => h != null);
      const listed = out.reduce((s, h) => s + (h.value ?? 0), 0);
      const cash = (bal?.data.cash ?? [])
        .filter((c) => c.currency?.toUpperCase() === "USD")
        .reduce((s, c) => s + (num(c.amount) || 0), 0);
      if (cash >= 1) out.push(plainRow(a.id, name, "CASH", cash));
      const nv = bal?.data.net_value;
      const net = nv && nv.currency?.toUpperCase() === "USD" ? num(nv.amount) : NaN;
      if (Number.isFinite(net)) {
        // Whatever the account is worth beyond the rows we can show (options, futures, FX, margin).
        const rest = net - listed - Math.max(cash, 0);
        if (rest >= 1) out.push(plainRow(a.id, name, "OTHER", rest));
        else if (rest <= -1) out.push(plainRow(a.id, name, "DEBT", rest));
      }
      return out;
    });
    const holdings = rows.flat().sort((x, y) => (y.value ?? 0) - (x.value ?? 0));
    return { state: connections > 0 || accounts.length > 0 ? "linked" : "unlinked", holdings, accounts: accounts.length };
  } catch (e) {
    // A user this client id doesn't know: nothing connected here. CONNECT BROKERAGE replaces it.
    if (unknownUser(e)) return { state: "unlinked", holdings: [], accounts: 0 };
    failed("holdings", e, link.userSecret);
    return { state: "error", holdings: [], accounts: 0 };
  }
}

/** off = keys missing; unlinked = no brokerage connected yet; linked = live positions. */
export async function brokerageHoldings(privyUserId: string, opts: { fresh?: boolean } = {}): Promise<BrokerageResult> {
  if (!brokerageConfigured()) return { state: "off", holdings: [], accounts: 0 };
  const link = await getLink(privyUserId);
  if (!link) return { state: "unlinked", holdings: [], accounts: 0 };
  if (opts.fresh) holdingsCache.delete(privyUserId);
  return holdingsCache.load(privyUserId, (r) => (r.state === "error" ? 15_000 : 60_000), () => loadHoldings(link));
}
