import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/current-user";
import { canSeePage } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import { withMigrations } from "@/lib/ensureMigrations";
import { aiReceiptConfigured } from "@/lib/canvasReceiptAi";
import { AppNav } from "../AppNav";
import { CanvasApp } from "./CanvasApp";
import { toExpense, toProject } from "./data";

export const dynamic = "force-dynamic";

export default async function CanvasPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canSeePage(user, "canvas")) {
    return (
      <div className="app-shell">
        <AppNav user={user} activePage="canvas" />
        <main className="app-main">
          <p className="label">You don&apos;t have access to Canvas.</p>
        </main>
      </div>
    );
  }

  // The Canvas tables come from a migration the host doesn't run on deploy; apply it on first visit.
  const [projects, expenses] = await withMigrations(() =>
    Promise.all([
      prisma.canvasProject.findMany({ orderBy: [{ status: "asc" }, { createdAt: "desc" }], include: { budgets: true } }),
      prisma.canvasExpense.findMany({ orderBy: [{ date: "desc" }, { createdAt: "desc" }] }),
    ]),
  );

  return (
    <div className="app-shell">
      <AppNav user={user} activePage="canvas" />
      <main className="app-main">
        <CanvasApp initialProjects={projects.map(toProject)} initialExpenses={expenses.map(toExpense)} aiAvailable={aiReceiptConfigured()} />
      </main>
    </div>
  );
}
