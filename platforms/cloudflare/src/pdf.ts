import { parse } from "@tracker/kernel";
import type { PdfText } from "@tracker/engine";
import { z } from "zod";

const conversionOptions = {
  output: { format: "text" },
  pdf: { metadata: false, images: { convert: false } },
} as const;

export interface WorkersPdfAi {
  toMarkdown(
    file: { readonly name: string; readonly blob: Blob },
    options: { readonly conversionOptions: typeof conversionOptions },
  ): Promise<unknown>;
}

const converted = z.object({ format: z.literal("text"), data: z.string().max(1_000_000) });

export function workersPdfText(ai: WorkersPdfAi): PdfText {
  return async (bytes, timeoutMs) => {
    if (timeoutMs <= 0) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      });
      const result = await Promise.race([
        ai.toMarkdown(
          { name: "article.pdf", blob: new Blob([bytes], { type: "application/pdf" }) },
          { conversionOptions },
        ),
        timeout,
      ]);
      return result === null
        ? null
        : parse(converted, result, "PDF conversion").data.trim() || null;
    } catch {
      return null;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}
