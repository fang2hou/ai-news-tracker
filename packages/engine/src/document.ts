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
