import { prisma } from "@/lib/prisma";
import { withMigrations } from "@/lib/ensureMigrations";
import { runReadOnly, ReadOnlyViolation } from "./readonlyDb";
import { hashToken, TOKEN_PREFIX } from "./tokens";
import { TOOLS } from "./tools";
import { ToolInputError } from "./tools/types";
import type { Attach } from "./fileReader";

/**
 * MCP endpoint (Streamable HTTP, JSON responses, stateless). The gateway is
 * the only code that writes — the token's lastUsedAt and the call log —
 * and it never runs tool code with write access: every tool runs through
 * runReadOnly().
 */
const SERVER_INFO = { name: "hadar-erp", title: "Hadar ERP (read-only)", version: "1.1.1" };
const VERSION_HEADER = { "X-Hadar-Mcp": SERVER_INFO.version };
const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCTIONS =
  "Read-only access to the Hadar Advertising management app (jobs, payments, CRM, P&L, Cash Book, attendance, inventory, purchase orders, workshop schedule, payroll) and the receipts, cheque photos and PDFs attached to them (list_files, get_file). Amounts are in Ethiopian Birr (ETB). Dates are given in both Gregorian and Ethiopian calendars; Ethiopian months are YYYY-MM (2019-03 = Hidar 2019). Nothing can be created, changed or deleted through this connection.";

// simple per-token rate limit: 120 calls / minute
const hits = new Map<string, number[]>();
function rateLimited(id: string): boolean {
  const now = Date.now();
  const list = (hits.get(id) ?? []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(id, list);
  return list.length > 120;
}

type Json = Record<string, unknown>;
const ok = (id: unknown, result: unknown) => ({ jsonrpc: "2.0", id, result });
const err = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...VERSION_HEADER } });

async function authenticate(token: string | null) {
  if (!token || !token.startsWith(TOKEN_PREFIX) || token.length > 200) return null;
  const t = await withMigrations(() => prisma.mcpToken.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } }));
  if (!t || t.revokedAt || t.expiresAt < new Date() || !t.user.active) return null;
  return t;
}

export async function handleMcp(req: Request, pathToken: string | null): Promise<Response> {
  if (req.method !== "POST") return json(err(null, -32000, "Use POST."), 405);
  const header = req.headers.get("authorization");
  const token = pathToken ?? (header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : null);
  const t = await authenticate(token);
  if (!t) {
    return new Response(JSON.stringify(err(null, -32001, "Invalid, expired or revoked token.")), {
      status: 401,
      headers: { "Content-Type": "application/json", "WWW-Authenticate": 'Bearer realm="hadar-erp"', ...VERSION_HEADER },
    });
  }
  if (rateLimited(t.id)) return json(err(null, -32002, "Too many requests. Wait a minute."), 429);

  let body: unknown;
  try { body = await req.json(); } catch { return json(err(null, -32700, "Parse error"), 400); }
  const messages = Array.isArray(body) ? body : [body];
  const replies: unknown[] = [];
  for (const m of messages) {
    const r = await handleMessage(m as Json, t);
    if (r) replies.push(r);
  }
  await prisma.mcpToken.update({ where: { id: t.id }, data: { lastUsedAt: new Date() } }).catch(() => undefined);
  if (!replies.length) return new Response(null, { status: 202 });
  return json(Array.isArray(body) ? replies : replies[0]);
}

type TokenRow = NonNullable<Awaited<ReturnType<typeof authenticate>>>;

async function handleMessage(m: Json, t: TokenRow): Promise<unknown> {
  const id = m?.id;
  const method = typeof m?.method === "string" ? m.method : "";
  const isNotification = id === undefined || id === null;
  if (method.startsWith("notifications/")) return null;
  if (method === "initialize") {
    const asked = (m.params as Json | undefined)?.protocolVersion;
    return ok(id, {
      protocolVersion: typeof asked === "string" && PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions: `${INSTRUCTIONS} Connected as ${t.user.name}; answers follow that user's permissions in the app.`,
    });
  }
  if (method === "ping") return ok(id, {});
  if (method === "tools/list") {
    const ctx = { user: t.user, allowAttendance: t.allowAttendance };
    return ok(id, {
      tools: TOOLS.filter((x) => !x.denied(ctx)).map((x) => ({
        name: x.name,
        title: x.title,
        description: x.description,
        inputSchema: x.inputSchema,
        annotations: { title: x.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      })),
    });
  }
  if (method === "tools/call") {
    const p = (m.params ?? {}) as Json;
    const name = String(p.name ?? "");
    const args = (p.arguments && typeof p.arguments === "object" ? p.arguments : {}) as Json;
    const tool = TOOLS.find((x) => x.name === name);
    const log = (okFlag: boolean, note?: string) =>
      prisma.mcpCallLog.create({ data: { tokenId: t.id, tool: name.slice(0, 60), args: JSON.stringify(args).slice(0, 500), ok: okFlag, note: note?.slice(0, 300) } }).catch(() => undefined);
    if (!tool) { await log(false, "unknown tool"); return err(id, -32602, `Unknown tool: ${name}`); }
    const denied = tool.denied({ user: t.user, allowAttendance: t.allowAttendance });
    if (denied) { await log(false, denied); return ok(id, { content: [{ type: "text", text: denied }], isError: true }); }
    try {
      const result = await runReadOnly((db) => tool.run({ db, user: t.user, allowAttendance: t.allowAttendance }, args));
      // A file result: read the stored file now (the read-only transaction is
      // over) and return it as images/text the agent can look at.
      if (result && typeof result === "object" && "__attach" in result) {
        const { __attach, ...meta } = result as { __attach: Attach } & Record<string, unknown>;
        const { buildFileContent } = await import("./fileReader");
        const blocks = await buildFileContent(__attach);
        await log(true);
        return ok(id, { content: [{ type: "text", text: JSON.stringify(meta) }, ...blocks], structuredContent: meta });
      }
      await log(true);
      return ok(id, { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
    } catch (e) {
      const msg = e instanceof ToolInputError || e instanceof ReadOnlyViolation ? e.message : "The tool failed. Try again or narrow the request.";
      if (!(e instanceof ToolInputError)) console.error("[mcp]", name, e);
      await log(false, msg);
      return ok(id, { content: [{ type: "text", text: msg }], isError: true });
    }
  }
  if (isNotification) return null;
  return err(id, -32601, `Method not found: ${method}`);
}
