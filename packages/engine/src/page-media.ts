export type MediaFamily = "html" | "text" | "pdf" | "other" | "none";

export function pageMediaType(headers: Headers): string {
  return headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function pageMediaFamily(media: string): MediaFamily {
  switch (media) {
    case "text/html":
    case "application/xhtml+xml":
      return "html";
    case "text/plain":
    case "text/markdown":
      return "text";
    case "application/pdf":
      return "pdf";
    case "":
      return "none";
    default:
      return "other";
  }
}
