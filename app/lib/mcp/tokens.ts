import crypto from "crypto";

export const TOKEN_PREFIX = "hdr_mcp_";
export const hashToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
export const newToken = () => TOKEN_PREFIX + crypto.randomBytes(32).toString("base64url");
