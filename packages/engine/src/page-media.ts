export type MediaFamily = "html" | "text" | "pdf" | "other" | "none";

export function pageMediaFamily(headers: Headers): MediaFamily {
  const media = headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  switch (media) {
    case "text/html":
    case "application/xhtml+xml":
      return "html";
    case "text/plain":
    case "text/markdown":
      return "text";
    case "application/pdf":
      return "pdf";
    case undefined:
    case "":
      return "none";
    default:
      return "other";
  }
}
