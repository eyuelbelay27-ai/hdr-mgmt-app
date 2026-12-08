import { can, canSeePage } from "@/lib/permissions";
import { remainingPayment } from "@/lib/calc/payments";
import { TYPES, balance, budgetYearOf, plData, typeName, type Account, type Period } from "@/lib/pnl";
import { periodData } from "@/lib/cashbook";
import { toEntry } from "@/app/pnl/data";
import { toCbEntry, toCbSettings } from "@/app/cashbook/data";
import { toEth } from "@/lib/ethiopian";
import type { McpTool } from "./types";
import { ToolInputError } from "./types";
import { LIMIT, OFFSET, addisToday, both, dayAfter, ecMonthLabel, gDate, int, iso, n, oneOf, str, thisEcMonth, ecMonth } from "./util";

// ---------------- Installation Approval ----------------
export const installationRequests: McpTool = {
  name: "installation_requests",
  title: "Installation requests",
  description: "Installation Approval requests (newest first) with job, status, who sent it, payments collected in the request, and the balance still owed after it (with VAT on With-VAT jobs). Approvers also get the job's sold price.",
  inputSchema: {
    type: "object",
    properties: { status: { type: "string", enum: ["Pending", "Approved", "Rejected"] }, limit: LIMIT, offset: OFFSET },
    additionalProperties: false,
  },
  denied: (c) => (canSeePage(c.user, "installation") ? null : "This user can't see Installation Approval."),
  async run({ db, user }, args) {
    const status = oneOf(args, "status", ["Pending", "Approved", "Rejected"] as const);
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const approver = can(user, "approveInstallation");
    const where = status ? { status } : {};
    const [total, rows] = await Promise.all([
      db.installationRequest.count({ where }),
      db.installationRequest.findMany({
        where,
        orderBy: { submittedAt: "desc" },
        skip: offset,
        take: limit,
        include: {
          payments: true,
          submittedBy: { select: { name: true } },
          job: { select: { jobNumber: true, title: true, clientName: true, costEstimateSoldPrice: true, vatMode: true, payments: { select: { id: true, type: true, amount: true } } } },
        },
      }),
    ]);
    return {
      total,
      returned: rows.length,
      requests: rows.map((r) => {
        const recorded = new Set(r.payments.map((p) => p.paymentId).filter(Boolean));
        const before = r.job.payments.filter((p) => !recorded.has(p.id));
        const remainingBefore = remainingPayment(r.job.costEstimateSoldPrice, before, r.job.vatMode);
        const requestTotal = n(r.payments.reduce((s, p) => s + n(p.amount), 0));
        return {
          jobNumber: r.job.jobNumber,
          jobTitle: r.job.title,
          client: r.job.clientName,
          vat: r.job.vatMode === "WithVat" ? "With VAT" : r.job.vatMode === "NoVat" ? "No VAT" : "VAT not set",
          status: r.status,
          submittedBy: r.submittedBy.name,
          submitted: both(r.submittedAt),
          timesSent: r.sendCount,
          note: r.note,
          payments: r.payments.map((p) => ({ amount: n(p.amount), method: p.method })),
          requestTotal,
          remainingBefore,
          remainingAfter: Math.max(0, n(remainingBefore - requestTotal)),
          decidedBy: r.decidedBy,
          decided: both(r.decidedAt),
          rejectionNote: r.rejectionNote,
          ...(approver ? { soldPriceBeforeVat: n(r.job.costEstimateSoldPrice) } : {}),
        };
      }),
    };
  },
};

// ---------------- CRM ----------------
const CRM_STATUS = ["Unseen", "Ongoing", "Unreachable", "Closed", "Failed"] as const;

