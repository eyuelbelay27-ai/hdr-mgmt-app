import { round2, toNumber } from "@/lib/money";

export type VatMode = "WithVat" | "NoVat";
/** VAT rate on With-VAT jobs (Ethiopian standard rate). */
export const VAT_PERCENT = 15;

/**
 * VAT on a job's sold price. The sold price is always entered before VAT;
 * a With-VAT job owes 15% on top, a No-VAT or "VAT not set" job owes none.
 */
export function vatAmount(soldPrice: unknown, vatMode: VatMode | null): number {
  return vatMode === "WithVat" ? round2(toNumber(soldPrice) * (VAT_PERCENT / 100)) : 0;
}
/** What the client must pay in total: sold price, plus VAT when it applies. */
export function amountDue(soldPrice: unknown, vatMode: VatMode | null): number {
  return round2(toNumber(soldPrice) + vatAmount(soldPrice, vatMode));
}

/**
 * Remaining Payment (Section 7.7). The max(0, ...) clamp is essential: a
 * fully-paid job must land cleanly at 0, never a negative number or a
 * stray floating-point remainder.
 */
export function remainingPayment(soldPrice: unknown, payments: { type: string; amount: unknown }[], vatMode: VatMode | null): number {
  const due = amountDue(soldPrice, vatMode);
  const advancePaid = payments.filter((p) => p.type === "Advance").reduce((s, p) => s + toNumber(p.amount), 0);
  const finalPaid = payments.filter((p) => p.type === "Final").reduce((s, p) => s + toNumber(p.amount), 0);
  return Math.max(0, round2(due - advancePaid - finalPaid));
}
