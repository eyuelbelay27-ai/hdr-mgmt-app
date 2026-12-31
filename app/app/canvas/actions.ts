"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { withMigrations } from "@/lib/ensureMigrations";
import { requireCurrentUser } from "@/lib/current-user";
import { canSeePage, PermissionError } from "@/lib/permissions";
import { getUploadedFile, isStoredUploadUrl, saveUpload } from "@/lib/storage";
import { CATEGORIES, emptyBudgets, isCategory, type CanvasCategory, type CanvasExpenseData, type CanvasProjectData, type CanvasStatus } from "@/lib/canvas";
import { readReceipt, aiReceiptConfigured, type ReceiptSuggestion } from "@/lib/canvasReceiptAi";
import { toExpense, toProject } from "./data";

type Result<T> = { error: string } | ({ error?: undefined } & T);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (s: unknown) => DATE_RE.test(String(s)) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime());
const clean = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

async function guard<T>(fn: (name: string) => Promise<Result<T>>): Promise<Result<T>> {
  try {
    const user = await requireCurrentUser();
    if (!canSeePage(user, "canvas")) throw new PermissionError("You don't have access to Canvas.");
    return await fn(user.name);
  } catch (err) {
    if (err instanceof PermissionError) return { error: err.message };
    throw err;
  }
}

export interface ProjectInput {
  name: string;
  client: string;
  location: string;
  startDate: string;
  status: CanvasStatus;
  notes: string;
  budgets: Record<CanvasCategory, number>;
}

export async function saveProjectAction(id: string | null, input: ProjectInput): Promise<Result<{ project: CanvasProjectData }>> {
  return guard<{ project: CanvasProjectData }>(async (by) => {
    const name = clean(input?.name, 120);
    if (!name) return { error: "Give the project a name." };
    if (input.startDate && !validDate(input.startDate)) return { error: "Pick a valid start date." };
    if (input.status !== "Active" && input.status !== "Completed") return { error: "Choose Active or Completed." };
    const budgets = emptyBudgets();
    for (const { k } of CATEGORIES) {
      const v = Math.round(Number(input.budgets?.[k] ?? 0) * 100) / 100;
      if (!Number.isFinite(v) || v < 0 || v > 999_999_999_999) return { error: "Budgets must be zero or more." };
      budgets[k] = v;
    }
    const data = {
      name,
      client: clean(input.client, 120) || null,
      location: clean(input.location, 160) || null,
      startDate: input.startDate ? new Date(`${input.startDate}T00:00:00.000Z`) : null,
      status: input.status,
      notes: clean(input.notes, 2000) || null,
    };
    const saved = await withMigrations(() =>
      prisma.$transaction(async (tx) => {
        const p = id
          ? await tx.canvasProject.update({ where: { id }, data })
          : await tx.canvasProject.create({ data: { ...data, createdBy: by } });
        for (const { k } of CATEGORIES) {
          await tx.canvasBudget.upsert({
            where: { projectId_category: { projectId: p.id, category: k } },
            create: { projectId: p.id, category: k, amount: budgets[k] },
            update: { amount: budgets[k] },
          });
        }
        return tx.canvasProject.findUniqueOrThrow({ where: { id: p.id }, include: { budgets: true } });
      }),
    ).catch((e: unknown) => {
      if ((e as { code?: string })?.code === "P2025") return null;
      throw e;
    });
    if (!saved) return { error: "Project not found." };
    revalidatePath("/canvas");
    return { project: toProject(saved) };
  });
}

export async function deleteProjectAction(id: string): Promise<Result<{ ok: true }>> {
  return guard<{ ok: true }>(async () => {
    const n = await prisma.canvasExpense.count({ where: { projectId: String(id) } });
    if (n > 0) return { error: `This project has ${n} expense${n === 1 ? "" : "s"}. Delete them first, or mark the project Completed.` };
    await prisma.canvasProject.deleteMany({ where: { id: String(id) } });
    revalidatePath("/canvas");
    return { ok: true };
  });
}

export interface ExpenseInput {
  category: CanvasCategory;
  description: string;
  amount: number;
  date: string;
  vatReceipt: boolean;
  receipt: { name: string; url: string; kind: string } | null;
  aiFilled: boolean;
}

