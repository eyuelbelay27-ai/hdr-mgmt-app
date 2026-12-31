import { can, canSeePage, canSeeTab } from "@/lib/permissions";
import type { ReadDb } from "@/lib/mcp/readonlyDb";
import type { McpTool, ToolUser } from "./types";
import { ToolInputError } from "./types";
import { LIMIT, OFFSET, both, gDate, int, n, oneOf, str, dayAfter, iso } from "./util";

/**
 * Receipts, cheque photos and other attachments. These tools only find and
 * describe files and return an opaque fileId; the gateway (not the tool)
 * reads the stored file after the read-only transaction ends. A tool never
 * sees or accepts a file address, only ids of records the user may open.
 */

interface Found {
  url: string;
  name: string | null;
  kind: string | null;
}
interface Source {
  type: string;
  label: string;
  /** Why this user can't see this kind of file, or null. */
  denied(user: ToolUser): string | null;
  /** True when the type belongs to a job (so a job filter applies). */
  job: boolean;
}

const jobsAndTab = (tab: Parameters<typeof canSeeTab>[1]) => (u: ToolUser) =>
  canSeePage(u, "jobs") && canSeeTab(u, tab) ? null : "needs access to that job tab";

const SOURCES: Source[] = [
  { type: "payment", label: "Payment receipt", denied: jobsAndTab("tab_payments"), job: true },
  { type: "expense", label: "Expense receipt", denied: jobsAndTab("tab_expenses"), job: true },
  { type: "installation", label: "Installation payment receipt", denied: (u) => (canSeePage(u, "installation") ? null : "needs Installation Approval"), job: true },
  { type: "withholding", label: "Installation withholding slip", denied: (u) => (canSeePage(u, "installation") ? null : "needs Installation Approval"), job: true },
  { type: "cheque", label: "Budget cheque photo", denied: jobsAndTab("tab_budget"), job: true },
  { type: "checklist", label: "Reconciliation checklist photo", denied: (u) => (canSeePage(u, "reconciliation") ? null : "needs Reconciliation"), job: true },
  { type: "cutfile", label: "Cut file", denied: jobsAndTab("tab_cutlist"), job: true },
  { type: "signart", label: "Sign art", denied: jobsAndTab("tab_design"), job: true },
  { type: "po", label: "Purchase order receipt", denied: (u) => (canSeeTab(u, "dash_purchaseOrders") ? null : "needs Purchase Orders"), job: false },
  { type: "pnl", label: "P&L entry receipt", denied: (u) => (canSeePage(u, "pnl") ? null : "needs P&L"), job: false },
  { type: "canvas", label: "Canvas expense receipt", denied: (u) => (canSeePage(u, "canvas") ? null : "needs Canvas"), job: false },
  { type: "payroll", label: "Payroll proof", denied: (u) => (canSeePage(u, "payroll") ? null : "needs Payroll"), job: false },
];
const TYPES = SOURCES.map((s) => s.type);
const source = (t: string) => SOURCES.find((s) => s.type === t);

const isDraftHidden = (user: ToolUser, status: string) => status === "Draft" && !can(user, "manageDraftJobs");
const jobLabel = (j: { jobNumber: string; clientName: string }) => `${j.jobNumber} — ${j.clientName}`;
const viewable = (kind: string | null, name: string | null) => {
  const k = (kind ?? "").toLowerCase();
  const ext = (name ?? "").toLowerCase().split(".").pop() ?? "";
  if (k.includes("pdf") || ext === "pdf") return "PDF";
  if (k.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "heic"].includes(ext)) return "photo";
  return "other (listed only, can't be viewed)";
};

interface Row {
  fileId: string;
  type: string;
  fileName: string | null;
  viewAs: string;
  job: string | null;
  about: string | null;
  amount?: number | null;
  date: ReturnType<typeof both> | null;
  _t: number;
}
const row = (r: { id: string; type: string; name: string | null; kind: string | null; job?: string | null; about?: string | null; amount?: number | null; date: Date | null | undefined }): Row => ({
  fileId: `${r.type}:${r.id}`,
  type: source(r.type)!.label,
  fileName: r.name,
  viewAs: viewable(r.kind, r.name),
  job: r.job ?? null,
  about: r.about ?? null,
  ...(r.amount !== undefined ? { amount: r.amount } : {}),
  date: both(r.date ?? null),
  _t: r.date ? r.date.getTime() : 0,
});
const strip = ({ _t, ...rest }: Row) => (void _t, rest);

