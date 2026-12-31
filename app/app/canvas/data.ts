import { toNumber } from "@/lib/money";
import { emptyBudgets, type CanvasCategory, type CanvasExpenseData, type CanvasProjectData, type CanvasStatus } from "@/lib/canvas";

export function toExpense(e: {
  id: string; projectId: string; category: CanvasCategory; description: string; amount: unknown; date: Date; vatReceipt: boolean;
  receiptName: string; receiptUrl: string; receiptKind: string; aiFilled: boolean; createdBy: string; createdAt: Date;
}): CanvasExpenseData {
  return {
    id: e.id,
    projectId: e.projectId,
    category: e.category,
    description: e.description,
    amount: toNumber(e.amount),
    date: e.date.toISOString().slice(0, 10),
    vatReceipt: e.vatReceipt,
    receipt: e.receiptUrl ? { name: e.receiptName, url: e.receiptUrl, kind: e.receiptKind } : null,
    aiFilled: e.aiFilled,
    createdBy: e.createdBy,
    createdAt: e.createdAt.getTime(),
  };
}

export function toProject(p: {
  id: string; name: string; client: string | null; location: string | null; startDate: Date | null; status: CanvasStatus; notes: string | null;
  createdBy: string; budgets: { category: CanvasCategory; amount: unknown }[];
}): CanvasProjectData {
  const budgets = emptyBudgets();
  for (const b of p.budgets) budgets[b.category] = toNumber(b.amount);
  return {
    id: p.id,
    name: p.name,
    client: p.client,
    location: p.location,
    startDate: p.startDate ? p.startDate.toISOString().slice(0, 10) : null,
    status: p.status,
    notes: p.notes,
    budgets,
    createdBy: p.createdBy,
  };
}
