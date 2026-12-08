import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { can, canSeePage } from "@/lib/permissions";
import { AppNav } from "../AppNav";
import { CreateUserForm } from "./CreateUserForm";
import { headers } from "next/headers";
import { AiTokensPanel } from "./AiTokensPanel";
import { withMigrations } from "@/lib/ensureMigrations";
import { setUserActiveAction } from "./actions";

const ROLE_LABEL: Record<string, string> = {
  Designer: "Designer",
  Supervisor: "Supervisor",
  Manager: "Manager",
  OwnerFinance: "Owner/Finance",
  Admin: "Admin",
};

export default async function UsersPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canSeePage(user, "users")) {
    return (
      <div className="app-shell">
        <AppNav user={user} activePage="users" />
        <main className="app-main">
          <p className="label">You don&apos;t have access to Users.</p>
        </main>
      </div>
    );
  }

  const users = await prisma.user.findMany({ orderBy: { createdAt: "asc" } });
  const canManage = can(user, "manageUsers");
  // The token tables (and the Admin's "manageAiTokens" permission) come from
  // a migration the host doesn't run on deploy; apply it on first visit.
  if (canManage) await withMigrations(() => prisma.mcpToken.count());
  const fresh = canManage ? await prisma.user.findUnique({ where: { id: user.id } }) : null;
  const canAi = can(fresh ?? user, "manageAiTokens");
  const fmt = (d: Date) => d.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Addis_Ababa" });
  const [aiTokens, aiCalls] = canAi
    ? await Promise.all([
        prisma.mcpToken.findMany({ orderBy: { createdAt: "desc" }, include: { user: { select: { name: true } } } }),
        prisma.mcpCallLog.findMany({ orderBy: { createdAt: "desc" }, take: 40, include: { token: { select: { name: true } } } }),
      ])
    : [[], []];
  const h = headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;

  return (
    <div className="app-shell">
      <AppNav user={user} activePage="users" />
      <main className="app-main">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <h1 style={{ marginTop: 0 }}>Users</h1>
          {canManage && <CreateUserForm />}
        </div>

        <div className="card dtable-wrap" style={{ marginTop: 12 }}>
        <table className="dtable">
          <thead>
            <tr>
              {["Name", "Username", "Role", "Status", ""].map((h) => (
                <th key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td data-label="Name">
                  {canManage ? <a href={`/users/${u.id}`} style={{ color: "inherit" }}>{u.name}</a> : u.name}
                </td>
                <td className="mono" data-label="Username">{u.username}</td>
                <td data-label="Role">{ROLE_LABEL[u.role]}</td>
                <td data-label="Status">{u.active ? "Active" : "Deactivated"}</td>
                <td>
                  {canManage && u.id !== user.id && (
                    <form action={setUserActiveAction.bind(null, u.id, !u.active)}>
                      <button className="btn btn-sm" type="submit">
                        {u.active ? "Deactivate" : "Activate"}
                      </button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>

        {canAi && (
          <AiTokensPanel
            origin={origin}
            users={users.filter((u) => u.active).map((u) => ({ id: u.id, name: u.name }))}
            tokens={aiTokens.map((t) => ({
              id: t.id,
              name: t.name,
              userName: t.user.name,
              allowAttendance: t.allowAttendance,
              created: fmt(t.createdAt),
              createdBy: t.createdBy,
              expires: fmt(t.expiresAt),
              lastUsed: t.lastUsedAt ? fmt(t.lastUsedAt) : null,
              status: t.revokedAt ? "Revoked" : t.expiresAt < new Date() ? "Expired" : "Active",
            }))}
            calls={aiCalls.map((c) => ({ id: c.id, when: fmt(c.createdAt), token: c.token.name, tool: c.tool, ok: c.ok, note: c.note }))}
          />
        )}

        {canManage && (
          <p className="label" style={{ marginTop: 16 }}>
            Click a user&apos;s name to edit their role, password, and full permissions.
          </p>
        )}
      </main>
    </div>
  );
}
