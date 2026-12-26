import path from "path";
import { existsSync, readFileSync } from "fs";
import { spawn } from "child_process";
import { isStoredUploadUrl, readStoredUpload } from "@/lib/storage";

/**
 * Turns a stored receipt/photo/PDF into images/text that an AI (the MCP agent
 * connection, or Canvas receipt reading) can look at.
 *
 * The heavy work (decoding photos, rendering PDF pages) happens in a separate
 * short-lived worker process (scripts/render-file.mjs), never inside the app
 * itself. That keeps the app's memory flat: the worker's memory is returned to
 * the system when it exits, it is stopped if it grows past a safe limit, and a
 * file that is too heavy gets a clear message instead of restarting the app.
 *
 * Read-only by construction: the only storage call is readStoredUpload (a GET)
 * and nothing is written. It lives outside lib/mcp/tools so MCP tools keep no
 * file access; the MCP gateway calls it after the database read-only
 * transaction has finished.
 */
export interface Attach {
  url: string;
  name: string;
  kind: string | null;
  firstPage?: number;
  pages?: number;
}
export type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PDF_BYTES = 12 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 12 * 1024 * 1024;
const TIMEOUT_MS = 40_000;
/** The whole app (this process + the worker) should stay under this. */
const TOTAL_BUDGET_MB = 420;
const WORKER_CAP_MB = 300;
const MIN_WORKER_MB = 110;

const text = (t: string): Block => ({ type: "text", text: t });
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

// One file at a time: keeps memory flat on a small container.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

type Outcome = { ok: true; blocks: Block[] } | { ok: false; reason: "memory" | "timeout" | "error" };

/** Resident memory of a process in MB (Linux), or 0 when it can't be read. */
function rssMb(pid: number | undefined): number {
  if (!pid) return 0;
  try {
    const pages = Number(readFileSync(`/proc/${pid}/statm`, "utf8").split(" ")[1]);
    return (pages * 4096) / 1024 / 1024;
  } catch {
    return 0;
  }
}

function runWorker(bytes: Buffer, opts: Record<string, unknown>, capMb: number): Promise<Outcome> {
  const script = path.join(process.cwd(), "scripts", "render-file.mjs");
  if (!existsSync(script)) return Promise.resolve({ ok: false, reason: "error" });
  return new Promise((resolve) => {
    // The worker gets no environment (so no database or storage secrets).
    const child = spawn(process.execPath, ["--max-old-space-size=160", "--expose-gc", script, JSON.stringify(opts)], {
      cwd: process.cwd(),
      env: { NODE_ENV: "production" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    const out: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (o: Outcome) => {
      if (done) return;
      done = true;
      clearInterval(watch);
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(o);
    };
    const watch = setInterval(() => { if (rssMb(child.pid) > capMb) finish({ ok: false, reason: "memory" }); }, 25);
    const timer = setTimeout(() => finish({ ok: false, reason: "timeout" }), TIMEOUT_MS);
    child.stdout.on("data", (d: Buffer) => {
      size += d.length;
      if (size > MAX_OUTPUT_BYTES) return finish({ ok: false, reason: "memory" });
      out.push(d);
    });
    child.on("error", () => finish({ ok: false, reason: "error" }));
    child.on("close", (code, signal) => {
      if (done) return;
      if (signal) return finish({ ok: false, reason: "memory" }); // killed from outside (e.g. out of memory)
      try {
        const r = JSON.parse(Buffer.concat(out).toString("utf8")) as { ok: boolean; blocks?: Block[] };
        finish(r.ok && r.blocks ? { ok: true, blocks: r.blocks } : { ok: false, reason: "error" });
      } catch {
        finish({ ok: false, reason: code === 0 ? "error" : "memory" });
      }
    });
    child.stdin.on("error", () => undefined);
    child.stdin.end(bytes);
  });
}

export async function buildFileContent(att: Attach): Promise<Block[]> {
  if (!isStoredUploadUrl(att.url)) return [text("This file isn't a stored upload, so it can't be opened.")];
  const file = await readStoredUpload(att.url, MAX_FILE_BYTES);
  if (!file) return [text(`"${att.name}" couldn't be read: it is missing from storage or larger than ${mb(MAX_FILE_BYTES)}.`)];
  const isPdf = file.bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  if (isPdf && file.size > MAX_PDF_BYTES) {
    return [text(`"${att.name}" is a ${mb(file.size)} PDF, too large to open safely (limit ${mb(MAX_PDF_BYTES)}). Ask for the original photo or a smaller copy.`)];
  }
  return serial(async () => {
    const capMb = Math.min(WORKER_CAP_MB, TOTAL_BUDGET_MB - process.memoryUsage().rss / 1024 / 1024);
    if (capMb < MIN_WORKER_MB) return [text("The server is busy right now. Try opening this file again in a minute.")];
    const r = await runWorker(file.bytes, { type: isPdf ? "pdf" : "image", name: att.name.slice(0, 200), firstPage: att.firstPage, pages: att.pages }, capMb);
    if (r.ok) return r.blocks;
    const what = `"${att.name}" (${att.kind ?? "unknown type"}, ${mb(file.size)})`;
    if (r.reason === "memory") {
      return [text(`${what} is too heavy to open safely${isPdf ? " (large scanned pages). Ask for one page at a time, e.g. firstPage=1 and pages=1" : ""}.`)];
    }
    if (r.reason === "timeout") return [text(`${what} took too long to open${isPdf ? "; try one page at a time (pages=1)" : ""}.`)];
    return [text(`${what} couldn't be shown: ${isPdf ? "the PDF couldn't be rendered" : "it isn't a photo type that can be read"}.`)];
  });
}
