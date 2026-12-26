import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

/**
 * The ONLY database access MCP tools get. Two independent locks make the
 * agent read-only by construction, not by convention:
 *
 *  1. PostgreSQL: every tool call runs inside a transaction that starts with
 *     `SET TRANSACTION READ ONLY`. The database itself then rejects any
 *     INSERT/UPDATE/DELETE/DDL with "cannot execute ... in a read-only
 *     transaction", whatever code tries it.
 *  2. Application: tools receive a guarded handle that exposes only the read
 *     methods (findMany, findFirst, findUnique, count, aggregate, groupBy) of
 *     an allow-listed set of tables. Any other method, raw SQL, or table
 *     throws before a query is built.
 *
 * Tool files are also barred (by ESLint, which fails the build) from
 * importing the normal Prisma client, server actions, storage or Node I/O.
 */

const READ_METHODS = ["findMany", "findFirst", "findUnique", "count", "aggregate", "groupBy"] as const;
type ReadMethod = (typeof READ_METHODS)[number];

export const READABLE_MODELS = [
  "job", "payment", "expense", "budgetItem", "costEstimateItem", "activityEntry",
  "installationRequest", "installationPayment", "crmLead", "user",
  "pnlAccount", "pnlEntry", "cashBookEntry", "cashBookSettings",
  "pulseEmployee", "pulseAttendance", "pulseLeave", "pulseHoliday", "pulseSettings",
  "inventoryEntry", "material", "purchaseOrder", "workshopStore",
  "payrollEmployee", "payrollEntry", "payrollDeduction", "payrollCommission",
  "cutFile", "jobComponent", "reconciliationChecklistImage",
  "canvasProject", "canvasBudget", "canvasExpense",
] as const;
type Model = (typeof READABLE_MODELS)[number];

type Tx = Prisma.TransactionClient;
export type ReadDb = { readonly [M in Model]: Pick<Tx[M], Extract<keyof Tx[M], ReadMethod>> };

export class ReadOnlyViolation extends Error {
  constructor(what: string) {
    super(`Blocked: "${what}" is not a read operation. The AI agent connection is read-only.`);
  }
}

const readSet = new Set<string>(READ_METHODS);
const modelSet = new Set<string>(READABLE_MODELS);

function guard(tx: Tx): ReadDb {
  return new Proxy({} as ReadDb, {
    get(_t, model) {
      if (typeof model !== "string" || !modelSet.has(model)) throw new ReadOnlyViolation(String(model));
      const delegate = (tx as unknown as Record<string, Record<string, (...a: unknown[]) => unknown>>)[model];
      return new Proxy({}, {
        get(_d, method) {
          if (typeof method !== "string" || !readSet.has(method)) throw new ReadOnlyViolation(`${model}.${String(method)}`);
          return (...args: unknown[]) => delegate[method](...args);
        },
        set() { throw new ReadOnlyViolation(`${model} (assignment)`); },
      });
    },
    set() { throw new ReadOnlyViolation("assignment"); },
  });
}

/** Runs `fn` with a read-only database handle inside a read-only transaction. */
export function runReadOnly<T>(fn: (db: ReadDb) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return fn(guard(tx));
    },
    { timeout: 20_000, maxWait: 10_000 },
  );
}
