"use client";

import { ETH_MONTHS, addisToday, toEth } from "@/lib/ethiopian";
import type { CrmExportRow } from "./exportActions";

// jsPDF ships with the app (public/pricing-assets) and loads on first use.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const jspdf = () => (window as unknown as { jspdf?: { jsPDF: new (o: object) => any } }).jspdf;
function loadJsPdf(): Promise<void> {
  if (jspdf()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/pricing-assets/jspdf.umd.min.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("jsPDF did not load"));
    document.head.appendChild(s);
  });
}
async function asBase64(url: string): Promise<string | null> {
  try {
    const blob = await (await fetch(url)).blob();
    return await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(",")[1] ?? null);
      r.onerror = () => res(null);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

const ETHIOPIC = /[ሀ-᎟ⶀ-⷟꬀-꬯]/;
const STATUS_ORDER = ["Unseen", "Ongoing", "Unreachable", "Closed", "Failed"];
const pad = (n: number) => String(n).padStart(2, "0");
const gc = (iso: string) => { const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const ec = (iso: string) => { const e = toEth(iso); return `${pad(e.d)}/${pad(e.m)}/${e.y}`; };
const ecLong = (iso: string) => { const e = toEth(iso); return `${ETH_MONTHS[e.m - 1]} ${e.d}, ${e.y}`; };
const money = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface ExportLabel {
  /** e.g. "All leads" or "Received 01/11/2026 – 30/11/2026 · Source: Facebook". */
  text: string;
  /** Short form for the file name. */
  file: string;
}

/** CRM leads report: A4 landscape, summary on top, one row per lead. */
export async function downloadCrmLeadsPdf(rows: CrmExportRow[], label: ExportLabel): Promise<void> {
  await loadJsPdf();
  const doc = new (jspdf()!.jsPDF)({ unit: "mm", format: "a4", orientation: "landscape" });

  // Amharic needs its own font; load it only when the data has some.
  const needsEthiopic = rows.some((r) => [r.location, r.businessType, r.source, r.failureNote, r.assignedTo, r.createdBy].some((v) => v && ETHIOPIC.test(v)));
  let ethFont = false;
  if (needsEthiopic) {
    const b64 = await asBase64("/fonts/NotoSansEthiopic-Regular.ttf");
    if (b64) {
      doc.addFileToVFS("NotoSansEthiopic.ttf", b64);
      doc.addFont("NotoSansEthiopic.ttf", "NotoEth", "normal");
      ethFont = true;
    }
  }
  const logo = await asBase64("/brand/hadar-mark.png");

  const W = 297, H = 210, M = 10, CR = [196, 22, 67], INK = [23, 18, 26], GR = [94, 85, 96], GREEN = [22, 122, 80];
  const fontFor = (t: string, bold = false) => {
    if (ethFont && ETHIOPIC.test(t)) doc.setFont("NotoEth", "normal");
    else doc.setFont("helvetica", bold ? "bold" : "normal");
  };
  const clean = (t: string) => (ethFont ? t : t.replace(/[^\x00-\xFF–—‘’“”…]/g, "?"));
  const tx = (t: string, x: number, y: number, o?: object, bold = false) => { fontFor(t, bold); doc.text(clean(t), x, y, o); };

  const today = addisToday();
  const header = () => {
    if (logo) doc.addImage(`data:image/png;base64,${logo}`, "PNG", M, 8, 13, 12.8);
    doc.setTextColor(...CR); doc.setFontSize(13); tx("HADAR TRADING PLC", M + 16, 13, undefined, true);
    doc.setFontSize(8); doc.setTextColor(...GR); tx("Hayahulet, Bata Complex Building, 2nd Floor, Addis Ababa", M + 16, 18);
    doc.setTextColor(...CR); doc.setFontSize(15); tx("CRM LEADS REPORT", W - M, 13, { align: "right" }, true);
    doc.setFontSize(8); doc.setTextColor(...GR);
    tx(label.text, W - M, 18, { align: "right" });
    doc.setDrawColor(...CR); doc.setLineWidth(0.7); doc.line(M, 23, W - M, 23);
  };
  header();

  // summary
  const counts: Record<string, number> = {};
  let sale = 0, profit = 0;
  for (const r of rows) {
    counts[r.status] = (counts[r.status] ?? 0) + 1;
    sale += r.saleAmount ?? 0;
    profit += r.profit ?? 0;
  }
  const boxes: [string, string, number[]][] = [
    ["Total leads", String(rows.length), INK],
    ...STATUS_ORDER.map((s) => [s, String(counts[s] ?? 0), s === "Closed" ? GREEN : s === "Failed" ? CR : INK] as [string, string, number[]]),
    ["Total sales", money(sale), GREEN],
    ["Total profit", money(profit), GREEN],
  ];
  const bw = (W - 2 * M - (boxes.length - 1) * 2.5) / boxes.length;
  boxes.forEach(([l, v, c], i) => {
    const x = M + i * (bw + 2.5);
    doc.setFillColor(247, 241, 242); doc.roundedRect(x, 27, bw, 13, 1.8, 1.8, "F");
    doc.setFontSize(6.5); doc.setTextColor(...GR); tx(l.toUpperCase(), x + 2.5, 31.5);
    doc.setFontSize(10.5); doc.setTextColor(...c); tx(v, x + 2.5, 37.5, undefined, true);
  });

  // table
  const cols: { h: string; w: number; r?: boolean }[] = [
    { h: "#", w: 7 }, { h: "Received", w: 19 }, { h: "Phone", w: 22 }, { h: "Location", w: 26 }, { h: "Business type", w: 22 },
    { h: "Source", w: 20 }, { h: "Status", w: 17 }, { h: "Assigned rep", w: 20 }, { h: "Registered by", w: 18 }, { h: "Phone seen", w: 16 },
    { h: "Sale amount", w: 19, r: true }, { h: "Profit", w: 17, r: true }, { h: "Failure reason", w: 0 },
  ];
  cols[cols.length - 1].w = W - 2 * M - cols.reduce((a, c) => a + c.w, 0);
  const xs: number[] = [];
  cols.reduce((x, c) => { xs.push(x); return x + c.w; }, M);
  let y = 44;
  const head = () => {
    doc.setFillColor(...CR); doc.rect(M, y, W - 2 * M, 6.5, "F");
    doc.setFontSize(7); doc.setTextColor(255, 255, 255);
    cols.forEach((c, i) => tx(c.h, c.r ? xs[i] + c.w - 1.5 : xs[i] + 1.5, y + 4.3, c.r ? { align: "right" } : undefined, true));
    y += 6.5;
  };
  head();
  const LINE = 3.1;
  rows.forEach((r, n) => {
    const cells: (string | string[])[] = [
      String(n + 1), [gc(r.receivedAt), ec(r.receivedAt)], r.phone, r.location, r.businessType, r.source ?? "", r.status,
      r.assignedTo, r.createdBy ?? "", r.seenAt ? [gc(r.seenAt), ec(r.seenAt)] : "",
      r.saleAmount !== null ? money(r.saleAmount) : "", r.profit !== null ? money(r.profit) : "", r.failureNote ?? "",
    ];
    doc.setFontSize(7);
    const wrapped = cells.map((c, i) => {
      if (Array.isArray(c)) return c;
      fontFor(c);
      return (doc.splitTextToSize(clean(c), cols[i].w - 3) as string[]).slice(0, 4);
    });
    const h = Math.max(...wrapped.map((l) => l.length)) * LINE + 2.6;
    if (y + h > H - 12) { doc.addPage(); header(); y = 27; head(); }
    if (n % 2) { doc.setFillColor(251, 247, 248); doc.rect(M, y, W - 2 * M, h, "F"); }
    wrapped.forEach((lines, i) => {
      const c = cols[i];
      lines.forEach((ln, j) => {
        doc.setTextColor(...(i === 6 && r.status === "Closed" ? GREEN : i === 6 && r.status === "Failed" ? CR : (i === 1 || i === 9) && j === 1 ? GR : INK));
        fontFor(ln);
        doc.text(ln, c.r ? xs[i] + c.w - 1.5 : xs[i] + 1.5, y + 3.6 + j * LINE, c.r ? { align: "right" } : undefined);
      });
    });
    doc.setDrawColor(236, 228, 230); doc.setLineWidth(0.15); doc.line(M, y + h, W - M, y + h);
    y += h;
  });
  if (!rows.length) { doc.setFontSize(9); doc.setTextColor(...GR); tx("No leads match this export.", M + 2, y + 6); }
  else {
    // totals row
    if (y + 7 > H - 12) { doc.addPage(); header(); y = 27; head(); }
    doc.setFillColor(247, 241, 242); doc.rect(M, y, W - 2 * M, 6.5, "F");
    doc.setDrawColor(...CR); doc.setLineWidth(0.4); doc.line(M, y, W - M, y);
    doc.setFontSize(7.5); doc.setTextColor(...INK);
    tx(`Totals · ${rows.length} lead${rows.length === 1 ? "" : "s"}`, M + 1.5, y + 4.3, undefined, true);
    tx(money(sale), xs[10] + cols[10].w - 1.5, y + 4.3, { align: "right" }, true);
    tx(money(profit), xs[11] + cols[11].w - 1.5, y + 4.3, { align: "right" }, true);
  }

  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i); doc.setFontSize(7); doc.setTextColor(...GR);
    tx(`Generated ${gc(today)} (${ecLong(today)})`, M, H - 5);
    tx(`Page ${i} of ${n}`, W - M, H - 5, { align: "right" });
  }
  doc.save(`Hadar-CRM-Leads_${label.file}_${today}.pdf`);
}
