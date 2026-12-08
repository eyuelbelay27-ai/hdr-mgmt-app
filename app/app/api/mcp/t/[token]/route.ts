import { handleMcp } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Same endpoint with the token in the URL, for apps that can't send headers. */
type Ctx = { params: { token: string } };
export const POST = (req: Request, { params }: Ctx) => handleMcp(req, params.token);
export const GET = (req: Request, { params }: Ctx) => handleMcp(req, params.token);
export const DELETE = (req: Request, { params }: Ctx) => handleMcp(req, params.token);
