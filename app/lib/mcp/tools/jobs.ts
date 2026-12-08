import type { JobStatus } from "@prisma/client";
import { can, canSeePage, canSeeTab, canViewAction } from "@/lib/permissions";
import { amountDue, remainingPayment, vatAmount } from "@/lib/calc/payments";
import { costEstimateLineTotal, costEstimateTotals } from "@/lib/calc/cost-estimate";
import { actualExpenseAmount, actualTotalExpenses, finalProfitAfterExpenses } from "@/lib/calc/reconciliation";
import type { McpTool, ToolCtx } from "./types";
import { ToolInputError } from "./types";
import { LIMIT, OFFSET, addisToday, both, int, n, oneOf, str } from "./util";

const STATUSES = ["Draft", "WaitingForApproval", "ApprovedBudget", "WaitingForReconciliation", "Closed", "Cancelled"] as const;
const VAT = ["WithVat", "NoVat", "NotSet"] as const;
const vatLabel = (v: string | null) => (v === "WithVat" ? "With VAT" : v === "NoVat" ? "No VAT" : "VAT not set");

const jobsDenied = (c: { user: ToolCtx["user"] }) => (canSeePage(c.user, "jobs") ? null : "This user can't see Jobs.");

function money(j: { costEstimateSoldPrice: unknown; vatMode: "WithVat" | "NoVat" | null; payments: { type: string; amount: unknown }[] }) {
  const advance = j.payments.filter((p) => p.type === "Advance").reduce((s, p) => s + n(p.amount), 0);
  const paid = j.payments.filter((p) => p.type === "Advance" || p.type === "Final").reduce((s, p) => s + n(p.amount), 0);
  return {
    soldPriceBeforeVat: n(j.costEstimateSoldPrice),
    vatAmount: vatAmount(j.costEstimateSoldPrice, j.vatMode),
    totalDue: amountDue(j.costEstimateSoldPrice, j.vatMode),
    advance: n(advance),
    paidAdvanceAndFinal: n(paid),
    remaining: remainingPayment(j.costEstimateSoldPrice, j.payments, j.vatMode),
  };
}

export const listJobs: McpTool = {
  name: "list_jobs",
  title: "List jobs",
  description:
    "List jobs (newest activity first) with status, client, deadline, VAT tag and, if the user can see payments, sold price, VAT, amount paid and remaining. Filter by status, VAT, a search text (client, job number, title) or a payment amount (digits; 2500 also matches 25,000).",
  inputSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: [...STATUSES] },
      vat: { type: "string", enum: [...VAT] },
      search: { type: "string", description: "Client name, job number or title." },
      paymentAmount: { type: "string", description: "Digits of a payment amount, e.g. 25000." },
      overdueOnly: { type: "boolean", description: "Only open jobs whose deadline has passed." },
      limit: LIMIT,
      offset: OFFSET,
    },
    additionalProperties: false,
  },
  denied: jobsDenied,
  async run({ db, user }, args) {
    const status = oneOf(args, "status", STATUSES);
    const vat = oneOf(args, "vat", VAT);
    const q = str(args, "search");
    const digits = str(args, "paymentAmount", 20)?.replace(/[^\d.]/g, "").replace(/\.0+$/, "");
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const fin = canSeeTab(user, "tab_payments");
    const and: object[] = [];
    if (!can(user, "manageDraftJobs")) and.push({ status: { not: "Draft" } });
    if (status) and.push({ status });
    if (vat) and.push({ vatMode: vat === "NotSet" ? null : vat });
    if (q) and.push({ OR: [{ clientName: { contains: q, mode: "insensitive" } }, { jobNumber: { contains: q, mode: "insensitive" } }, { title: { contains: q, mode: "insensitive" } }] });
    if (args.overdueOnly === true) and.push({ deadline: { lt: new Date(`${addisToday()}T00:00:00Z`) }, status: { notIn: ["Closed", "Cancelled"] } });
    if (digits) {
      if (!fin) throw new ToolInputError("Searching by payment amount needs access to the Payments tab.");
      const pays = await db.payment.findMany({ select: { jobId: true, amount: true }, take: 50000 });
      const ids = Array.from(new Set(pays.filter((p) => String(n(p.amount)).includes(digits)).map((p) => p.jobId)));
      and.push({ id: { in: ids } });
    }
    const where = and.length ? { AND: and } : {};
    const [total, rows] = await Promise.all([
      db.job.count({ where }),
      db.job.findMany({ where, orderBy: { updatedAt: "desc" }, skip: offset, take: limit, include: { payments: { select: { type: true, amount: true, date: true } } } }),
    ]);
    return {
      total,
      returned: rows.length,
      offset,
      jobs: rows.map((j) => ({
        jobNumber: j.jobNumber,
        id: j.id,
        client: j.clientName,
        title: j.title,
        status: j.status,
        vat: vatLabel(j.vatMode),
        salesRep: j.salesRep,
        designer: j.designer,
        deadline: both(j.deadline),
        budgetPaid: j.budgetStatus === "Approved" ? j.budgetPaid : null,
        updated: both(j.updatedAt),
        ...(fin ? money(j) : {}),
        ...(fin && digits ? { matchingPayments: j.payments.filter((p) => String(n(p.amount)).includes(digits)).map((p) => ({ type: p.type, amount: n(p.amount), date: both(p.date) })) } : {}),
      })),
    };
  },
};

