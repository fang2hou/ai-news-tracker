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

// Who the readers are, beyond what they follow: the languages they write and the plans they work
// under. The rubric's fit anchors name "the readers' languages", so every prompt that scores the
// rubric includes these lines, and a prompt that summarizes for the same readers may too.
export const READER_PROFILE = [
  "Reader profile: the readers write mainly TypeScript and Python, and also Go, Rust and Java. These are the readers' languages; another programming language and its ecosystem are outside their stack.",
  "Their organization uses enterprise plans of AI coding tools and related services. A feature that only an enterprise plan offers, or that enterprise administrators manage, such as management policies, permissions, audit logs and organization-wide settings, concerns them as much as a feature for individual developers; never count it as less relevant for not being aimed at individuals.",
];

/** The profile as prompt lines. */
export function profileLines(profile: Profile): string[] {
  return [
    `Supplied topics: ${profile.topics.join("; ")}.`,
    profile.products.length === 0
      ? "Supplied products: none."
      : `Supplied products: ${profile.products.join(", ")}.`,
  ];
}
