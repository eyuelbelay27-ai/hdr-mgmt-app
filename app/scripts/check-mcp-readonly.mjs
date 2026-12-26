// Build-time guard for the read-only AI agent connection. Runs before
// `next build` (see "prebuild" in package.json) and fails the build if any
// MCP tool file could write, touch files/network, or reach a write-capable
// module. No dependencies on purpose, so it can never break a deploy by
// itself. The runtime locks (PostgreSQL read-only transaction + guarded db
// handle) are separate and always on.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), "lib", "mcp", "tools");
const bannedImports = [
  "@/lib/prisma", "@/lib/storage", "@/lib/current-user", "@/lib/mcp/server", "@/lib/mcp/fileReader", "@/lib/fileRender",
  "@/lib/ensureMigrations", "@/lib/seed-data", "@/lib/workshop/store", "@/lib/pulseclock/settings",
  "@/lib/pulseclock/reports", "@/lib/calc/inventory", "child_process", "fs", "fs/promises", "net", "http", "https", "path", "crypto",
];
const bannedTokens = [
  [/\.\s*(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/, "a database write method"],
  [/\$\s*(executeRaw|executeRawUnsafe|queryRaw|queryRawUnsafe|transaction)/, "raw SQL / transaction access"],
  [/\bfetch\s*\(/, "network access"],
  [/\beval\s*\(|\bnew Function\b|\brequire\s*\(/, "dynamic code"],
  [/\bimport\s*\(/, "dynamic import"],
  [/process\s*\.\s*env/, "environment access"],
];

const problems = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
  const src = readFileSync(join(dir, f), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  for (const m of code.matchAll(/import\s+(type\s+)?([^;]*?)\s*from\s*["']([^"']+)["']/g)) {
    const [, isType, , spec] = m;
    if (isType) continue; // `import type` is erased at build time and can't run anything
    if (spec === "@prisma/client" || bannedImports.includes(spec) || /(^|\/)(actions|[A-Za-z]*Actions)$/.test(spec) || spec.startsWith("node:")) {
      problems.push(`${f}: imports "${spec}"`);
    }
  }
  for (const [re, what] of bannedTokens) if (re.test(code)) problems.push(`${f}: uses ${what}`);
}
if (problems.length) {
  console.error("\nMCP read-only check FAILED — tool files must only read through the db handle they are given:\n  " + problems.join("\n  ") + "\n");
  process.exit(1);
}
console.log("MCP read-only check passed.");