export const listFiles: McpTool = {
  name: "list_files",
  title: "List receipts and attachments",
  description:
    "Lists receipts and other attached files (newest first): payment receipts, expense receipts, installation receipts and withholding slips, budget cheque photos, reconciliation checklist photos, purchase order receipts, P&L receipts, payroll proofs, Canvas expense receipts, sign art and cut files. Each has a fileId to open with get_file. Filter by job number, kind of file, or a date range. Only kinds the user is allowed to see are included.",
  inputSchema: {
    type: "object",
    properties: {
      jobNumber: { type: "string", description: "Only files on this job, e.g. HAD-2026-0102." },
      type: { type: "string", enum: TYPES, description: "Only this kind of file." },
      from: { type: "string", description: "Gregorian YYYY-MM-DD, on or after." },
      to: { type: "string", description: "Gregorian YYYY-MM-DD, on or before." },
      limit: LIMIT,
      offset: OFFSET,
    },
    additionalProperties: false,
  },
  denied: (c) => (SOURCES.some((s) => !s.denied(c.user)) ? null : "This user can't see any attachments."),
  async run({ db, user }, args) {
    const jobNumber = str(args, "jobNumber", 40);
    const only = oneOf(args, "type", TYPES as [string, ...string[]]);
    const from = gDate(args, "from");
    const to = gDate(args, "to");
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const take = limit + offset;
    const range = (field: string) => (from || to ? { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lt: dayAfter(iso(to)!) } : {}) } } : {});
    const jobWhere = jobNumber ? { jobNumber: { equals: jobNumber, mode: "insensitive" as const } } : null;
    const draftOk = can(user, "manageDraftJobs") ? {} : { status: { not: "Draft" as const } };
    const jw = { ...(jobWhere ?? {}), ...draftOk };
    const want = (t: string) => {
      const s = source(t)!;
      if (only && only !== t) return false;
      if (s.denied(user)) return false;
      if (jobNumber && !s.job) return false;
      return true;
    };
    const rows: Row[] = [];
    const jobSel = { select: { jobNumber: true, clientName: true } };

    if (want("payment")) {
      for (const p of await db.payment.findMany({ where: { receiptUrl: { not: null }, job: jw, ...range("date") }, orderBy: { date: "desc" }, take, include: { job: jobSel } }))
        rows.push(row({ id: p.id, type: "payment", name: p.receiptName, kind: p.receiptKind, job: jobLabel(p.job), about: `${p.type} payment${p.method ? ` (${p.method})` : ""}`, amount: n(p.amount), date: p.date }));
    }
    if (want("expense")) {
      for (const e of await db.expense.findMany({ where: { receiptUrl: { not: null }, job: jw, ...range("date") }, orderBy: { date: "desc" }, take, include: { job: jobSel } }))
        rows.push(row({ id: e.id, type: "expense", name: e.receiptName, kind: e.receiptKind, job: jobLabel(e.job), about: e.item, amount: n(e.totalPrice), date: e.date }));
    }
    if (want("installation")) {
      for (const p of await db.installationPayment.findMany({ where: { request: { job: jw }, ...range("createdAt") }, orderBy: { createdAt: "desc" }, take, include: { request: { include: { job: jobSel } } } }))
        rows.push(row({ id: p.id, type: "installation", name: p.receiptName, kind: p.receiptKind, job: jobLabel(p.request.job), about: `Installation request (${p.request.status})${p.method ? `, ${p.method}` : ""}`, amount: n(p.amount), date: p.createdAt }));
    }
    if (want("withholding")) {
      for (const r of await db.installationRequest.findMany({ where: { withholdingUrl: { not: null }, job: jw, ...range("submittedAt") }, orderBy: { submittedAt: "desc" }, take, include: { job: jobSel } }))
        rows.push(row({ id: r.id, type: "withholding", name: r.withholdingName, kind: r.withholdingKind, job: jobLabel(r.job), about: `Installation request (${r.status})`, date: r.submittedAt }));
    }
    if (want("cheque")) {
      for (const j of await db.job.findMany({ where: { chequeImageUrl: { not: null }, ...jw, ...range("updatedAt") }, orderBy: { updatedAt: "desc" }, take }))
        rows.push(row({ id: j.id, type: "cheque", name: j.chequeImageName, kind: j.chequeImageKind, job: jobLabel(j), about: j.chequeDescription, date: j.budgetPaidAt ?? j.updatedAt }));
    }
    if (want("checklist")) {
      for (const c of await db.reconciliationChecklistImage.findMany({ where: { job: jw, ...range("createdAt") }, orderBy: { createdAt: "desc" }, take, include: { job: jobSel } }))
        rows.push(row({ id: c.id, type: "checklist", name: c.name, kind: c.kind, job: jobLabel(c.job), about: `Checklist item: ${c.itemKey}`, date: c.createdAt }));
    }
    if (want("cutfile")) {
      for (const f of await db.cutFile.findMany({ where: { job: jw, ...range("uploadedAt") }, orderBy: { uploadedAt: "desc" }, take, include: { job: jobSel } }))
        rows.push(row({ id: f.id, type: "cutfile", name: f.name, kind: f.kind, job: jobLabel(f.job), about: `Uploaded by ${f.uploadedBy}`, date: f.uploadedAt }));
    }
    if (want("signart")) {
      for (const c of await db.jobComponent.findMany({ where: { artUrl: { not: null }, job: jw }, orderBy: { id: "desc" }, take, include: { job: jobSel } }))
        rows.push(row({ id: c.id, type: "signart", name: c.artName, kind: c.artKind, job: jobLabel(c.job), about: `Component: ${c.name}`, date: null }));
    }
    if (want("po")) {
      for (const p of await db.purchaseOrder.findMany({ where: { receiptUrl: { not: null }, ...range("date") }, orderBy: { date: "desc" }, take }))
        rows.push(row({ id: p.id, type: "po", name: p.receiptName, kind: p.receiptKind, about: `${p.poNumber}: ${p.item} (${p.status})`, amount: n(p.total), date: p.date }));
    }
    if (want("pnl")) {
      for (const e of await db.pnlEntry.findMany({ where: { receiptUrl: { not: null }, ...range("date") }, orderBy: { date: "desc" }, take }))
        rows.push(row({ id: e.id, type: "pnl", name: e.receiptName, kind: e.receiptKind, about: e.note, amount: n(e.amount), date: e.date }));
    }
    if (want("canvas")) {
      for (const e of await db.canvasExpense.findMany({ where: { receiptUrl: { not: "" }, ...range("date") }, orderBy: { date: "desc" }, take, include: { project: { select: { name: true } } } }))
        rows.push(row({ id: e.id, type: "canvas", name: e.receiptName, kind: e.receiptKind, about: `${e.project.name}: ${e.description} (${e.category})`, amount: n(e.amount), date: e.date }));
    }
    if (want("payroll")) {
      for (const e of await db.payrollEntry.findMany({ where: { receiptUrl: { not: null }, ...range("createdAt") }, orderBy: { createdAt: "desc" }, take, include: { employee: { select: { name: true } } } }))
        rows.push(row({ id: e.id, type: "payroll", name: e.receiptName, kind: e.receiptKind, about: `${e.employee.name}, payroll ${e.year}-${String(e.month).padStart(2, "0")}`, date: e.createdAt }));
    }
    rows.sort((a, b) => b._t - a._t);
    return { returned: Math.min(limit, Math.max(0, rows.length - offset)), offset, files: rows.slice(offset, offset + limit).map(strip) };
  },
};

