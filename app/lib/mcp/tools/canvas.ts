import { canSeePage } from "@/lib/permissions";
import { CATEGORIES, categoryLabel, projectSummary, type CanvasCategory, type CanvasExpenseData } from "@/lib/canvas";
import type { McpTool } from "./types";
import { LIMIT, OFFSET, both, dayAfter, gDate, int, iso, n, oneOf, str } from "./util";

const CATS = CATEGORIES.map((c) => c.k) as [CanvasCategory, ...CanvasCategory[]];
const denied = (c: { user: Parameters<typeof canSeePage>[0] }) => (canSeePage(c.user, "canvas") ? null : "This user can't see Canvas.");

// ---------------- Canvas projects: budget vs spent ----------------
export const canvasProjects: McpTool = {
  name: "canvas_projects",
  title: "Canvas projects (interior design budgets)",
  description:
    "Interior design projects from the Canvas module with client, location, status, and budget versus spent per category (Labor, Materials, Transport, Furniture, Other), the total, what is left or over budget, and how much was spent on VAT / fiscal receipts. Filter by status or project name.",
  inputSchema: {
    type: "object",
    properties: {
      status: { type: "string", enum: ["Active", "Completed"] },
      search: { type: "string", description: "Part of the project, client or location name." },
      limit: LIMIT,
      offset: OFFSET,
    },
    additionalProperties: false,
  },
  denied,
  async run({ db }, args) {
    const status = oneOf(args, "status", ["Active", "Completed"] as const);
    const search = str(args, "search", 100);
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const where = {
      ...(status ? { status } : {}),
      ...(search ? { OR: [{ name: { contains: search, mode: "insensitive" as const } }, { client: { contains: search, mode: "insensitive" as const } }, { location: { contains: search, mode: "insensitive" as const } }] } : {}),
    };
    const [total, rows] = await Promise.all([
      db.canvasProject.count({ where }),
      db.canvasProject.findMany({ where, orderBy: [{ status: "asc" }, { createdAt: "desc" }], skip: offset, take: limit, include: { budgets: true, expenses: true } }),
    ]);
    return {
      total,
      returned: rows.length,
      projects: rows.map((p) => {
        const budgets = { Labor: 0, Materials: 0, Transport: 0, Furniture: 0, Other: 0 } as Record<CanvasCategory, number>;
        for (const b of p.budgets) budgets[b.category] = n(b.amount);
        const ex: CanvasExpenseData[] = p.expenses.map((e) => ({
          id: e.id, projectId: e.projectId, category: e.category, description: e.description, amount: n(e.amount), date: iso(e.date)!, vatReceipt: e.vatReceipt,
          receipt: null, aiFilled: e.aiFilled, createdBy: e.createdBy, createdAt: e.createdAt.getTime(),
        }));
        const s = projectSummary({ budgets }, ex);
        return {
          project: p.name,
          client: p.client,
          location: p.location,
          status: p.status,
          started: both(p.startDate),
          notes: p.notes,
          budget: s.budget,
          spent: s.spent,
          remaining: s.remaining,
          overBudget: s.budget > 0 && s.spent > s.budget,
          vatReceiptsTotal: s.vatSpent,
          expenseCount: ex.length,
          categories: s.lines.map((l) => ({ category: categoryLabel(l.category), budget: l.budget, spent: l.spent, expenses: l.count, state: l.state })),
        };
      }),
    };
  },
};

// ---------------- Canvas expenses ----------------
export const canvasExpenses: McpTool = {
  name: "canvas_expenses",
  title: "Canvas expenses",
  description:
    "Expenses recorded in Canvas projects (newest first): project, category, description, amount, date, whether it is a VAT / fiscal receipt, who recorded it, and a fileId for its receipt when it has one (open it with get_file; cash expenses may have none). Filter by project, category, date range or VAT receipts. Includes totals for the filtered rows.",
  inputSchema: {
    type: "object",
    properties: {
      project: { type: "string", description: "Part of the project name." },
      category: { type: "string", enum: CATS },
      vatOnly: { type: "boolean", description: "Only VAT / fiscal receipts." },
      from: { type: "string", description: "Gregorian YYYY-MM-DD, on or after." },
      to: { type: "string", description: "Gregorian YYYY-MM-DD, on or before." },
      limit: LIMIT,
      offset: OFFSET,
    },
    additionalProperties: false,
  },
  denied,
  async run({ db }, args) {
    const project = str(args, "project", 100);
    const category = oneOf(args, "category", CATS);
    const from = gDate(args, "from");
    const to = gDate(args, "to");
    const limit = int(args, "limit", 50, 1, 200);
    const offset = int(args, "offset", 0, 0, 100000);
    const where = {
      ...(project ? { project: { name: { contains: project, mode: "insensitive" as const } } } : {}),
      ...(category ? { category } : {}),
      ...(args.vatOnly === true ? { vatReceipt: true } : {}),
      ...(from || to ? { date: { ...(from ? { gte: from } : {}), ...(to ? { lt: dayAfter(iso(to)!) } : {}) } } : {}),
    };
    const [agg, rows] = await Promise.all([
      db.canvasExpense.aggregate({ where, _sum: { amount: true }, _count: { _all: true } }),
      db.canvasExpense.findMany({ where, orderBy: [{ date: "desc" }, { createdAt: "desc" }], skip: offset, take: limit, include: { project: { select: { name: true } } } }),
    ]);
    return {
      total: agg._count._all,
      totalAmount: n(agg._sum.amount),
      returned: rows.length,
      expenses: rows.map((e) => ({
        project: e.project.name,
        category: categoryLabel(e.category),
        description: e.description,
        amount: n(e.amount),
        date: both(e.date),
        vatReceipt: e.vatReceipt,
        recordedBy: e.createdBy,
        filledByAi: e.aiFilled,
        receiptFileId: e.receiptUrl ? `canvas:${e.id}` : null,
      })),
    };
  },
};
