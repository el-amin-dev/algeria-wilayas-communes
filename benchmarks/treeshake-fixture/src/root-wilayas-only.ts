// Entry C — the same claim, made against the ROOT entry point.
//
// Entry A imports from `algeria-wilayas-communes/wilayas`, the dedicated
// subpath, and proves the metadata split works. This entry imports the SAME
// function from the package root, which is what people actually write: they
// reach for the documented name before they read a table of subpaths.
//
// Until v3 this cost 64 kB instead of 2.4 -- every one of the 1541 communes,
// for a wilaya count. Two things held them there: `wantsLegacyView` lived beside
// `import { COMMUNES }` in `asof.ts`, and `api.ts` ran `Object.freeze(COMMUNES)`
// at module scope, which executes on import and which no bundler may drop.
// See the note on the `root, getWilayas only` row in `.size-limit.js`.
import { getWilayas } from "algeria-wilayas-communes";

document.body.textContent = String(getWilayas().length);