/** Looks up one file by its fileId, applying the same access rules as list_files. */
async function find(db: ReadDb, user: ToolUser, fileId: string): Promise<(Found & { about: string }) | null> {
  const i = fileId.indexOf(":");
  const type = i > 0 ? fileId.slice(0, i) : "";
  const id = i > 0 ? fileId.slice(i + 1) : "";
  const s = source(type);
  if (!s || !id || id.length > 60) throw new ToolInputError("Unknown fileId. Use an id from list_files.");
  if (s.denied(user)) throw new ToolInputError(`This user can't open ${s.label.toLowerCase()}s (${s.denied(user)}).`);
  const hidden = (status: string) => isDraftHidden(user, status);
  const done = (url: string | null, name: string | null, kind: string | null, about: string) => (url ? { url, name, kind, about } : null);
  switch (type) {
    case "payment": {
      const p = await db.payment.findUnique({ where: { id }, include: { job: { select: { jobNumber: true, clientName: true, status: true } } } });
      return p && !hidden(p.job.status) ? done(p.receiptUrl, p.receiptName, p.receiptKind, `${s.label}, ${jobLabel(p.job)}, ${p.type} ${n(p.amount)} ETB`) : null;
    }
    case "expense": {
      const e = await db.expense.findUnique({ where: { id }, include: { job: { select: { jobNumber: true, clientName: true, status: true } } } });
      return e && !hidden(e.job.status) ? done(e.receiptUrl, e.receiptName, e.receiptKind, `${s.label}, ${jobLabel(e.job)}, ${e.item} ${n(e.totalPrice)} ETB`) : null;
    }
    case "installation": {
      const p = await db.installationPayment.findUnique({ where: { id }, include: { request: { include: { job: { select: { jobNumber: true, clientName: true, status: true } } } } } });
      return p && !hidden(p.request.job.status) ? done(p.receiptUrl, p.receiptName, p.receiptKind, `${s.label}, ${jobLabel(p.request.job)}, ${n(p.amount)} ETB`) : null;
    }
    case "withholding": {
      const r = await db.installationRequest.findUnique({ where: { id }, include: { job: { select: { jobNumber: true, clientName: true, status: true } } } });
      return r && !hidden(r.job.status) ? done(r.withholdingUrl, r.withholdingName, r.withholdingKind, `${s.label}, ${jobLabel(r.job)}`) : null;
    }
    case "cheque": {
      const j = await db.job.findUnique({ where: { id } });
      return j && !hidden(j.status) ? done(j.chequeImageUrl, j.chequeImageName, j.chequeImageKind, `${s.label}, ${jobLabel(j)}`) : null;
    }
    case "checklist": {
      const c = await db.reconciliationChecklistImage.findUnique({ where: { id }, include: { job: { select: { jobNumber: true, clientName: true, status: true } } } });
      return c && !hidden(c.job.status) ? done(c.url, c.name, c.kind, `${s.label}, ${jobLabel(c.job)}, ${c.itemKey}`) : null;
    }
    case "cutfile": {
      const f = await db.cutFile.findUnique({ where: { id }, include: { job: { select: { jobNumber: true, clientName: true, status: true } } } });
      return f && !hidden(f.job.status) ? done(f.url, f.name, f.kind, `${s.label}, ${jobLabel(f.job)}`) : null;
    }
    case "signart": {
      const c = await db.jobComponent.findUnique({ where: { id }, include: { job: { select: { jobNumber: true, clientName: true, status: true } } } });
      return c && !hidden(c.job.status) ? done(c.artUrl, c.artName, c.artKind, `${s.label}, ${jobLabel(c.job)}, ${c.name}`) : null;
    }
    case "po": {
      const p = await db.purchaseOrder.findUnique({ where: { id } });
      return p ? done(p.receiptUrl, p.receiptName, p.receiptKind, `${s.label}, ${p.poNumber}: ${p.item}, ${n(p.total)} ETB`) : null;
    }
    case "pnl": {
      const e = await db.pnlEntry.findUnique({ where: { id } });
      return e ? done(e.receiptUrl, e.receiptName, e.receiptKind, `${s.label}: ${e.note}, ${n(e.amount)} ETB`) : null;
    }
    case "canvas": {
      const e = await db.canvasExpense.findUnique({ where: { id }, include: { project: { select: { name: true } } } });
      return e && e.receiptUrl ? done(e.receiptUrl, e.receiptName, e.receiptKind, `${s.label}, ${e.project.name}: ${e.description}, ${n(e.amount)} ETB`) : null;
    }
    case "payroll": {
      const e = await db.payrollEntry.findUnique({ where: { id }, include: { employee: { select: { name: true } } } });
      return e ? done(e.receiptUrl, e.receiptName, e.receiptKind, `${s.label}, ${e.employee.name}, ${e.year}-${String(e.month).padStart(2, "0")}`) : null;
    }
  }
  return null;
}

