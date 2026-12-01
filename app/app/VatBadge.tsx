import { Receipt } from "lucide-react";

export type VatMode = "WithVat" | "NoVat";

/**
 * With VAT / No VAT tag shown on a job everywhere it's listed, so VAT jobs
 * are easy to spot. Jobs created before the question was asked have no
 * choice yet and show "VAT not set".
 */
export function VatBadge({ mode }: { mode: VatMode | null }) {
  const [label, bg, fg] =
    mode === "WithVat"
      ? ["With VAT", "var(--info-soft)", "var(--info)"]
      : mode === "NoVat"
        ? ["No VAT", "var(--border-soft)", "var(--text-dim)"]
        : ["VAT not set", "var(--warn-soft)", "var(--warn)"];
  return (
    <span className="badge vat-badge" style={{ background: bg, color: fg, gap: 4, whiteSpace: "nowrap" }} title={mode === "WithVat" ? "Sold price is before VAT; 15% VAT is added to what the client owes." : undefined}>
      <Receipt size={11} strokeWidth={2.2} />
      {label}
    </span>
  );
}