export const crmLeads: McpTool = {
  name: "crm_leads",
  title: "CRM leads",
  description:
    "CRM leads with phone, location, business type, source, received date, status, assigned rep, sale amount, profit and failure reason, plus a summary (count by status, total sales and profit). Filter by received date range, status, source, business type or rep. CRM managers see every lead; a sales rep sees only their own.",
  inputSchema: {
    type: "object",
    properties: {
      from: { type: "string", description: "Received on/after, Gregorian YYYY-MM-DD." },
      to: { type: "string", description: "Received on/before, Gregorian YYYY-MM-DD." },
      status: { type: "string", enum: [...CRM_STATUS] },
      source: { type: "string" },
      businessType: { type: "string" },
      rep: { type: "string", description: "Assigned rep's name." },
      limit: LIMIT,
      offset: OFFSET,
    },
    additionalProperties: false,
  },
  denied: (c) => (canSeePage(c.user, "crm") && (can(c.user, "manageCrmLeads") || can(c.user, "workCrmLeads")) ? null : "This user can't see the CRM."),
  async run({ db, user }, args) {
    const manager = can(user, "manageCrmLeads");
    const from = gDate(args, "from");
    const to = gDate(args, "to");
    const status = oneOf(args, "status", CRM_STATUS);
    const source = str(args, "source");
    const businessType = str(args, "businessType");
    const rep = str(args, "rep");
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const where: Record<string, unknown> = {};
    if (!manager) where.assignedToId = user.id;
    if (from || to) where.receivedAt = { ...(from ? { gte: from } : {}), ...(to ? { lt: dayAfter(iso(to)!) } : {}) };
    if (status) where.status = status;
    if (source) where.source = { equals: source, mode: "insensitive" };
    if (businessType) where.businessType = { equals: businessType, mode: "insensitive" };
    if (rep && manager) where.assignedTo = { name: { contains: rep, mode: "insensitive" } };
    const [all, rows] = await Promise.all([
      db.crmLead.findMany({ where, select: { status: true, saleAmount: true, profit: true } }),
      db.crmLead.findMany({ where, orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }], skip: offset, take: limit, include: { assignedTo: { select: { name: true } } } }),
    ]);
    const byStatus: Record<string, number> = {};
    for (const s of CRM_STATUS) byStatus[s] = 0;
    let sales = 0, profit = 0;
    for (const l of all) { byStatus[l.status]++; sales += n(l.saleAmount); profit += n(l.profit); }
    return {
      summary: { total: all.length, byStatus, closeRate: all.length ? `${Math.round((byStatus.Closed / all.length) * 100)}%` : null, totalSales: n(sales), totalProfit: n(profit) },
      returned: rows.length,
      offset,
      leads: rows.map((l) => ({
        received: both(l.receivedAt),
        // A rep's own unseen leads keep the app's one-time reveal rule.
        phone: manager || l.seenAt ? l.phone : "(hidden until the rep reveals it in the app)",
        location: l.location,
        businessType: l.businessType,
        source: l.source,
        status: l.status,
        assignedTo: l.assignedTo.name,
        registeredBy: l.createdBy,
        phoneSeen: both(l.seenAt),
        dueForReview: l.dueForReview,
        saleAmount: l.saleAmount === null ? null : n(l.saleAmount),
        profit: l.profit === null ? null : n(l.profit),
        failureNote: l.failureNote,
      })),
    };
  },
};