export const getFile: McpTool = {
  name: "get_file",
  title: "Open a receipt or attachment",
  description:
    "Opens one file from list_files by its fileId so you can look at it. Photos are returned as an image. PDFs are returned as their text plus 2 pages as images by default, at most 3 at a time (use firstPage / pages for the rest), so scanned and photographed PDFs work too. Other file types (e.g. design files) can't be viewed.",
  inputSchema: {
    type: "object",
    properties: {
      fileId: { type: "string", description: "An id from list_files, like payment:abc123." },
      firstPage: { type: "integer", minimum: 1, description: "PDF only: first page to show (default 1)." },
      pages: { type: "integer", minimum: 1, maximum: 3, description: "PDF only: how many pages (default 2, max 3). Use 1 for large scanned PDFs." },
    },
    required: ["fileId"],
    additionalProperties: false,
  },
  denied: (c) => (SOURCES.some((s) => !s.denied(c.user)) ? null : "This user can't see any attachments."),
  async run({ db, user }, args) {
    const fileId = str(args, "fileId", 80);
    if (!fileId) throw new ToolInputError("Give a fileId from list_files.");
    const f = await find(db, user, fileId);
    if (!f) return { found: false, message: "No such file, or it has no attachment." };
    return {
      found: true,
      fileId,
      about: f.about,
      fileName: f.name,
      viewAs: viewable(f.kind, f.name),
      // The gateway reads the file and replaces this with image/text content.
      __attach: { url: f.url, name: f.name ?? "file", kind: f.kind, firstPage: int(args, "firstPage", 1, 1, 10000), pages: int(args, "pages", 2, 1, 3) },
    };
  },
};

