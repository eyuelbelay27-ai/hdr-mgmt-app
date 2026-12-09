import type { PermissionSubject } from "@/lib/permissions";
import type { ReadDb } from "@/lib/mcp/readonlyDb";

export interface ToolUser extends PermissionSubject {
  id: string;
  name: string;
}

export interface ToolCtx {
  db: ReadDb;
  user: ToolUser;
  /** The token's "Allow attendance reports" tick. */
  allowAttendance: boolean;
}

export type Args = Record<string, unknown>;

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[]; additionalProperties?: boolean };
  /** Why this user can't use the tool, or null when they can. */
  denied(ctx: Omit<ToolCtx, "db">): string | null;
  run(ctx: ToolCtx, args: Args): Promise<unknown>;
}

export class ToolInputError extends Error {}

/** A tool that wants the gateway to read a stored file and show it (see lib/mcp/fileReader.ts). */
export interface FileAttachment {
  __attach: { url: string; name: string; kind: string | null; firstPage?: number; pages?: number };
}
