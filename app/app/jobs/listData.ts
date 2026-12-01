import { Prisma, JobStatus, BudgetStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can, canSeeTab, type PermissionSubject } from "@/lib/permissions";
import { remainingPayment, type VatMode } from "@/lib/calc/payments";
import { toNumber } from "@/lib/money";

export const JOBS_PAGE_SIZE = 25;

export const STATUS_OPTIONS: JobStatus[] = [
  "Draft",
  "WaitingForApproval",
  "ApprovedBudget",
  "WaitingForReconciliation",
  "Closed",
  "Cancelled",
];

export interface JobListItem {
  id: string;
  jobNumber: string;
  clientName: string;
  designer: string | null;
  status: JobStatus;
  deadline: Date | null;
  updatedAt: Date;
  finalPrice: number;
  advance: number;
  remaining: number;
  budgetStatus: BudgetStatus;
  budgetPaid: boolean;
  vatMode: VatMode | null;
  /** Payments whose amount matched a number search. */
  matches: PaymentMatch[];
}

export interface PaymentMatch {
  kind: string;
  amount: number;
  date: string;
  pending: boolean;
}

export interface JobListFilter {
  q: string;
  status: string;
  /** "unpaid" narrows to approved-budget jobs not yet marked paid — the
   * Budget Paid indicator's own filter, independent of `status`. */
  paid: string;
}

/**
 * A search that looks like a money amount ("25000", "25,000", "2,500 Br").
 * Returns its digits (and decimal point), or null for an ordinary search.
 */
export function amountQuery(q: string): string | null {
  const t = q.trim().replace(/\s*(br|birr|etb)\.?$/i, "").replace(/[,\s]/g, "");
  return /^\d+(\.\d+)?$/.test(t) ? t.replace(/\.0+$/, "") : null;
}

/**
 * Payments (job payments, and payments waiting in Installation Approval)
 * whose amount contains these digits — 2500 also finds 25,000 and 12,500.
 * Keyed by job id.
 */
async function findPaymentMatches(digits: string): Promise<Map<string, PaymentMatch[]>> {
  const like = `%${digits}%`;
  const rows = await prisma.$queryRaw<{ jobId: string; kind: string; amount: Prisma.Decimal; date: Date; pending: boolean }[]>`
    SELECT p."jobId", p."type"::text AS kind, p."amount", p."date", false AS pending
    FROM "Payment" p
    WHERE (CASE WHEN p."amount" = trunc(p."amount") THEN trunc(p."amount")::text ELSE p."amount"::text END) LIKE ${like}
    UNION ALL
    SELECT r."jobId", 'Installation' AS kind, ip."amount", ip."createdAt" AS date, true AS pending
    FROM "InstallationPayment" ip JOIN "InstallationRequest" r ON r."id" = ip."requestId"
    WHERE ip."paymentId" IS NULL AND r."status" <> 'Approved'
      AND (CASE WHEN ip."amount" = trunc(ip."amount") THEN trunc(ip."amount")::text ELSE ip."amount"::text END) LIKE ${like}
    LIMIT 500`;
  const map = new Map<string, PaymentMatch[]>();
  for (const r of rows) {
    const list = map.get(r.jobId) ?? [];
    list.push({ kind: r.kind, amount: toNumber(r.amount), date: r.date.toISOString().slice(0, 10), pending: r.pending });
    map.set(r.jobId, list);
  }
  return map;
}

function buildWhere(user: PermissionSubject, filter: JobListFilter, amountJobIds: string[] = []): Prisma.JobWhereInput | undefined {
  const conditions: Prisma.JobWhereInput[] = [];
  // Draft jobs are visible only to users with manageDraftJobs (Section 5.4) —
  // deliberately decoupled from createJob.
  if (!can(user, "manageDraftJobs")) conditions.push({ status: { not: "Draft" } });
  const statusFilter = filter.status && STATUS_OPTIONS.includes(filter.status as JobStatus) ? (filter.status as JobStatus) : "";
  if (statusFilter) conditions.push({ status: statusFilter });
  if (filter.paid === "unpaid") conditions.push({ budgetStatus: "Approved", budgetPaid: false });
  const q = filter.q.trim();
  if (q) {
    conditions.push({
      OR: [
        { clientName: { contains: q, mode: "insensitive" } },
        { jobNumber: { contains: q, mode: "insensitive" } },
        { title: { contains: q, mode: "insensitive" } },
        ...(amountJobIds.length ? [{ id: { in: amountJobIds } }] : []),
      ],
    });
  }
  return conditions.length ? { AND: conditions } : undefined;
}

function toListItem(j: {
  id: string;
  jobNumber: string;
  clientName: string;
  designer: string | null;
  status: JobStatus;
  deadline: Date | null;
  updatedAt: Date;
  costEstimateSoldPrice: unknown;
  vatMode: VatMode | null;
  payments: { type: string; amount: unknown }[];
  budgetStatus: BudgetStatus;
  budgetPaid: boolean;
}, matches: PaymentMatch[] = []): JobListItem {
  const advance = j.payments.filter((p) => p.type === "Advance").reduce((s, p) => s + toNumber(p.amount), 0);
  return {
    id: j.id,
    jobNumber: j.jobNumber,
    clientName: j.clientName,
    designer: j.designer,
    status: j.status,
    deadline: j.deadline,
    updatedAt: j.updatedAt,
    finalPrice: toNumber(j.costEstimateSoldPrice),
    advance,
    remaining: remainingPayment(j.costEstimateSoldPrice, j.payments, j.vatMode),
    budgetStatus: j.budgetStatus,
    budgetPaid: j.budgetPaid,
    vatMode: j.vatMode,
    matches,
  };
}

/** Fetches one page of jobs, `skip` rows in, ordered by most recently
 * updated. Returns one extra row beyond `JOBS_PAGE_SIZE` (trimmed off) so
 * the caller knows whether a further page exists without a second count
 * query. */
export async function fetchJobsPage(
  user: PermissionSubject,
  filter: JobListFilter,
  skip: number
): Promise<{ jobs: JobListItem[]; hasMore: boolean }> {
  // Searching by a money amount needs the payments permission, so the
  // search can't be used to probe payment figures.
  const digits = canSeeTab(user, "tab_payments") ? amountQuery(filter.q) : null;
  const matches = digits ? await findPaymentMatches(digits) : new Map<string, PaymentMatch[]>();
  const rows = await prisma.job.findMany({
    where: buildWhere(user, filter, Array.from(matches.keys())),
    orderBy: { updatedAt: "desc" },
    include: { payments: true },
    skip,
    take: JOBS_PAGE_SIZE + 1,
  });
  const hasMore = rows.length > JOBS_PAGE_SIZE;
  return { jobs: rows.slice(0, JOBS_PAGE_SIZE).map((r) => toListItem(r, matches.get(r.id))), hasMore };
}
