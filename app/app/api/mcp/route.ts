import { handleMcp } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** MCP endpoint, token in the Authorization: Bearer header. */
export const POST = (req: Request) => handleMcp(req, null);
export const GET = (req: Request) => handleMcp(req, null);
export const DELETE = (req: Request) => handleMcp(req, null);
