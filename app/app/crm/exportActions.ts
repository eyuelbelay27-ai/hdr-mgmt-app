"use server";

import { prisma } from "@/lib/prisma";
import { requireCurrentUser } from "@/lib/current-user";
import { can } from "@/lib/permissions";
import { toNumber } from "@/lib/money";
import { addDays, parseDateOnly } from "@/lib/crm/week";

export interface CrmExportFilter {
  /** "all" ignores every other field. */
  mode: "all" | "filtered";
  from: string; // yyyy-mm-dd, optional
  to: string; // yyyy-mm-dd, optional
  source: string; // exact match, optional
  businessType: string; // exact match, optional
}

export interface CrmExportRow {
  receivedAt: string; // yyyy-mm-dd
  phone: string;
  location: string;
  businessType: string;
  source: string | null;
  status: string;
  assignedTo: string;
  createdBy: string | null;
  seenAt: string | null; // yyyy-mm-dd
  failureNote: string | null;
  saleAmount: number | null;
  profit: number | null;
}

type Result<T> = { error: string } | ({ error?: undefined } & T);

async function requireManager() {
  const user = await requireCurrentUser();
  return can(user, "manageCrmLeads");
}

/** The sources and business types already used, for the export's filter lists. */
export async function getCrmExportOptionsAction(): Promise<Result<{ sources: string[]; businessTypes: string[] }>> {
  if (!(await requireManager())) return { error: "Only CRM managers can export leads." };
  const [s, b] = await Promise.all([
    prisma.crmLead.findMany({ where: { source: { not: null } }, distinct: ["source"], select: { source: true }, orderBy: { source: "asc" } }),
    prisma.crmLead.findMany({ distinct: ["businessType"], select: { businessType: true }, orderBy: { businessType: "asc" } }),
  ]);
  return {
    sources: s.map((x) => (x.source ?? "").trim()).filter(Boolean),
    businessTypes: b.map((x) => x.businessType.trim()).filter(Boolean),
  };
}

/** Every lead (or the filtered ones), oldest received first. */
export async function exportCrmLeadsAction(f: CrmExportFilter): Promise<Result<{ rows: CrmExportRow[] }>> {
  if (!(await requireManager())) return { error: "Only CRM managers can export leads." };
  const where: Record<string, unknown> = {};
  if (f?.mode === "filtered") {
    const from = f.from ? parseDateOnly(f.from) : null;
    const to = f.to ? parseDateOnly(f.to) : null;
    if ((f.from && !from) || (f.to && !to)) return { error: "Pick valid dates." };
    if (from && to && from > to) return { error: "The 'From' date is after the 'To' date." };
    if (from || to) where.receivedAt = { ...(from ? { gte: from } : {}), ...(to ? { lt: addDays(to, 1) } : {}) };
    if (f.source) where.source = String(f.source);
    if (f.businessType) where.businessType = String(f.businessType);
  }
  const leads = await prisma.crmLead.findMany({
    where,
    orderBy: [{ receivedAt: "asc" }, { createdAt: "asc" }],
    include: { assignedTo: { select: { name: true } } },
    take: 20000,
  });
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
  return {
    rows: leads.map((l) => ({
      receivedAt: l.receivedAt.toISOString().slice(0, 10),
      phone: l.phone,
      location: l.location,
      businessType: l.businessType,
      source: l.source,
      status: l.status,
      assignedTo: l.assignedTo.name,
      createdBy: l.createdBy,
      // Phone-seen is a moment; show the Addis date it happened on.
      seenAt: l.seenAt ? day(new Date(l.seenAt.getTime() + 3 * 3600 * 1000)) : null,
      failureNote: l.failureNote,
      saleAmount: l.saleAmount === null ? null : toNumber(l.saleAmount),
      profit: l.profit === null ? null : toNumber(l.profit),
    })),
  };
}
