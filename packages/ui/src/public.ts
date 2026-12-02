// The directory that holds the files `ASSETS` names: a file at `public/<path>` is meant to be
// served at `/<path>`. Only build steps and local runs read it, so it has its own entry point and
// no page code imports it.
export const UI_PUBLIC_DIR = new URL("../public/", import.meta.url);