export const getJob: McpTool = {
  name: "get_job",
  title: "Get one job",
  description:
    "Everything about one job by job number (e.g. HAD-2026-0102) or id: client, design, status, VAT; and — each only if the user has that tab — cost estimate (lines, sub total, commission, 3% service charge, profit), budget, expenses, payments with remaining (with VAT), reconciliation, installation requests and activity history.",
  inputSchema: {
    type: "object",
    properties: { jobNumber: { type: "string" }, id: { type: "string" } },
    additionalProperties: false,
  },
  denied: jobsDenied,
  async run({ db, user }, args) {
    const jobNumber = str(args, "jobNumber", 40);
    const id = str(args, "id", 40);
    if (!jobNumber && !id) throw new ToolInputError("Give a jobNumber or an id.");
    const j = await db.job.findFirst({
      where: jobNumber ? { jobNumber: { equals: jobNumber, mode: "insensitive" } } : { id },
      include: {
        payments: { orderBy: { date: "asc" } },
        expenses: { orderBy: { date: "asc" } },
        budgetItems: true,
        costEstimateItems: { include: { material: { select: { rate: true } } } },
        activity: { orderBy: { ts: "desc" }, take: 100 },
        installationRequests: { include: { payments: true }, orderBy: { submittedAt: "desc" } },
      },
    });
    if (!j || (j.status === "Draft" && !can(user, "manageDraftJobs"))) return { found: false };
    const out: Record<string, unknown> = {
      found: true,
      jobNumber: j.jobNumber,
      id: j.id,
      status: j.status as JobStatus,
      vat: vatLabel(j.vatMode),
      title: j.title,
      client: { name: j.clientName, phone: j.clientPhone, address: j.clientAddress, contact: j.clientContact, notes: j.clientNotes },
      salesRep: j.salesRep,
      designer: j.designer,
      supervisor: j.supervisor,
      productionNotes: j.productionNotes,
      requestedDeadline: both(j.requestedDeadline),
      deadline: both(j.deadline),
      budget: { status: j.budgetStatus, approvedBy: j.budgetApprovedBy, approvedAt: both(j.budgetApprovedAt), paid: j.budgetPaid },
      created: both(j.createdAt),
    };
    const totals = costEstimateTotals(
      j.costEstimateItems, j.costEstimateSoldPrice, j.costEstimateCommissionActive, j.costEstimateCommissionMode,
      j.costEstimateCommissionPercent, j.costEstimateCommissionAmount, j.costEstimateServiceChargeActive,
    );
    if (canSeeTab(user, "tab_cost")) {
      out.costEstimate = {
        lines: j.costEstimateItems.map((i) => ({ name: i.name, category: i.category, unit: i.unit, qty: n(i.qty), total: costEstimateLineTotal(i) })),
        subTotal: totals.subTotal,
        ...(canViewAction(user, "manageSalePriceProfit")
          ? { soldPriceBeforeVat: totals.grandTotal, commission: totals.commission, serviceCharge3pct: totals.serviceCharge, profit: totals.profit }
          : {}),
      };
    }
    if (canSeeTab(user, "tab_budget")) {
      out.budgetItems = j.budgetItems.map((b) => ({ label: b.label, category: b.category, amount: b.amount === null ? null : n(b.amount), qty: b.qty === null ? null : n(b.qty), unit: b.unit }));
    }
    if (canSeeTab(user, "tab_expenses")) {
      out.expenses = {
        total: actualTotalExpenses(j.expenses),
        items: j.expenses.map((e) => ({ date: both(e.date), item: e.item, purchaser: e.purchaser, source: e.source, amount: actualExpenseAmount(e), withholding: n(e.withholding), flagged: e.flagged })),
      };
    }
    if (canSeeTab(user, "tab_payments")) {
      out.payments = {
        ...money(j),
        list: j.payments.map((p) => ({ date: both(p.date), type: p.type, amount: n(p.amount), method: p.method, notes: p.notes, hasReceipt: !!p.receiptUrl })),
      };
      out.reconciliation = {
        status: j.reconciliationStatus,
        by: j.reconciledBy,
        finalProfitAfterExpenses: finalProfitAfterExpenses(j.costEstimateSoldPrice, j.expenses, totals.commission + totals.serviceCharge),
        checklist: {
          withholdingCollected: j.checklistWithholdingCollected,
          receiptAttached: j.checklistReceiptAttached,
          vatReceiptIssued: j.checklistVatReceiptIssued,
          budgetVarianceSettled: j.checklistBudgetVarianceSettled,
          remainingPaymentReceived: j.checklistRemainingPaymentReceived,
        },
      };
    }
    if (canSeePage(user, "installation")) {
      out.installationRequests = j.installationRequests.map((r) => ({
        status: r.status,
        submitted: both(r.submittedAt),
        decidedBy: r.decidedBy,
        rejectionNote: r.rejectionNote,
        paymentsTotal: n(r.payments.reduce((s, p) => s + n(p.amount), 0)),
      }));
    }
    if (canSeeTab(user, "tab_activity")) out.activity = j.activity.map((a) => ({ when: both(a.ts), text: a.text }));
    return out;
  },
};

