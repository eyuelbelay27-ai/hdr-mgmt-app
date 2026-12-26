// The file viewer lives in lib/fileRender.ts (shared with other features).
// MCP tools still may not import this module: the gateway calls it.
export { buildFileContent, type Attach, type Block } from "@/lib/fileRender";
