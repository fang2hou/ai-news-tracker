// Files the site's pages refer to. They live in this package's `public/` (`UI_PUBLIC_DIR` from
// `@tracker/ui/public`) at these paths, and every deployment serves them at the same paths.
export const ASSETS = {
  touchIcon: "/assets/app/icon-180.png",
  favicon: "/assets/app/icon-64.png",
  fonts: "/assets/fonts",
} as const;