// ---------------- P&L ----------------
export const pnlReport: McpTool = {
  name: "pnl_report",
  title: "P&L report",
  description:
    "Profit & Loss from the general ledger for an Ethiopian month or budget year (Hamle–Sene): income and expense lines with totals and net profit, plus every account's balance. Default: this Ethiopian month.",
  inputSchema: {
    type: "object",
    properties: {
      period: { type: "string", enum: ["month", "budget_year"] },
      month: { type: "string", description: "Ethiopian month YYYY-MM, e.g. 2019-03 = Hidar 2019 (for period=month)." },
      budgetYear: { type: "integer", description: "Ethiopian budget year, e.g. 2019 = Hamle 2018 – Sene 2019." },
      includeEntries: { type: "boolean", description: "Also list each entry under its line (default false)." },
    },
    additionalProperties: false,
  },
  denied: (c) => (canSeePage(c.user, "pnl") ? null : "This user can't see P&L."),
  async run({ db }, args) {
    const mode = oneOf(args, "period", ["month", "budget_year"] as const) ?? "month";
    let p: Period;
    if (mode === "budget_year") {
      const y = args.budgetYear === undefined ? budgetYearOf(addisToday()) : int(args, "budgetYear", 0, 1990, 2100);
      p = { mode: "year", y, m: 1 };
    } else {
      const m = ecMonth(args, "month") ?? thisEcMonth();
      p = { mode: "month", y: m.y, m: m.m };
    }
    const [accRows, entRows] = await Promise.all([db.pnlAccount.findMany({ orderBy: { name: "asc" } }), db.pnlEntry.findMany()]);
    const accounts: Account[] = accRows.map((a) => ({ id: a.id, name: a.name, type: a.type }));
    const entries = entRows.map(toEntry);
    const d = plData(p, accounts, entries);
    const withEntries = args.includeEntries === true;
    const section = (s: typeof d.inc) => ({
      total: s.tot,
      lines: s.rows.map((r) => ({ account: r.name, total: r.total, ...(withEntries ? { entries: r.entries.map((e) => ({ date: e.date, note: e.note, ref: e.ref, amount: e.v })) } : {}) })),
    });
    return {
      period: d.label.t,
      dates: d.label.s,
      income: section(d.inc),
      expenses: section(d.exp),
      netProfit: d.net,
      accountBalancesToday: TYPES.map((t) => ({
        type: typeName(t.k),
        accounts: accounts.filter((a) => a.type === t.k).map((a) => ({ name: a.name, balance: balance(a, entries) })),
      })).filter((g) => g.accounts.length),
    };
  },
};

// ---------------- Cash Book ----------------
export const cashbookReport: McpTool = {
  name: "cashbook_report",
  title: "Cash Book report",
  description:
    "Cash Book for a period: opening and closing cash on hand, total cash in and out, totals per bank, and each entry with its running balance and who recorded it. Default: this Ethiopian month. Also returns today's cash on hand.",
  inputSchema: {
    type: "object",
    properties: {
      month: { type: "string", description: "Ethiopian month YYYY-MM (e.g. 2019-03)." },
      from: { type: "string", description: "Gregorian YYYY-MM-DD (use with 'to' instead of month)." },
      to: { type: "string", description: "Gregorian YYYY-MM-DD." },
      includeEntries: { type: "boolean", description: "List the entries (default true)." },
    },
    additionalProperties: false,
  },
  denied: (c) => (canSeePage(c.user, "cashbook") ? null : "This user can't see the Cash Book."),
  async run({ db }, args) {
    const f = gDate(args, "from"), t = gDate(args, "to");
    let from: string, to: string, label: string;
    if (f || t) {
      if (!f || !t) throw new ToolInputError("Give both 'from' and 'to', or a 'month'.");
      [from, to] = [iso(f)!, iso(t)!];
      label = `${from} – ${to}`;
    } else {
      const m = ecMonth(args, "month") ?? thisEcMonth();
      [from, to, label] = [m.from, m.to, ecMonthLabel(m.y, m.m)];
    }
    const [rows, s] = await Promise.all([db.cashBookEntry.findMany(), db.cashBookSettings.findUnique({ where: { id: "main" } })]);
    const settings = toCbSettings(s);
    const entries = rows.map(toCbEntry);
    const p = periodData(entries, settings.opening, from, to);
    const today = periodData(entries, settings.opening, "0000-01-01", "9999-12-31");
    return {
      period: label,
      cashOnHandToday: today.close,
      opening: p.open,
      cashIn: p.tin,
      cashOut: p.tout,
      closing: p.close,
      byBank: p.byBank,
      entryCount: p.rows.length,
      ...(args.includeEntries === false
        ? {}
        : { entries: p.rows.slice(-500).map((e) => ({ date: { gregorian: e.date, ethiopian: (() => { const x = toEth(e.date); return `${x.d}/${x.m}/${x.y}`; })() }, type: e.type === "in" ? "Cash In" : "Cash Out", amount: e.amount, description: e.description, bank: e.bank, category: e.category, ref: e.ref, recordedBy: e.createdBy, balance: e.bal })) }),
    };
  },
};
