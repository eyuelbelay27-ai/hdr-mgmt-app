"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { ethLong } from "@/lib/ethiopian";
import { exportCrmLeadsAction, getCrmExportOptionsAction, type CrmExportFilter } from "./exportActions";
import { downloadCrmLeadsPdf } from "./exportPdf";

const gc = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);

/** Managers only: download every lead, or a filtered set, as a PDF report. */
export function ExportLeadsPanel() {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"all" | "filtered">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [source, setSource] = useState("");
  const [businessType, setBusinessType] = useState("");
  const [opts, setOpts] = useState<{ sources: string[]; businessTypes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function show() {
    setOpen(true);
    setMsg(null);
    if (!opts) {
      try {
        const r = await getCrmExportOptionsAction();
        if (r.error !== undefined) setMsg({ ok: false, text: r.error }); else setOpts(r);
      } catch { setMsg({ ok: false, text: "Couldn't load the filter lists. Check your connection." }); }
    }
  }

  async function download() {
    setMsg(null);
    const f: CrmExportFilter = { mode, from, to, source, businessType };
    if (mode === "filtered" && !from && !to && !source && !businessType) {
      return setMsg({ ok: false, text: "Choose at least one filter, or pick All leads." });
    }
    setBusy(true);
    try {
      const r = await exportCrmLeadsAction(f);
      if (r.error !== undefined) { setMsg({ ok: false, text: r.error }); setBusy(false); return; }
      const parts: string[] = [];
      const fileParts: string[] = [];
      if (mode === "all") { parts.push("All leads, from the first to today"); fileParts.push("All"); }
      else {
        if (from || to) { parts.push(`Received ${from ? gc(from) : "start"} – ${to ? gc(to) : "today"}`); fileParts.push(`${from || "start"}_to_${to || "today"}`); }
        if (source) { parts.push(`Source: ${source}`); fileParts.push(slug(source)); }
        if (businessType) { parts.push(`Business type: ${businessType}`); fileParts.push(slug(businessType)); }
      }
      await downloadCrmLeadsPdf(r.rows, { text: parts.join(" · "), file: fileParts.filter(Boolean).join("_") || "Filtered" });
      setMsg({ ok: true, text: `PDF downloaded · ${r.rows.length} lead${r.rows.length === 1 ? "" : "s"}.` });
    } catch {
      setMsg({ ok: false, text: "Couldn't create the PDF. Try again." });
    }
    setBusy(false);
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-sm" onClick={show}>
        <FileDown size={14} strokeWidth={2} /> Export PDF
      </button>
    );
  }

  return (
    <div className="card crm-export">
      <div className="crm-export-head">
        <b>Export leads as PDF</b>
        <span className="label" style={{ margin: 0 }}>Includes phone numbers, sale amounts and profit.</span>
      </div>
      <div className="vat-radio crm-export-mode">
        <label><input type="radio" name="crmExportMode" checked={mode === "all"} onChange={() => setMode("all")} /><span>All leads</span></label>
        <label><input type="radio" name="crmExportMode" checked={mode === "filtered"} onChange={() => setMode("filtered")} /><span>With a filter</span></label>
      </div>
      {mode === "filtered" && (
        <div className="crm-export-grid">
          <label>
            <span className="label">Received from</span>
            <input className="input" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            {from && <small className="label">{ethLong(from)}</small>}
          </label>
          <label>
            <span className="label">Received to</span>
            <input className="input" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            {to && <small className="label">{ethLong(to)}</small>}
          </label>
          <label>
            <span className="label">Source</span>
            <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Any source</option>
              {opts?.sources.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label>
            <span className="label">Business type</span>
            <select className="input" value={businessType} onChange={(e) => setBusinessType(e.target.value)}>
              <option value="">Any business type</option>
              {opts?.businessTypes.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
        </div>
      )}
      {msg && <p className={msg.ok ? "label" : "login-error"} style={{ margin: 0, color: msg.ok ? "var(--success)" : undefined }}>{msg.text}</p>}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={download}>
          <FileDown size={14} strokeWidth={2} /> {busy ? "Preparing…" : "Download PDF"}
        </button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>Close</button>
      </div>
    </div>
  );
}
