import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { buildFileContent } from "@/lib/fileRender";
import { addisToday, toEth } from "@/lib/ethiopian";
import { receiptDateToIso, type CanvasCategory } from "@/lib/canvas";

/**
 * Reads a Canvas receipt photo/PDF with Claude and suggests the expense's
 * fields. It only suggests: the person confirms or corrects every field
 * before anything is saved, and nothing here writes to the database.
 */
export const aiReceiptConfigured = () => !!process.env.ANTHROPIC_API_KEY;

/** Opus 5.6 by default; set CANVAS_AI_MODEL (e.g. claude-haiku-5-5) for a cheaper model. */
const MODEL = () => process.env.CANVAS_AI_MODEL?.trim() || "claude-opus-5-6";

const Reading = z.object({
  legible: z.boolean().describe("false if the picture is not a receipt/invoice or is too blurry to read the total"),
  total_amount: z.number().nullable().describe("The total actually paid, in Ethiopian Birr (ETB), as a plain number"),
  date: z.string().nullable().describe("The receipt date as YYYY-MM-DD in the calendar it is printed in; null if none is visible"),
  date_calendar: z.enum(["gregorian", "ethiopian", "unknown"]).describe("Which calendar the printed date uses"),
  description: z.string().describe("Short plain description of what was bought or paid for, e.g. 'Paint 20 L, 2 brushes'. Keep the receipt's language (Amharic stays Amharic)"),
  payee: z.string().nullable().describe("The shop, supplier or person who issued the receipt"),
  category: z.enum(["Labor", "Materials", "Transport", "Furniture", "Other"]).describe("Best fit: Labor = wages/workers, Materials = building or finishing materials and items, Transport = delivery/fuel/taxi, Furniture = furniture, curtains, decor, fittings"),
  shows_vat: z.boolean().describe("true if the receipt shows VAT or a TIN / fiscal receipt number"),
});

export interface ReceiptSuggestion {
  amount: number | null;
  date: string | null;
  dateRead: "gregorian" | "ethiopian" | null;
  description: string;
  payee: string | null;
  category: CanvasCategory;
  vatReceipt: boolean;
}

const PROMPT =
  "This is a receipt, invoice, bank slip or payment sheet from a business in Addis Ababa, Ethiopia, for an interior design project. It may be in Amharic, English or both, and its date may be in the Ethiopian calendar (year about 2019 now) or the Gregorian calendar. Read it and fill in the fields. Use only what is printed or written; if the total or date is not visible, leave it null instead of guessing. Amounts are Ethiopian Birr.";

export async function readReceipt(file: { url: string; name: string; kind: string | null }): Promise<{ ok: true; suggestion: ReceiptSuggestion } | { ok: false; error: string }> {
  if (!aiReceiptConfigured()) return { ok: false, error: "AI reading isn't set up yet. Fill the fields in by hand." };
  const blocks = await buildFileContent({ url: file.url, name: file.name, kind: file.kind, firstPage: 1, pages: 1 });
  const images = blocks.filter((b): b is Extract<typeof b, { type: "image" }> => b.type === "image");
  if (!images.length) return { ok: false, error: "This file can't be read automatically. Fill the fields in by hand." };
  try {
    const client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
    const res = await client.messages.parse({
      model: MODEL(),
      max_tokens: 4000,
      output_config: { effort: "low", format: zodOutputFormat(Reading) },
      messages: [
        {
          role: "user",
          content: [
            ...images.map((b) => ({ type: "image" as const, source: { type: "base64" as const, media_type: b.mimeType as "image/jpeg", data: b.data } })),
            { type: "text" as const, text: PROMPT },
          ],
        },
      ],
    });
    if (res.stop_reason !== "end_turn" || !res.parsed_output) return { ok: false, error: "The AI couldn't read this receipt. Fill the fields in by hand." };
    const r = res.parsed_output;
    if (!r.legible) return { ok: false, error: "The receipt is too blurry or isn't a receipt. Fill the fields in by hand." };
    const date = receiptDateToIso(r.date, r.date_calendar, toEth(addisToday()).y);
    return {
      ok: true,
      suggestion: {
        amount: r.total_amount !== null && Number.isFinite(r.total_amount) && r.total_amount > 0 ? Math.round(r.total_amount * 100) / 100 : null,
        date: date?.iso ?? null,
        dateRead: date?.read ?? null,
        description: r.description.trim().slice(0, 300),
        payee: r.payee?.trim().slice(0, 100) || null,
        category: r.category,
        vatReceipt: r.shows_vat,
      },
    };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, error: "The AI key isn't valid. Ask the admin to check it. Fill the fields in by hand." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, error: "The AI is busy right now. Try again in a minute, or fill the fields in by hand." };
    console.error("[canvas ai]", e instanceof Error ? e.message : e);
    return { ok: false, error: "The AI couldn't read this receipt right now. Fill the fields in by hand." };
  }
}
