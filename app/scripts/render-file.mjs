// Worker that turns one stored receipt (photo or PDF) into images/text for the
// AI agent. Runs as a short-lived separate process started by
// lib/mcp/fileReader.ts: the file comes in on stdin, a JSON result goes out on
// stdout, and the process exits, so all its memory is handed back to the
// system after every file. The parent watches this process's memory and stops
// it if it grows too large, so a heavy file can never take the app down.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const opts = JSON.parse(process.argv[2] ?? "{}");
const MAX_EDGE = 1400;
const MAX_TEXT_CHARS = 12_000;
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const bytes = Buffer.concat(chunks);
chunks.length = 0;

const gc = () => { if (typeof globalThis.gc === "function") globalThis.gc(); };

async function image() {
  const sharp = (await import("sharp")).default;
  sharp.cache(false);
  sharp.concurrency(1);
  const input = { failOn: "none", limitInputPixels: 130_000_000, sequentialRead: true };
  const meta = await sharp(bytes, input).metadata();
  if (!meta.width || !meta.height) throw new Error("not an image");
  const out = await sharp(bytes, input)
    .rotate()
    .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  return [
    { type: "text", text: `${opts.name}: photo, ${meta.width}×${meta.height}px, ${mb(bytes.length)}${out.info.width !== meta.width ? ` (shown at ${out.info.width}×${out.info.height}px)` : ""}.` },
    { type: "image", data: out.data.toString("base64"), mimeType: "image/jpeg" },
  ];
}

async function pdf() {
  const mod = await import("@napi-rs/canvas");
  const createCanvas = mod.createCanvas ?? mod.default.createCanvas;
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const lib = path.join(root, "node_modules", "pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(lib, "legacy", "build", "pdf.worker.mjs")).href;
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
    standardFontDataUrl: path.join(lib, "standard_fonts") + path.sep,
    cMapUrl: path.join(lib, "cmaps") + path.sep,
    cMapPacked: true,
    verbosity: 0,
  }).promise;
  try {
    const total = doc.numPages;
    const first = Math.min(Math.max(1, opts.firstPage ?? 1), total);
    const count = Math.min(3, Math.max(1, opts.pages ?? 2), total - first + 1);
    const last = first + count - 1;
    const out = [{ type: "text", text: `${opts.name}: PDF, ${total} page${total === 1 ? "" : "s"}, ${mb(bytes.length)}. Showing page${count === 1 ? "" : "s"} ${first}${count > 1 ? `–${last}` : ""}${last < total ? ` (ask again with firstPage=${last + 1} for more)` : ""}.` }];
    let pdfText = "";
    for (let n = first; n <= last; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let t = "";
      for (const item of content.items) t += (item.str ?? "") + (item.hasEOL ? "\n" : " ");
      pdfText += `\n--- page ${n} text ---\n${t.trim() || "(no selectable text — see the image)"}`;
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(3, MAX_EDGE / Math.max(v1.width, v1.height));
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      out.push({ type: "image", data: canvas.toBuffer("image/jpeg", 80).toString("base64"), mimeType: "image/jpeg" });
      // Free this page's decoded pictures before the next one.
      page.cleanup();
      await doc.cleanup();
      gc();
    }
    out.push({ type: "text", text: pdfText.length > MAX_TEXT_CHARS ? pdfText.slice(0, MAX_TEXT_CHARS) + "\n…(text cut)" : pdfText });
    return out;
  } finally {
    await doc.destroy();
  }
}

try {
  const blocks = opts.type === "pdf" ? await pdf() : await image();
  process.stdout.write(JSON.stringify({ ok: true, blocks }), () => process.exit(0));
} catch (e) {
  process.stdout.write(JSON.stringify({ ok: false, error: String(e && e.message ? e.message : e).slice(0, 200) }), () => process.exit(0));
}
