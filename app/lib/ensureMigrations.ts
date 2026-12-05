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
    if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== "P2021") throw err;
    running ??= execFileAsync("npx", ["prisma", "migrate", "deploy"], { cwd: process.cwd(), env: process.env })
      .then(() => undefined)
      .finally(() => { running = null; });
    await running;
    return fn();
  }
}
