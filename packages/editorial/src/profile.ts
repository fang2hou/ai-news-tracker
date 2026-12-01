import { z } from "zod";

// What the readers follow. Every prompt that scores the rubric names these, because the rubric's
// top fit is the readers' focus and their products.
export const profileSchema = z.strictObject({
  topics: z
    .array(z.string().trim().min(1).max(200))
    .min(1)
    .max(20)
    .default(["AI engineering", "coding agents", "model releases", "developer tools"]),
  products: z
    .array(z.string().trim().min(1).max(100))
    .max(20)
    .default(["Codex", "Claude", "GLM", "Antigravity"]),
});

export type Profile = z.output<typeof profileSchema>;

/** The profile as prompt lines. */
export function profileLines(profile: Profile): string[] {
  return [
    `Supplied topics: ${profile.topics.join("; ")}.`,
    profile.products.length === 0
      ? "Supplied products: none."
      : `Supplied products: ${profile.products.join(", ")}.`,
  ];
}
