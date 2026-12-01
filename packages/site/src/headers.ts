// No script runs on any page, and styles come only from the hashed stylesheet.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": CONTENT_SECURITY_POLICY,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
};

export const CACHE = {
  // A feed changes every few minutes; a minute stale is fine and absorbs bursts.
  page: "public, max-age=60, stale-while-revalidate=300",
  notFound: "public, max-age=60",
  staleAsset: "public, max-age=60",
  failure: "no-store",
  asset: "public, max-age=31536000, immutable",
} as const;
