import path from "path";
import { pathToFileURL } from "url";
import { isStoredUploadUrl, readStoredUpload } from "@/lib/storage";

/**
 * Turns a stored receipt/photo/PDF into content an AI agent can look at:
 * photos become a resized JPEG; PDFs give their text plus the first pages
 * rendered as JPEGs (so scanned and photographed PDFs work too).
 *
 * Read-only by construction: the only storage call is readStoredUpload (a
 * GET), nothing is written, and this runs after the database read-only
 * transaction has finished. Lives outside lib/mcp/tools so the tools
 * themselves keep no file/network access.
 */
export interface Attach {
  url: string;
  name: string;
  kind: string | null;
  firstPage?: number;
  pages?: number;
}
export type Block = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

const MAX_BYTES = 25 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1600;
const MAX_PDF_PAGES = 5;
const MAX_TEXT_CHARS = 12_000;

const text = (t: string): Block => ({ type: "text", text: t });
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

// One file render at a time: keeps memory flat on a small container.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export async function buildFileContent(att: Attach): Promise<Block[]> {
  if (!isStoredUploadUrl(att.url)) return [text("This file isn't a stored upload, so it can't be opened.")];
  const file = await readStoredUpload(att.url, MAX_BYTES);
  if (!file) return [text(`"${att.name}" couldn't be read: it is missing from storage or larger than ${mb(MAX_BYTES)}.`)];
  const isPdf = file.bytes.subarray(0, 5).toString("latin1") === "%PDF-";
  try {
    return await serial(() => withTimeout(isPdf ? pdfBlocks(file.bytes, att) : imageBlocks(file.bytes, att), 40_000));
  } catch (e) {
    console.error("[mcp file]", att.name, e);
    return [text(`"${att.name}" (${att.kind ?? "unknown type"}, ${mb(file.size)}) couldn't be shown: ${isPdf ? "the PDF couldn't be rendered" : "it isn't a photo type that can be read"}.`)];
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function imageBlocks(bytes: Buffer, att: Attach): Promise<Block[]> {
  // Loaded only when a file is opened, so a problem with the native image
  // library can never affect the other tools.
  const sharp = (await import("sharp")).default;
  const meta = await sharp(bytes, { failOn: "none" }).metadata();
  if (!meta.width || !meta.height) throw new Error("not an image");
  const out = await sharp(bytes, { failOn: "none" })
    .rotate()
    .resize({ width: MAX_IMAGE_EDGE, height: MAX_IMAGE_EDGE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  return [
    text(`${att.name}: photo, ${meta.width}×${meta.height}px, ${mb(bytes.length)}${out.info.width !== meta.width ? ` (shown at ${out.info.width}×${out.info.height}px)` : ""}.`),
    { type: "image", data: out.data.toString("base64"), mimeType: "image/jpeg" },
  ];
}

async function pdfBlocks(bytes: Buffer, att: Attach): Promise<Block[]> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const root = path.join(process.cwd(), "node_modules", "pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(root, "legacy", "build", "pdf.worker.mjs")).href;
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
    standardFontDataUrl: path.join(root, "standard_fonts") + path.sep,
    cMapUrl: path.join(root, "cmaps") + path.sep,
    cMapPacked: true,
    verbosity: 0,
  }).promise;
  try {
    const total = doc.numPages;
    const first = Math.min(Math.max(1, att.firstPage ?? 1), total);
    const count = Math.min(MAX_PDF_PAGES, Math.max(1, att.pages ?? 3), total - first + 1);
    const out: Block[] = [text(`${att.name}: PDF, ${total} page${total === 1 ? "" : "s"}, ${mb(bytes.length)}. Showing page${count === 1 ? "" : "s"} ${first}${count > 1 ? `–${first + count - 1}` : ""}${first + count - 1 < total ? ` (ask again with firstPage=${first + count} for more)` : ""}.`)];
    let pdfText = "";
    for (let n = first; n < first + count; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let t = "";
      for (const item of content.items as { str?: string; hasEOL?: boolean }[]) t += (item.str ?? "") + (item.hasEOL ? "\n" : " ");
      pdfText += `\n--- page ${n} text ---\n${t.trim() || "(no selectable text — see the image)"}`;
      const v1 = page.getViewport({ scale: 1 });
      const scale = Math.min(3, MAX_IMAGE_EDGE / Math.max(v1.width, v1.height));
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await page.render({ canvasContext: ctx as any, viewport }).promise;
      out.push({ type: "image", data: canvas.toBuffer("image/jpeg", 80).toString("base64"), mimeType: "image/jpeg" });
      page.cleanup();
    }
    out.push(text(pdfText.length > MAX_TEXT_CHARS ? pdfText.slice(0, MAX_TEXT_CHARS) + "\n…(text cut)" : pdfText));
    return out;
  } finally {
    await doc.destroy();
  }
}