export const outstandingBalances: McpTool = {
  name: "outstanding_balances",
  title: "Outstanding balances",
  description: "Every job (except cancelled) whose client still owes money — remaining includes 15% VAT on With-VAT jobs — biggest first, with the grand total and the uncollected VAT.",
  inputSchema: { type: "object", properties: { limit: LIMIT }, additionalProperties: false },
  denied: (c) => (canSeeTab(c.user, "dash_remaining") ? null : "This user can't see Remaining Payments."),
  async run({ db }, args) {
    const limit = int(args, "limit", 100, 1, 200);
    const jobs = await db.job.findMany({ where: { status: { not: "Cancelled" } }, include: { payments: { select: { type: true, amount: true } } } });
    const rows = jobs
      .map((j) => ({ j, m: money(j) }))
      .filter((r) => r.m.remaining > 0)
      .sort((a, b) => b.m.remaining - a.m.remaining);
    return {
      jobsOwing: rows.length,
      totalRemaining: n(rows.reduce((s, r) => s + r.m.remaining, 0)),
      vatNotSetJobs: rows.filter((r) => r.j.vatMode === null).length,
      jobs: rows.slice(0, limit).map(({ j, m }) => ({ jobNumber: j.jobNumber, client: j.clientName, status: j.status, vat: vatLabel(j.vatMode), ...m })),
    };
  },
};

export const dashboardSummary: McpTool = {
  name: "dashboard_summary",
  title: "Dashboard summary",
  description: "Today's overview: job counts per status, overdue open jobs, remaining payments total, pending purchase orders and waiting installation requests — each part only if the user can see it.",
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  denied: (c) => (canSeePage(c.user, "dashboard") ? null : "This user can't see the Dashboard."),
  async run({ db, user }) {
    const out: Record<string, unknown> = { today: both(new Date(`${addisToday()}T00:00:00Z`)) };
    const groups = await db.job.groupBy({ by: ["status"], _count: { _all: true } });
    const count = (s: string) => groups.find((g) => g.status === s)?._count._all ?? 0;
    const tabs: [string, string][] = [["dash_draft", "Draft"], ["dash_approval", "WaitingForApproval"], ["dash_budget", "ApprovedBudget"], ["dash_reconciliation", "WaitingForReconciliation"]];
    const jobsByStatus: Record<string, number> = {};
    for (const [tab, s] of tabs) if (canSeeTab(user, tab as never)) jobsByStatus[s] = count(s);
    out.jobsByStatus = jobsByStatus;
    if (canSeePage(user, "jobs")) {
      const overdue = await db.job.findMany({
        where: { deadline: { lt: new Date(`${addisToday()}T00:00:00Z`) }, status: { notIn: ["Closed", "Cancelled", ...(can(user, "manageDraftJobs") ? [] : ["Draft" as const])] } },
        select: { jobNumber: true, clientName: true, deadline: true, status: true },
        orderBy: { deadline: "asc" },
        take: 50,
      });
      out.overdueJobs = overdue.map((j) => ({ jobNumber: j.jobNumber, client: j.clientName, status: j.status, deadline: both(j.deadline) }));
    }
    if (canSeeTab(user, "dash_remaining")) {
      const r = (await outstandingBalances.run({ db, user, allowAttendance: false }, { limit: 5 })) as { jobsOwing: number; totalRemaining: number };
      out.remainingPayments = { jobsOwing: r.jobsOwing, total: r.totalRemaining };
    }
    if (canSeeTab(user, "dash_purchaseOrders")) {
      const po = await db.purchaseOrder.aggregate({ where: { status: "Pending" }, _count: { _all: true }, _sum: { total: true } });
      out.pendingPurchaseOrders = { count: po._count._all, total: n(po._sum.total) };
    }
    if (canSeePage(user, "installation")) out.installationRequestsWaiting = await db.installationRequest.count({ where: { status: "Pending" } });
    return out;
  },
};
