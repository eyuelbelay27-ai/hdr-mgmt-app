import { execFile } from "child_process";
import { promisify } from "util";
import { Prisma } from "@prisma/client";

const execFileAsync = promisify(execFile);
let running: Promise<void> | null = null;

/**
 * AletCloud starts the app with `next start` directly, so new migrations
 * aren't applied on deploy. When a query hits a table that doesn't exist
 * yet (Prisma P2021), apply pending migrations once from inside the app —
 * the same `prisma migrate deploy` the admin seed route runs — and retry.
 */
export async function withMigrations<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2021" && err.code !== "P2022") throw err;
    running ??= execFileAsync("npx", ["prisma", "migrate", "deploy"], { cwd: process.cwd(), env: process.env })
      .then(() => undefined)
      .finally(() => { running = null; });
    await running;
    return fn();
  }
}

let canvasReady = false;
let poPaidReady = false;
/**
 * Canvas's Admin menu flag and tables come from a migration. Run it the
 * first time anyone opens the dashboard after a deploy, so the menu item
 * appears without anyone running a command.
 */
export async function ensureCanvasTables(count: () => Promise<unknown>): Promise<void> {
  if (canvasReady) return;
  try {
    await withMigrations(count);
    canvasReady = true;
  } catch {
    // never block the dashboard on this
  }
}

/** Purchase order Paid/Unpaid columns come from a migration; apply it on first use after a deploy. */
export async function ensurePoPaidColumns(probe: () => Promise<unknown>): Promise<void> {
  if (poPaidReady) return;
  try {
    await withMigrations(probe);
    poPaidReady = true;
  } catch {
    // never block the page on this
  }
}
