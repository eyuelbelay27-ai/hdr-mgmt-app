import crypto from "crypto";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { withMigrations } from "@/lib/ensureMigrations";

/**
 * Office kiosk devices. Registering a device (admin PIN required) stores a
 * random token in a long-lived HttpOnly cookie on that browser and its hash
 * in the database. Check-ins are accepted only from a registered device, and
 * the check-in screen opens there without an app login.
 */
export const KIOSK_COOKIE = "pulse_kiosk";
// Browsers cap cookies at about 400 days; every check-in renews it.
const MAX_AGE_S = 400 * 24 * 60 * 60;

const hash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export function setKioskCookie(token: string): void {
  cookies().set(KIOSK_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: MAX_AGE_S,
  });
}

export function clearKioskCookie(): void {
  cookies().delete(KIOSK_COOKIE);
}

/** Creates a device row and returns the raw token to put in the cookie. */
export async function createKioskDevice(name: string, createdBy: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const device = await withMigrations(() => prisma.pulseKioskDevice.create({ data: { name, createdBy, tokenHash: hash(token) } }));
  return { device, token };
}

/** The registered device this browser is, or null. */
export async function currentKiosk() {
  const token = cookies().get(KIOSK_COOKIE)?.value;
  if (!token || token.length > 200) return null;
  return withMigrations(() => prisma.pulseKioskDevice.findUnique({ where: { tokenHash: hash(token) } }));
}

/** Marks the device as used and renews its cookie (actions only). */
export async function touchKiosk(id: string): Promise<void> {
  const token = cookies().get(KIOSK_COOKIE)?.value;
  if (token) setKioskCookie(token);
  await prisma.pulseKioskDevice.update({ where: { id }, data: { lastSeenAt: new Date() } }).catch(() => undefined);
}

/** Every registered kiosk, oldest first. */
export function listKiosks() {
  return withMigrations(() => prisma.pulseKioskDevice.findMany({ orderBy: { createdAt: "asc" } }));
}
