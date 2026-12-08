"use client";

import { useState } from "react";
import { Bot, Copy, ShieldCheck } from "lucide-react";
import { createAiTokenAction, revokeAiTokenAction } from "./aiTokenActions";

export interface AiTokenRow {
  id: string;
  name: string;
  userName: string;
  allowAttendance: boolean;
  created: string;
  createdBy: string;
  expires: string;
  lastUsed: string | null;
  status: "Active" | "Expired" | "Revoked";
}
export interface AiCallRow {
  id: string;
  when: string;
  token: string;
  tool: string;
  ok: boolean;
  note: string | null;
}

/** Admin-only: read-only AI agent tokens for the Hadar ERP MCP connection. */
export function AiTokensPanel({ tokens, calls, users, origin }: { tokens: AiTokenRow[]; calls: AiCallRow[]; users: { id: string; name: string }[]; origin: string }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [userId, setUserId] = useState(users[0]?.id ?? "");
  const [days, setDays] = useState(90);
  const [attendance, setAttendance] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (label: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied(null), 1500); } catch { /* ignore */ }
  };
  const url = created ? `${origin}/api/mcp/t/${created}` : "";

  return (
    <section className="card ai-tokens">
      <div className="ai-head">
        <span className="ai-icon"><Bot size={18} /></span>
        <div>
          <h2>AI agent connection (MCP)</h2>
          <p className="label" style={{ margin: 0 }}>
            <ShieldCheck size={13} style={{ verticalAlign: -2 }} /> Read-only: agents can see data the token&apos;s user can see, and can never create, change or delete anything.
          </p>
        </div>
      </div>

      {created ? (
        <div className="ai-created">
          <b>Token created — copy it now, it won&apos;t be shown again.</b>
          <label>Connector URL (for Claude → Settings → Connectors → Add custom connector)</label>
          <div className="ai-copy"><code>{url}</code><button type="button" className="btn btn-sm" onClick={() => copy("url", url)}><Copy size={13} /> {copied === "url" ? "Copied" : "Copy"}</button></div>
          <label>Or the token alone (for apps that send an Authorization: Bearer header to {origin}/api/mcp)</label>
          <div className="ai-copy"><code>{created}</code><button type="button" className="btn btn-sm" onClick={() => copy("tok", created)}><Copy size={13} /> {copied === "tok" ? "Copied" : "Copy"}</button></div>
          <p className="label" style={{ margin: 0 }}>Treat the URL like a password: anyone with it can read what this user can see, until you revoke it.</p>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => { setCreated(null); setOpen(false); setName(""); }}>Done</button>
        </div>
      ) : open ? (
        <div className="ai-form">
          <label>Name<input className="input" value={name} maxLength={60} placeholder="e.g. Bereket's Claude" onChange={(e) => setName(e.target.value)} /></label>
          <label>Acts as user (sees what they can see)
            <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </label>
          <label>Expires after
            <select className="input" value={days} onChange={(e) => setDays(Number(e.target.value))}>
              <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option>
            </select>
          </label>
          <label className="ai-check"><input type="checkbox" checked={attendance} onChange={(e) => setAttendance(e.target.checked)} /> Allow attendance reports (PulseClock)</label>
          {err && <p className="login-error" style={{ margin: 0 }}>{err}</p>}
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true); setErr(null);
                try {
                  const r = await createAiTokenAction({ name, userId, days, allowAttendance: attendance });
                  if (r.error !== undefined) setErr(r.error); else setCreated(r.token);
                } catch { setErr("Couldn't create the token. Try again."); }
                setBusy(false);
              }}
            >
              {busy ? "Creating…" : "Create token"}
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn btn-sm" onClick={() => setOpen(true)}>New token</button>
      )}

      <div className="dtable-wrap">
        <table className="dtable">
          <thead><tr>{["Name", "Acts as", "Attendance", "Expires", "Last used", "Status", ""].map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {tokens.map((t) => (
              <tr key={t.id}>
                <td data-label="Name">{t.name}<div className="label" style={{ margin: 0 }}>by {t.createdBy}, {t.created}</div></td>
                <td data-label="Acts as">{t.userName}</td>
                <td data-label="Attendance">{t.allowAttendance ? "Allowed" : "No"}</td>
                <td data-label="Expires">{t.expires}</td>
                <td data-label="Last used">{t.lastUsed ?? "Never"}</td>
                <td data-label="Status">{t.status}</td>
                <td>
                  {t.status === "Active" && (
                    <button type="button" className="btn btn-sm btn-danger" onClick={async () => { if (confirm(`Revoke "${t.name}"? Agents using it stop working immediately.`)) await revokeAiTokenAction(t.id); }}>
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!tokens.length && <tr><td className="label" colSpan={7}>No tokens yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {calls.length > 0 && (
        <details>
          <summary className="label" style={{ cursor: "pointer" }}>Recent agent activity ({calls.length})</summary>
          <ul className="ai-calls">
            {calls.map((c) => (
              <li key={c.id}><span className="mono">{c.when}</span> · {c.token} · <b>{c.tool}</b>{c.ok ? "" : ` — refused: ${c.note ?? "error"}`}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
