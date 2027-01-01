"use client";

import { useState } from "react";
import { markPurchaseOrderPaidAction } from "./poActions";

/** Mark Paid: needs a receipt. With one already attached it is a single tap;
 * otherwise the person picks the receipt file here and it is attached and saved together. */
export function POMarkPaid({
  poId,
  hasReceipt,
  onPaid,
}: {
  poId: string;
  hasReceipt: boolean;
  onPaid: (patch: { paid: true; paidBy: string; receiptName?: string; receiptUrl?: string; receiptKind?: string }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      if (file) fd.set("receipt", file);
      const res = await markPurchaseOrderPaidAction(poId, { error: null }, fd);
      if (res.error) setError(res.error);
      else onPaid({ paid: true, paidBy: res.paidBy ?? "", ...(res.receipt ?? {}) });
    } catch {
      setError("Couldn't save. Check your connection and try again.");
    }
    setBusy(false);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      {!hasReceipt && (
        <input
          className="input"
          type="file"
          accept="image/*,.pdf"
          aria-label="Receipt for payment"
          style={{ fontSize: 11.5 }}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      )}
      <button className="btn btn-sm btn-primary" type="button" disabled={busy || (!hasReceipt && !file)} onClick={submit}>
        {busy ? "Saving…" : hasReceipt ? "Mark Paid" : "Attach receipt & mark Paid"}
      </button>
      {error && <span className="login-error" style={{ margin: 0 }}>{error}</span>}
    </div>
  );
}