export const missingReceipts: McpTool = {
  name: "missing_receipts",
  title: "Records with no receipt attached",
  description:
    "Finds records that should have a receipt but have none: job payments, job expenses and approved purchase orders without an attached file (newest first), with job, date and amount. Only the kinds the user can see are included.",
  inputSchema: {
    type: "object",
    properties: {
      from: { type: "string", description: "Gregorian YYYY-MM-DD, on or after." },
      to: { type: "string", description: "Gregorian YYYY-MM-DD, on or before." },
      limit: LIMIT,
    },
    additionalProperties: false,
  },
  denied: (c) => (!source("payment")!.denied(c.user) || !source("expense")!.denied(c.user) || !source("po")!.denied(c.user) ? null : "This user can't see payments, expenses or purchase orders."),
  async run({ db, user }, args) {
    const from = gDate(args, "from");
    const to = gDate(args, "to");
    const limit = int(args, "limit", 50, 1, 200);
    const range = (field: string) => (from || to ? { [field]: { ...(from ? { gte: from } : {}), ...(to ? { lt: dayAfter(iso(to)!) } : {}) } } : {});
    const draftOk = can(user, "manageDraftJobs") ? {} : { status: { not: "Draft" as const } };
    const jobSel = { select: { jobNumber: true, clientName: true } };
    const out: Record<string, unknown> = {};
    if (!source("payment")!.denied(user)) {
      const where = { receiptUrl: null, job: draftOk, ...range("date") };
      const [count, list] = await Promise.all([db.payment.count({ where }), db.payment.findMany({ where, orderBy: { date: "desc" }, take: limit, include: { job: jobSel } })]);
      out.paymentsWithoutReceipt = { count, list: list.map((p) => ({ job: jobLabel(p.job), type: p.type, amount: n(p.amount), method: p.method, date: both(p.date) })) };
    }
    if (!source("expense")!.denied(user)) {
      const where = { receiptUrl: null, job: draftOk, ...range("date") };
      const [count, list] = await Promise.all([db.expense.count({ where }), db.expense.findMany({ where, orderBy: { date: "desc" }, take: limit, include: { job: jobSel } })]);
      out.expensesWithoutReceipt = { count, list: list.map((e) => ({ job: jobLabel(e.job), item: e.item, source: e.source, purchaser: e.purchaser, amount: n(e.totalPrice), date: both(e.date) })) };
    }
    if (!source("po")!.denied(user)) {
      const where = { receiptUrl: null, status: "Approved" as const, ...range("date") };
      const [count, list] = await Promise.all([db.purchaseOrder.count({ where }), db.purchaseOrder.findMany({ where, orderBy: { date: "desc" }, take: limit })]);
      out.approvedPurchaseOrdersWithoutReceipt = { count, list: list.map((p) => ({ poNumber: p.poNumber, item: p.item, purchaser: p.purchaser, total: n(p.total), date: both(p.date) })) };
    }
    return out;
  },
};
