"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireCurrentUser } from "@/lib/current-user";
import { can } from "@/lib/permissions";
import { hashToken, newToken } from "@/lib/mcp/tokens";

type Result<T> = { error: string } | ({ error?: undefined } & T);

async function manager() {
  const user = await requireCurrentUser();
  return can(user, "manageAiTokens") ? user : null;
}

/** Creates a read-only AI agent token for `userId`. The raw token is returned once. */
export async function createAiTokenAction(input: { name: string; userId: string; days: number; allowAttendance: boolean }): Promise<Result<{ token: string }>> {
  const me = await manager();
  if (!me) return { error: "Only someone allowed to manage AI agent tokens can do this." };
  const name = String(input?.name ?? "").trim().slice(0, 60);
  if (!name) return { error: "Give the token a name, e.g. \"Bereket's Claude\"." };
  const days = [30, 90, 365].includes(Number(input.days)) ? Number(input.days) : 90;
  const owner = await prisma.user.findUnique({ where: { id: String(input.userId) } });
  if (!owner || !owner.active) return { error: "Choose an active user." };
  const token = newToken();
  await prisma.mcpToken.create({
    data: {
      name,
      tokenHash: hashToken(token),
      userId: owner.id,
      allowAttendance: !!input.allowAttendance,
      expiresAt: new Date(Date.now() + days * 86_400_000),
      createdBy: me.name,
    },
  });
  revalidatePath("/users");
  return { token };
}

export async function revokeAiTokenAction(id: string): Promise<Result<{ ok: true }>> {
  const me = await manager();
  if (!me) return { error: "Only someone allowed to manage AI agent tokens can do this." };
  await prisma.mcpToken.updateMany({ where: { id: String(id), revokedAt: null }, data: { revokedAt: new Date() } });
  revalidatePath("/users");
  return { ok: true };
}
