import { toNumber, round2 } from "@/lib/money";
import { toEth, ETH_MONTHS, ethMonthLength, fromEth, addisToday } from "@/lib/ethiopian";
import { ToolInputError, type Args } from "./types";

export { toNumber, round2, addisToday };

export const n = (v: unknown) => round2(toNumber(v));
export const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** "2026-11-19" → "Hidar 10, 2019" */
export const ec = (isoDate: string | null) => {
  if (!isoDate) return null;
  const e = toEth(isoDate);
  return `${ETH_MONTHS[e.m - 1]} ${e.d}, ${e.y}`;
};
/** A date in both calendars. */
export const both = (d: Date | null | undefined) => {
  const g = iso(d);
  return g ? { gregorian: g, ethiopian: ec(g) } : null;
};

export function str(args: Args, key: string, max = 100): string | undefined {
  const v = args[key];
  if (v === undefined || v === null || v === "") return undefined;
  if (typeof v !== "string") throw new ToolInputError(`"${key}" must be text.`);
  return v.trim().slice(0, max) || undefined;
}
export function int(args: Args, key: string, def: number, min: number, max: number): number {
  const v = args[key];
  if (v === undefined || v === null || v === "") return def;
  const x = Number(v);
  if (!Number.isInteger(x)) throw new ToolInputError(`"${key}" must be a whole number.`);
  return Math.min(max, Math.max(min, x));
}
export function oneOf<T extends string>(args: Args, key: string, allowed: readonly T[]): T | undefined {
  const v = str(args, key);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new ToolInputError(`"${key}" must be one of: ${allowed.join(", ")}.`);
  return v as T;
}
/** Gregorian "YYYY-MM-DD" → midnight UTC Date. */
export function gDate(args: Args, key: string): Date | undefined {
  const v = str(args, key, 10);
  if (!v) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) {
    throw new ToolInputError(`"${key}" must be a Gregorian date like 2026-11-19.`);
  }
  return new Date(`${v}T00:00:00.000Z`);
}
/** Ethiopian "YYYY-MM" → [first, last] Gregorian ISO dates of that month. */
export function ecMonth(args: Args, key: string): { y: number; m: number; from: string; to: string } | undefined {
  const v = str(args, key, 7);
  if (!v) return undefined;
  const mt = /^(\d{4})-(\d{1,2})$/.exec(v);
  if (!mt || +mt[2] < 1 || +mt[2] > 13) throw new ToolInputError(`"${key}" must be an Ethiopian month like 2019-03 (Hidar 2019).`);
  const y = +mt[1], m = +mt[2];
  return { y, m, from: fromEth(y, m, 1), to: fromEth(y, m, ethMonthLength(y, m)) };
}
export function thisEcMonth() {
  const e = toEth(addisToday());
  return { y: e.y, m: e.m, from: fromEth(e.y, e.m, 1), to: fromEth(e.y, e.m, ethMonthLength(e.y, e.m)) };
}
export const ecMonthLabel = (y: number, m: number) => `${ETH_MONTHS[m - 1]} ${y}`;
export const dayStart = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
export const dayAfter = (isoDate: string) => new Date(new Date(`${isoDate}T00:00:00.000Z`).getTime() + 86_400_000);

export const LIMIT = { type: "integer", minimum: 1, maximum: 200, description: "Max rows to return (default 50, max 200)." };
export const OFFSET = { type: "integer", minimum: 0, description: "Rows to skip, for the next page." };
