"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Camera, ChevronRight, Palette, Pencil, Plus, Receipt, Sparkles } from "lucide-react";
import { addisToday } from "@/lib/ethiopian";
import {
  CATEGORIES, categoryLabel, emptyBudgets, ethStr, gregStr, money, projectSummary,
  type CanvasCategory, type CanvasExpenseData, type CanvasProjectData, type CanvasStatus, type CategoryLine,
} from "@/lib/canvas";
import { Lightbox } from "../Lightbox";
import { prepareReceipt } from "../payroll/prepareReceipt";
import { EthDate, Sheet } from "./ui";
import {
  deleteExpenseAction, deleteProjectAction, readCanvasReceiptAction, saveExpenseAction, saveProjectAction, uploadCanvasReceiptAction,
} from "./actions";

type ProjectSheet = { id: string | null } | null;
type ExpenseSheet = { id: string | null } | null;
const num = (s: string) => parseFloat(s.replace(/,/g, "")) || 0;

export function CanvasApp({ initialProjects, initialExpenses, aiAvailable }: { initialProjects: CanvasProjectData[]; initialExpenses: CanvasExpenseData[]; aiAvailable: boolean }) {
  const today = addisToday();
  const [projects, setProjects] = useState(initialProjects);
  const [expenses, setExpenses] = useState(initialExpenses);
  const [openId, setOpenId] = useState<string | null>(null);
  const [pSheet, setPSheet] = useState<ProjectSheet>(null);
  const [eSheet, setESheet] = useState<ExpenseSheet>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [catFilter, setCatFilter] = useState<CanvasCategory | "all">("all");

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const byProject = useMemo(() => {
    const m = new Map<string, CanvasExpenseData[]>();
    for (const e of expenses) m.set(e.projectId, [...(m.get(e.projectId) ?? []), e]);
    return m;
  }, [expenses]);

  const project = openId ? projects.find((p) => p.id === openId) ?? null : null;

  function Bar({ line }: { line: CategoryLine }) {
    const w = line.pct === null ? 0 : Math.min(100, line.pct * 100);
    return <div className={`cv-bar ${line.state}`}><i style={{ width: `${w}%` }} /></div>;
  }

  // ---------------- project list ----------------
  function ListView() {
    return (
      <>
        <button type="button" className="cv-big" onClick={() => setPSheet({ id: null })}><Plus size={20} /> New project</button>
        {!projects.length ? (
          <div className="cv-empty">
            <Palette size={30} />
            <h2>No projects yet</h2>
            <p>Add an interior design project, then record each expense with its receipt.</p>
          </div>
        ) : (
          <div className="cv-cards">
            {projects.map((p) => {
              const s = projectSummary(p, byProject.get(p.id) ?? []);
              const state = s.pct === null ? "none" : s.pct > 1 ? "over" : s.pct >= 0.8 ? "warn" : "ok";
              return (
                <button key={p.id} type="button" className="card cv-card" onClick={() => { setOpenId(p.id); setCatFilter("all"); window.scrollTo({ top: 0 }); }}>
                  <div className="cv-cardtop">
                    <div>
                      <b>{p.name}</b>
                      <span>{[p.client, p.location].filter(Boolean).join(" · ") || "No client yet"}</span>
                    </div>
                    <em className={`cv-status ${p.status}`}>{p.status}</em>
                  </div>
                  <div className="cv-nums">
                    <div><small>Spent</small><b>{money(s.spent)}</b></div>
                    <div><small>Budget</small><b>{s.budget ? money(s.budget) : "—"}</b></div>
                  </div>
                  <div className={`cv-bar ${state}`}><i style={{ width: `${s.pct === null ? 0 : Math.min(100, s.pct * 100)}%` }} /></div>
                  <span className="cv-go">{(byProject.get(p.id) ?? []).length} expenses <ChevronRight size={15} /></span>
                </button>
              );
            })}
          </div>
        )}
      </>
    );
  }

  // ---------------- one project ----------------
  function ProjectView({ p }: { p: CanvasProjectData }) {
    const mine = (byProject.get(p.id) ?? []).slice().sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : a.date < b.date ? 1 : -1));
    const s = projectSummary(p, mine);
    const list = mine.filter((e) => catFilter === "all" || e.category === catFilter);
    const days: { date: string; items: CanvasExpenseData[] }[] = [];
    for (const e of list) {
      const last = days[days.length - 1];
      if (last && last.date === e.date) last.items.push(e); else days.push({ date: e.date, items: [e] });
    }
    return (
      <>
        <button type="button" className="cv-back" onClick={() => setOpenId(null)}><ArrowLeft size={16} /> All projects</button>
        <section className="cv-hero">
          <div className="cv-herotop">
            <div>
              <h2>{p.name}</h2>
              <span>{[p.client, p.location].filter(Boolean).join(" · ") || "—"}{p.startDate ? ` · started ${ethStr(p.startDate)}` : ""}</span>
            </div>
            <button type="button" className="cv-iconbtn light" aria-label="Edit project" onClick={() => setPSheet({ id: p.id })}><Pencil size={16} /></button>
          </div>
          <small>Total spent</small>
          <div className="cv-bal">{money(s.spent)}<span>ETB</span></div>
          <div className="cv-split">
            <div><small>Budget</small><b>{s.budget ? money(s.budget) : "—"}</b></div>
            <div><small>{s.remaining < 0 ? "Over budget" : "Remaining"}</small><b>{s.budget ? money(Math.abs(s.remaining)) : "—"}</b></div>
          </div>
          {s.vatSpent > 0 && <p className="cv-vatnote">VAT / fiscal receipts: {money(s.vatSpent)} ETB</p>}
        </section>
        {p.notes && <p className="cv-notes">{p.notes}</p>}

        <button type="button" className="cv-big" onClick={() => setESheet({ id: null })}><Plus size={20} /> Add expense</button>

        <div className="cv-lines">
          {s.lines.map((l) => (
            <button key={l.category} type="button" className={`cv-line ${l.state}`} aria-pressed={catFilter === l.category} onClick={() => setCatFilter(catFilter === l.category ? "all" : l.category)}>
              <div className="cv-linetop"><b>{categoryLabel(l.category)}</b><span>{l.budget ? `${money(l.spent)} / ${money(l.budget)}` : money(l.spent)}</span></div>
              <Bar line={l} />
              {l.state === "over" && <em>Over by {money(l.spent - l.budget)}</em>}
              {l.state === "warn" && <em>{Math.round((l.pct ?? 0) * 100)}% used</em>}
            </button>
          ))}
        </div>
        {catFilter !== "all" && <button type="button" className="cv-link" onClick={() => setCatFilter("all")}>Showing {categoryLabel(catFilter)} only · show all</button>}

        {!days.length ? (
          <div className="cv-empty"><Receipt size={28} /><h2>No expenses yet</h2><p>Add each expense, with its receipt photo when there is one.</p></div>
        ) : days.map((d) => (
          <div key={d.date}>
            <div className="cv-day"><b>{ethStr(d.date)}</b><span>{gregStr(d.date)}</span></div>
            <div className="card cv-list">
              {d.items.map((e) => (
                <div key={e.id} className="cv-row">
                  {e.receipt ? <Lightbox file={e.receipt} size={44} /> : <span className="cv-norec" title="No receipt">No receipt</span>}
                  <button type="button" className="cv-mid" onClick={() => setESheet({ id: e.id })}>
                    <b>{e.description}</b>
                    <span>{categoryLabel(e.category)}{e.vatReceipt ? " · " : ""}{e.vatReceipt && <i className="cv-vat">VAT</i>} · {e.createdBy}</span>
                  </button>
                  <div className="cv-amt">{money(e.amount)}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </>
    );
  }

  return (
    <div className="cv">
      <div className="cv-head">
        <h1 style={{ margin: 0 }}>Canvas</h1>
        <p className="label" style={{ margin: "4px 0 0" }}>Interior design projects · expenses with receipts · ETB</p>
      </div>
      <div className="cv-body">{project ? ProjectView({ p: project }) : ListView()}</div>

      {pSheet && (
        <ProjectSheetForm
          key={pSheet.id ?? "new"}
          project={pSheet.id ? projects.find((p) => p.id === pSheet.id) : undefined}
          expenseCount={pSheet.id ? (byProject.get(pSheet.id) ?? []).length : 0}
          today={today}
          onClose={() => setPSheet(null)}
          onSaved={(p, wasNew) => {
            setProjects((prev) => (prev.some((x) => x.id === p.id) ? prev.map((x) => (x.id === p.id ? p : x)) : [p, ...prev]));
            setPSheet(null);
            if (wasNew) setOpenId(p.id);
            setToast(wasNew ? "Project added" : "Project saved");
          }}
          onDeleted={(id) => { setProjects((prev) => prev.filter((x) => x.id !== id)); setPSheet(null); setOpenId(null); setToast("Project deleted"); }}
        />
      )}
      {eSheet && project && (
        <ExpenseSheetForm
          key={eSheet.id ?? "new"}
          project={project}
          expense={eSheet.id ? expenses.find((e) => e.id === eSheet.id) : undefined}
          today={today}
          aiAvailable={aiAvailable}
          onClose={() => setESheet(null)}
          onSaved={(e, wasNew) => {
            setExpenses((prev) => (prev.some((x) => x.id === e.id) ? prev.map((x) => (x.id === e.id ? e : x)) : [e, ...prev]));
            setESheet(null);
            setToast(wasNew ? "Expense recorded" : "Expense updated");
          }}
          onDeleted={(id) => { setExpenses((prev) => prev.filter((x) => x.id !== id)); setESheet(null); setToast("Expense deleted"); }}
        />
      )}
      {toast && <div className="cv-toast" role="status">{toast}</div>}
    </div>
  );
}

// ---------------- project form ----------------
function ProjectSheetForm({ project, expenseCount, today, onClose, onSaved, onDeleted }: {
  project?: CanvasProjectData; expenseCount: number; today: string; onClose: () => void;
  onSaved: (p: CanvasProjectData, wasNew: boolean) => void; onDeleted: (id: string) => void;
}) {
  const [name, setName] = useState(project?.name ?? "");
  const [client, setClient] = useState(project?.client ?? "");
  const [location, setLocation] = useState(project?.location ?? "");
  const [startDate, setStartDate] = useState(project?.startDate ?? today);
  const [hasStart, setHasStart] = useState(project ? !!project.startDate : true);
  const [status, setStatus] = useState<CanvasStatus>(project?.status ?? "Active");
  const [notes, setNotes] = useState(project?.notes ?? "");
  const [budgets, setBudgets] = useState<Record<CanvasCategory, string>>(() => {
    const b = project?.budgets ?? emptyBudgets();
    return Object.fromEntries(CATEGORIES.map(({ k }) => [k, b[k] ? String(b[k]) : ""])) as Record<CanvasCategory, string>;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);

  async function save() {
    setBusy(true); setErr("");
    try {
      const res = await saveProjectAction(project?.id ?? null, {
        name, client, location, startDate: hasStart ? startDate : "", status, notes,
        budgets: Object.fromEntries(CATEGORIES.map(({ k }) => [k, num(budgets[k])])) as Record<CanvasCategory, number>,
      });
      if (res.error !== undefined) setErr(res.error); else onSaved(res.project, !project);
    } catch { setErr("Couldn't save. Check your connection and try again."); }
    setBusy(false);
  }

  return (
    <Sheet title={project ? "Edit project" : "New project"} onClose={onClose}>
      <label className="cv-f"><span>Project name</span><input className="input" maxLength={120} placeholder="e.g. Bole villa living room" value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="cv-two">
        <label className="cv-f"><span>Client</span><input className="input" maxLength={120} value={client} onChange={(e) => setClient(e.target.value)} /></label>
        <label className="cv-f"><span>Location</span><input className="input" maxLength={160} value={location} onChange={(e) => setLocation(e.target.value)} /></label>
      </div>
      {hasStart ? <EthDate label="Start date" value={startDate} onChange={setStartDate} /> : null}
      <button type="button" className="cv-link cv-more" onClick={() => setHasStart(!hasStart)}>{hasStart ? "No start date yet" : "+ Add a start date"}</button>
      <div className="cv-f">
        <span>Status</span>
        <div className="cv-seg" role="group" aria-label="Status">
          {(["Active", "Completed"] as const).map((s) => <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>{s}</button>)}
        </div>
      </div>
      <div className="cv-f">
        <span>Budget per category (ETB, optional)</span>
        <div className="cv-budgets">
          {CATEGORIES.map(({ k, label }) => (
            <label key={k}><em>{label}</em><input className="input" inputMode="decimal" placeholder="0" value={budgets[k]} onChange={(e) => setBudgets({ ...budgets, [k]: e.target.value })} /></label>
          ))}
        </div>
      </div>
      <label className="cv-f"><span>Notes</span><textarea className="input" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      {project && <p className="label" style={{ margin: "0 0 12px" }}>Created by {project.createdBy}</p>}
      {err && <p className="login-error">{err}</p>}
      <div className="cv-sactions">
        {project && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={async () => {
            if (expenseCount > 0) { setErr(`This project has ${expenseCount} expense${expenseCount === 1 ? "" : "s"}. Delete them first, or mark the project Completed.`); return; }
            if (!armed) return setArmed(true);
            setBusy(true);
            try {
              const res = await deleteProjectAction(project.id);
              if (res.error !== undefined) setErr(res.error); else onDeleted(project.id);
            } catch { setErr("Couldn't delete. Check your connection and try again."); }
            setBusy(false);
          }}>{armed ? "Tap again to delete" : "Delete"}</button>
        )}
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : project ? "Save changes" : "Add project"}</button>
      </div>
    </Sheet>
  );
}

// ---------------- expense form ----------------
function ExpenseSheetForm({ project, expense, today, aiAvailable, onClose, onSaved, onDeleted }: {
  project: CanvasProjectData; expense?: CanvasExpenseData; today: string; aiAvailable: boolean; onClose: () => void;
  onSaved: (e: CanvasExpenseData, wasNew: boolean) => void; onDeleted: (id: string) => void;
}) {
  const [category, setCategory] = useState<CanvasCategory>(expense?.category ?? "Materials");
  const [description, setDescription] = useState(expense?.description ?? "");
  const [amount, setAmount] = useState(expense ? String(expense.amount) : "");
  const [date, setDate] = useState(expense?.date ?? today);
  const [vat, setVat] = useState(expense?.vatReceipt ?? false);
  const [receipt, setReceipt] = useState<{ name: string; url: string; kind: string } | null>(expense?.receipt ?? null);
  const [aiFilled, setAiFilled] = useState(expense?.aiFilled ?? false);
  const [flags, setFlags] = useState<Set<string>>(new Set());
  const [upBusy, setUpBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiNote, setAiNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [armed, setArmed] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function pick(f: File | undefined) {
    if (!f) return;
    setErr(""); setUpBusy(true); setAiNote("");
    try {
      const prep = await prepareReceipt(f);
      if ("error" in prep) { setErr(prep.error); return; }
      const fd = new FormData();
      fd.set("file", prep.file);
      const res = await uploadCanvasReceiptAction(fd);
      if (res.error !== undefined) setErr(res.error); else setReceipt(res.file);
    } catch { setErr("Couldn't upload the file. Check your connection and try again."); }
    finally { setUpBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  }

  async function aiRead() {
    if (!receipt) return;
    setAiBusy(true); setErr(""); setAiNote("");
    try {
      const res = await readCanvasReceiptAction(receipt);
      if (res.error !== undefined) { setAiNote(res.error); return; }
      const s = res.suggestion;
      const touched = new Set<string>();
      if (s.amount !== null) { setAmount(String(s.amount)); touched.add("amount"); }
      if (s.date) { setDate(s.date); touched.add("date"); }
      if (s.description) { setDescription(s.description); touched.add("description"); }
      setCategory(s.category); touched.add("category");
      if (s.vatReceipt) { setVat(true); touched.add("vat"); }
      setFlags(touched); setAiFilled(true);
      setAiNote(`Filled in from the receipt${s.dateRead ? ` (date read as ${s.dateRead === "ethiopian" ? "Ethiopian" : "Gregorian"})` : ""}${s.payee ? ` · ${s.payee}` : ""}. Please check the highlighted fields before saving.`);
    } catch { setAiNote("Couldn't read the receipt. Fill the fields in by hand."); }
    finally { setAiBusy(false); }
  }

  async function save() {
    setBusy(true); setErr("");
    try {
      const res = await saveExpenseAction(expense?.id ?? null, project.id, { category, description, amount: num(amount), date, vatReceipt: vat, receipt, aiFilled });
      if (res.error !== undefined) setErr(res.error); else onSaved(res.expense, !expense);
    } catch { setErr("Couldn't save. Check your connection and try again."); }
    setBusy(false);
  }
  const ai = (k: string) => (flags.has(k) ? " cv-ai" : "");

  return (
    <Sheet title={expense ? "Edit expense" : `Add expense · ${project.name}`} onClose={onClose}>
      <div className="cv-f">
        <span>Receipt (optional)</span>
        <input ref={fileRef} type="file" accept="image/*,application/pdf" capture={undefined} hidden onChange={(e) => pick(e.target.files?.[0])} />
        {receipt ? (
          <div className="cv-rec">
            <Lightbox file={receipt} size={64} />
            <button type="button" className="btn btn-sm" disabled={upBusy} onClick={() => fileRef.current?.click()}>{upBusy ? "Uploading…" : "Replace"}</button>
            <button type="button" className="btn btn-sm" disabled={upBusy} onClick={() => { setReceipt(null); setAiNote(""); }}>Remove</button>
          </div>
        ) : (
          <button type="button" className="cv-pick" disabled={upBusy} onClick={() => fileRef.current?.click()}><Camera size={20} /> {upBusy ? "Uploading…" : "Add receipt photo (if there is one)"}</button>
        )}
        <em>Paid in cash with no receipt? Leave it empty. For labor, a photo of the signed payment sheet is best.</em>
        {receipt && aiAvailable && (
          <button type="button" className="btn cv-aibtn" disabled={aiBusy} onClick={aiRead}><Sparkles size={15} /> {aiBusy ? "Reading…" : "Fill from receipt (AI)"}</button>
        )}
        {aiNote && <p className="cv-ainote">{aiNote}</p>}
      </div>
      <div className={`cv-f${ai("category")}`}>
        <span>Category</span>
        <div className="cv-chips">
          {CATEGORIES.map(({ k, label }) => <button key={k} type="button" className="cv-chip" aria-pressed={category === k} onClick={() => setCategory(k)}>{label}</button>)}
        </div>
        <em>{CATEGORIES.find((c) => c.k === category)?.hint}</em>
      </div>
      <label className={`cv-f${ai("description")}`}>
        <span>Description</span>
        <input className="input" maxLength={300} placeholder={category === "Labor" ? "e.g. Carpenter, 3 days" : category === "Other" ? "What is this expense for?" : "e.g. 12 sheets MDF 18mm"} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className={`cv-f${ai("amount")}`}>
        <span>Amount (ETB)</span>
        <input className="input cv-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <EthDate value={date} onChange={setDate} flag={flags.has("date")} />
      <label className={`cv-check${ai("vat")}`}>
        <input type="checkbox" checked={vat} onChange={(e) => setVat(e.target.checked)} />
        <span>VAT / fiscal receipt</span>
      </label>
      {expense && <p className="label" style={{ margin: "0 0 12px" }}>Recorded by {expense.createdBy}{expense.aiFilled ? " · filled by AI, checked by a person" : ""}</p>}
      {err && <p className="login-error">{err}</p>}
      <div className="cv-sactions">
        {expense && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={async () => {
            if (!armed) return setArmed(true);
            setBusy(true);
            try {
              const res = await deleteExpenseAction(expense.id);
              if (res.error !== undefined) setErr(res.error); else onDeleted(expense.id);
            } catch { setErr("Couldn't delete. Check your connection and try again."); }
            setBusy(false);
          }}>{armed ? "Tap again to delete" : "Delete"}</button>
        )}
        <button type="button" className="btn btn-primary" disabled={busy || upBusy} onClick={save}>{busy ? "Saving…" : expense ? "Save changes" : "Record expense"}</button>
      </div>
    </Sheet>
  );
}
