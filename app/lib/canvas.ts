/**
 * Canvas: expenses of interior design projects, with a budget per category.
 * Standalone — it shares nothing with Jobs, Payroll or any other module.
 */
import { ETH_MONTHS, ethMonthLength, fromEth, toEth } from "@/lib/ethiopian";

export type CanvasCategory = "Labor" | "Materials" | "Transport" | "Furniture" | "Other";
export type CanvasStatus = "Active" | "Completed";

export const CATEGORIES: { k: CanvasCategory; label: string; hint: string }[] = [
  { k: "Labor", label: "Labor (workers)", hint: "Wages for carpenters, painters, installers…" },
  { k: "Materials", label: "Materials / items", hint: "Wood, paint, tiles, lighting…" },
  { k: "Transport", label: "Transport", hint: "Delivery, fuel, loading…" },
  { k: "Furniture", label: "Furniture & fittings", hint: "Furniture, curtains, decor…" },
  { k: "Other", label: "Other", hint: "Anything else — say what it is in the description" },
];
export const categoryLabel = (k: CanvasCategory) => CATEGORIES.find((c) => c.k === k)?.label ?? k;
export const isCategory = (v: unknown): v is CanvasCategory => CATEGORIES.some((c) => c.k === v);

export interface CanvasExpenseData {
  id: string;
  projectId: string;
  category: CanvasCategory;
  description: string;
  amount: number;
  date: string; // YYYY-MM-DD
  vatReceipt: boolean;
  /** null when it was paid in cash and there is no receipt. */
  receipt: { name: string; url: string; kind: string } | null;
  aiFilled: boolean;
  createdBy: string;
  createdAt: number;
}
export interface CanvasProjectData {
  id: string;
  name: string;
  client: string | null;
  location: string | null;
  startDate: string | null;
  status: CanvasStatus;
  notes: string | null;
  budgets: Record<CanvasCategory, number>;
  createdBy: string;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
export const emptyBudgets = (): Record<CanvasCategory, number> => ({ Labor: 0, Materials: 0, Transport: 0, Furniture: 0, Other: 0 });

export interface CategoryLine {
  category: CanvasCategory;
  budget: number;
  spent: number;
  count: number;
  /** spent ÷ budget, null when no budget is set. */
  pct: number | null;
  state: "none" | "ok" | "warn" | "over";
}
/** Budget vs spent per category, plus the project totals. */
export function projectSummary(p: Pick<CanvasProjectData, "budgets">, expenses: CanvasExpenseData[]) {
  const lines: CategoryLine[] = CATEGORIES.map(({ k }) => {
    const mine = expenses.filter((e) => e.category === k);
    const spent = r2(mine.reduce((s, e) => s + e.amount, 0));
    const budget = p.budgets[k] ?? 0;
    const pct = budget > 0 ? spent / budget : null;
    return { category: k, budget, spent, count: mine.length, pct, state: pct === null ? "none" : pct > 1 ? "over" : pct >= 0.8 ? "warn" : "ok" };
  });
  const budget = r2(lines.reduce((s, l) => s + l.budget, 0));
  const spent = r2(lines.reduce((s, l) => s + l.spent, 0));
  const vatSpent = r2(expenses.filter((e) => e.vatReceipt).reduce((s, e) => s + e.amount, 0));
  return { lines, budget, spent, vatSpent, remaining: r2(budget - spent), pct: budget > 0 ? spent / budget : null };
}

// ---- dates and money (own helpers) ----
const GMON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const ethStr = (iso: string) => { const e = toEth(iso); return `${ETH_MONTHS[e.m - 1]} ${e.d}, ${e.y}`; };
export const gregStr = (iso: string) => { const [y, m, d] = iso.split("-").map(Number); return `${d} ${GMON[m - 1]} ${y}`; };
export const money = (v: number) => Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const sgn = (v: number) => (v < 0 ? "−" : "") + money(v);

/**
 * A date read off a receipt. Receipts in Ethiopia may be written in either
 * calendar; when the AI says "unknown" a year near the current Ethiopian year
 * is taken as Ethiopian. Returns the Gregorian date, or null if it isn't valid.
 */
export function receiptDateToIso(raw: string | null | undefined, calendar: "gregorian" | "ethiopian" | "unknown", ecYearNow: number): { iso: string; read: "gregorian" | "ethiopian" } | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(raw ?? "").trim());
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  const ethiopian = calendar === "ethiopian" || (calendar === "unknown" && y >= ecYearNow - 4 && y <= ecYearNow + 1);
  if (ethiopian) {
    if (mo < 1 || mo > 13 || d < 1 || d > ethMonthLength(y, mo)) return null;
    return { iso: fromEth(y, mo, d), read: "ethiopian" };
  }
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return { iso: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`, read: "gregorian" };
}