export async function saveExpenseAction(id: string | null, projectId: string, input: ExpenseInput): Promise<Result<{ expense: CanvasExpenseData }>> {
  return guard<{ expense: CanvasExpenseData }>(async (by) => {
    if (!isCategory(input?.category)) return { error: "Choose a category." };
    const description = clean(input.description, 300);
    if (!description) return { error: input.category === "Other" ? "Say what this expense is for." : "Enter a description." };
    const amount = Math.round(Number(input.amount) * 100) / 100;
    if (!(amount > 0) || amount > 999_999_999_999) return { error: "Enter an amount above zero." };
    if (!validDate(input.date)) return { error: "Choose the date." };
    // The receipt is optional (cash payments may have none), but if given it must be one of our uploads.
    if (input.receipt && !isStoredUploadUrl(input.receipt.url)) return { error: "That receipt file isn't valid. Upload it again or remove it." };
    if (!(await prisma.canvasProject.findUnique({ where: { id: String(projectId) }, select: { id: true } }))) return { error: "Project not found." };
    const data = {
      category: input.category,
      description,
      amount,
      date: new Date(`${input.date}T00:00:00.000Z`),
      vatReceipt: !!input.vatReceipt,
      // empty strings mean "no receipt" (the columns are NOT NULL)
      receiptName: input.receipt ? clean(input.receipt.name, 200) || "receipt" : "",
      receiptUrl: input.receipt ? input.receipt.url : "",
      receiptKind: input.receipt ? clean(input.receipt.kind, 100) || "application/octet-stream" : "",
      aiFilled: !!input.aiFilled,
    };
    let e;
    if (id) {
      const cur = await prisma.canvasExpense.findUnique({ where: { id }, select: { projectId: true } });
      if (!cur || cur.projectId !== projectId) return { error: "Expense not found." };
      e = await prisma.canvasExpense.update({ where: { id }, data });
    } else {
      e = await prisma.canvasExpense.create({ data: { ...data, projectId, createdBy: by } });
    }
    revalidatePath("/canvas");
    return { expense: toExpense(e) };
  });
}

export async function deleteExpenseAction(id: string): Promise<Result<{ ok: true }>> {
  return guard<{ ok: true }>(async () => {
    await prisma.canvasExpense.deleteMany({ where: { id: String(id) } });
    revalidatePath("/canvas");
    return { ok: true };
  });
}

/** One receipt photo/PDF, uploaded on its own (the browser shrinks photos under 1 MB first). */
export async function uploadCanvasReceiptAction(formData: FormData): Promise<Result<{ file: { name: string; url: string; kind: string } }>> {
  return guard<{ file: { name: string; url: string; kind: string } }>(async () => {
    const f = getUploadedFile(formData, "file");
    if (!f) return { error: "Choose a file." };
    try {
      const s = await saveUpload(f);
      return { file: { name: s.name, url: s.url, kind: s.kind } };
    } catch {
      return { error: "Couldn't upload the file. Check your connection and try again." };
    }
  });
}

// A few receipts an hour per person is plenty; this also caps the cost of a stuck button.
const aiCalls = new Map<string, number[]>();

/** Asks the AI to read an uploaded receipt and returns suggestions for the form (nothing is saved). */
export async function readCanvasReceiptAction(file: { name: string; url: string; kind: string }): Promise<Result<{ suggestion: ReceiptSuggestion }>> {
  return guard<{ suggestion: ReceiptSuggestion }>(async (by) => {
    if (!aiReceiptConfigured()) return { error: "AI reading isn't set up yet. Fill the fields in by hand." };
    if (!file || !isStoredUploadUrl(file.url)) return { error: "Upload the receipt first." };
    const now = Date.now();
    const recent = (aiCalls.get(by) ?? []).filter((t) => now - t < 3_600_000);
    if (recent.length >= 40) return { error: "You've used the AI reader a lot this hour. Fill this one in by hand, or try again later." };
    aiCalls.set(by, [...recent, now]);
    const r = await readReceipt({ url: file.url, name: clean(file.name, 200), kind: clean(file.kind, 100) });
    return r.ok ? { suggestion: r.suggestion } : { error: r.error };
  });
}

/** Whether the AI reader is available (the page shows or hides its button). */
export async function canvasAiAvailable(): Promise<boolean> {
  return aiReceiptConfigured();
}
