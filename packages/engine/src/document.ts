import { z } from "zod";

// The closed presentation vocabulary. Adding a block kind is a change to every renderer.
export type Block =
  | {
      readonly kind: "points";
      readonly title?: string;
      readonly items: readonly {
        readonly text: string;
        readonly note?: string;
        readonly label?: string;
        // One emoji that outputs show before the heading of a group of items sharing a label:
        // see `markSchema` for what counts as one.
        // Presentation only: the site does not show it.
        readonly mark?: string;
        // This item needs the reader's attention before the others. Presentation only.
        readonly strong?: boolean;
      }[];
    }
  | {
      readonly kind: "discussion";
      readonly summary: string;
      readonly stances: readonly {
        readonly label: string;
        readonly text: string;
        readonly quote?: string;
      }[];
    }
  | { readonly kind: "quote"; readonly text: string; readonly source?: string };

export interface Document {
  readonly headline: string;
  readonly summary: string;
  readonly blocks: readonly Block[];
  readonly links: { readonly source: string; readonly discussion?: string };
  readonly attribution?: string;
}

const text = z.string().min(1);

// One pictographic emoji, optionally with a variation selector, a skin-tone modifier or a ZWJ
// sequence of further pictographs, at most 16 UTF-16 code units. Flags and keycaps are refused.
const EMOJI =
  /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}\uFE0F?|\p{Emoji_Modifier})*$/u;
const markSchema = z
  .string()
  .max(16)
  .refine((value) => EMOJI.test(value), { error: "must be exactly one emoji" });

export const blockSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("points"),
    title: text.exactOptional(),
    items: z
      .array(
        z.object({
          text,
          note: text.exactOptional(),
          label: text.exactOptional(),
          mark: markSchema.exactOptional(),
          strong: z.boolean().exactOptional(),
        }),
      )
      .min(1),
  }),
  z.object({
    kind: z.literal("discussion"),
    summary: text,
    stances: z.array(z.object({ label: text, text, quote: text.exactOptional() })),
  }),
  z.object({ kind: z.literal("quote"), text, source: text.exactOptional() }),
]) satisfies z.ZodType<Block>;

export const documentSchema = z.object({
  headline: text,
  summary: text,
  blocks: z.array(blockSchema),
  links: z.object({ source: z.httpUrl(), discussion: z.httpUrl().exactOptional() }),
  attribution: text.exactOptional(),
}) satisfies z.ZodType<Document>;
