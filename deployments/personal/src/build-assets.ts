import { fileURLToPath } from "node:url";

import { ASSETS_OUT, assembleAssets } from "./static.ts";

// Wrangler's build step (`build.command` in `wrangler.jsonc`): puts every static asset root
// together in the one directory Wrangler serves.
const count = assembleAssets(ASSETS_OUT);
process.stdout.write(`Assembled ${count} static files in ${fileURLToPath(ASSETS_OUT)}\n`);
