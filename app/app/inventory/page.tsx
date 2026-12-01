import { Package } from "lucide-react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/current-user";
import { prisma } from "@/lib/prisma";
import { can, canSeePage } from "@/lib/permissions";
import { getInventoryBalances } from "@/lib/calc/inventory";
import { getStockMaterials } from "@/lib/materials";
import { AppNav } from "../AppNav";
import { ActiveTabAutoScroll } from "../ActiveTabAutoScroll";
import { RecordForm } from "./RecordForm";
import { RecordFormToggle } from "./RecordFormToggle";
import { InventoryRow } from "./InventoryRow";
import { ResetInventoryControl } from "./ResetInventoryControl";
import { deleteInventoryEntryAction } from "./actions";
import { VatBadge } from "../VatBadge";

const TABS = [
  { key: "in", label: "Stock In" },
  { key: "out", label: "Stock Out" },
  { key: "transactions", label: "Inventory Transactions" },
] as const;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canSeePage(user, "inventory")) {
    return (
      <div className="app-shell">
        <AppNav user={user} activePage="inventory" />
        <main className="app-main">
          <p className="label">You don&apos;t have access to Inventory.</p>
        </main>
      </div>
    );
  }

  const sp = await searchParams;
  const activeTab = (TABS.find((t) => t.key === sp.tab)?.key ?? "transactions") as (typeof TABS)[number]["key"];
  const balances = await getInventoryBalances();
  const stockMaterials = await getStockMaterials();
  const canManage = can(user, "manageInventory");
  const canReset = can(user, "resetInventory");

  const entries = await prisma.inventoryEntry.findMany({
    where: activeTab === "in" ? { direction: "in" } : activeTab === "out" ? { direction: "out" } : {},
    orderBy: { date: "desc" },
    include: { job: true },
    take: 200,
  });

  return (
    <div className="app-shell">
      <AppNav user={user} activePage="inventory" />
      <main className="app-main">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <h1 style={{ marginTop: 0, marginBottom: 0 }}>Inventory</h1>
          {canReset && <ResetInventoryControl />}
        </div>

        <div className="dash-stats-grid" style={{ marginBottom: 20 }}>
          {balances.map((b) => (
            <div key={b.key} className="card inv-balance-card">
              <span className="inv-balance-icon"><Package size={16} strokeWidth={2} /></span>
              <div style={{ minWidth: 0 }}>
                <div className="label" style={{ marginBottom: 2 }}>{b.label}</div>
                <div className="inv-balance-value">{b.balance.toLocaleString()} {b.unit ?? ""}</div>
              </div>
            </div>
          ))}
          {balances.length === 0 && <p className="label">No stock movements recorded yet.</p>}
        </div>

        <div style={{ display: "flex", gap: 4, borderBottom: "1px solid var(--border)", overflowX: "auto" }}>
          {TABS.map((t) => (
            <a key={t.key} href={`?tab=${t.key}`} className={`tab${activeTab === t.key ? " active" : ""}`} style={{ whiteSpace: "nowrap" }}>
              {t.label}
            </a>
          ))}
        </div>
        <ActiveTabAutoScroll />

        <div style={{ marginTop: 16, display: "grid", gap: 16 }}>
          {canManage && activeTab !== "transactions" && (
            <>
              <div className="inv-desktop-table">
                <RecordForm direction={activeTab as "in" | "out"} materials={stockMaterials} />
              </div>
              <div className="inv-mobile-cards">
                <RecordFormToggle direction={activeTab as "in" | "out"} materials={stockMaterials} />
              </div>
            </>
          )}

          <div className="inv-desktop-table">
          <div className="dtable-wrap">
          <table className="dtable">
            <thead>
              <tr>
                <th>Date</th>
                <th>Direction</th>
                <th>Item</th>
                <th>Qty</th>
                <th>Unit</th>
                <th>Source</th>
                <th>Project</th>
                <th>Note</th>
                {canManage && <th>Actions</th>}
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const deletable = canManage && !e.expenseId && !e.fromPurchaseOrderId;
                return (
                  <tr key={e.id}>
                    <td data-label="Date">{e.date.toISOString().slice(0, 10)}</td>
                    <td data-label="Direction">{e.direction === "in" ? "In" : "Out"}</td>
                    <td data-label="Item">{e.itemName}</td>
                    <td className="mono" data-label="Qty">{String(e.qty)}</td>
                    <td data-label="Unit">{e.unit ?? "—"}</td>
                    <td className="label" data-label="Source">{e.source}</td>
                    <td data-label="Project">
                      {e.job ? (
                        <span style={{ display: "inline-flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}><a href={`/jobs/${e.job.id}`}>{e.job.jobNumber} — {e.job.clientName}</a><VatBadge mode={e.job.vatMode} /></span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="Note">{e.note ?? "—"}</td>
                    {canManage && (
                      <td data-label="Actions">
                        {deletable && (
                          <form action={deleteInventoryEntryAction.bind(null, e.id)}>
                            <button className="btn btn-sm btn-danger" type="submit">Delete</button>
                          </form>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}
              {entries.length === 0 && (
                <tr>
                  <td className="label" colSpan={canManage ? 9 : 8}>No entries.</td>
                </tr>
              )}
            </tbody>
          </table>
          </div>
          </div>

          <div className="inv-mobile-cards">
            {entries.map((e) => (
              <InventoryRow
                key={e.id}
                row={e}
                deletable={canManage && !e.expenseId && !e.fromPurchaseOrderId}
              />
            ))}
            {entries.length === 0 && <p className="label">No entries.</p>}
          </div>
        </div>
      </main>
    </div>
  );
}
