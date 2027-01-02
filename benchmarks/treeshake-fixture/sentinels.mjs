/**
 * Commune-only sentinel strings, **derived from the dataset, never hardcoded.**
 *
 * ── Why derivation is not fussiness ─────────────────────────────────────────
 *
 * The session-4 spec proposes three literal sentinels: `Alger Centre`,
 * `Sidi Ameur` and `Souk El Had`. Two of them are fine. **`Sidi Ameur` is also a
 * daïra name**, so the half of the assertion that says "these strings are absent
 * from `dist/dairas.mjs`" would have failed against a completely correct build —
 * and the natural reaction to a sentinel test failing on correct data is to
 * weaken the test.
 *
 * So the list is computed: a sentinel is a commune `nom_fr` that appears nowhere
 * in `data/wilayas.json` or `data/dairas.json`, **as a substring of the raw file
 * text** rather than merely as a distinct name value. The substring form is the
 * one the byte assertion actually needs, since it greps a bundle rather than
 * comparing structured fields.
 *
 * Every sentinel is verified on load. If a future dataset makes one of them a
 * daïra name, this module throws at import with a message naming the string,
 * instead of the tree-shaking proof quietly starting to fail.
 *
 * ── The canonical row is pinned deliberately ────────────────────────────────
 *
 * `Ain Lahdjar` and `19-ain-azel-ain-lahdjar` are ADR-006's canonical commune.
 * Pinning them means the proof reads against the same row as every JSDoc example
 * in the library, and a reader who has seen one has seen the other. The third
 * sentinel is picked from the derived pool by a stable rule so the list does not
 * churn between runs.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DATA = new URL("../../data/", import.meta.url);
const SRC = new URL("../../packages/js/src/", import.meta.url);

const read = (name) => readFileSync(fileURLToPath(new URL(name, DATA)), "utf8");

const wilayasText = read("wilayas.json");
const dairasText = read("dairas.json");
const communes = JSON.parse(read("communes.json")).communes;

/** True when `value` occurs nowhere in the wilaya or daïra files. */
const communeOnly = (value) => !wilayasText.includes(value) && !dairasText.includes(value);

/**
 * ADR-006's canonical commune, pinned by id and by French name.
 *
 * The id is commune-only by construction — a commune id has three
 * `<wilaya>-<daira>-<commune>` segments where a daïra id has two — but it is
 * still put through the same check, because "by construction" is exactly the
 * kind of claim that stops being true quietly.
 */
const PINNED = ["19-ain-azel-ain-lahdjar", "Ain Lahdjar"];

/**
 * One more, chosen by a stable rule rather than by taste: the longest
 * commune-only French name, ties broken alphabetically. Length matters because a
 * short name is more likely to occur incidentally inside some unrelated string,
 * which would make a leak report a false positive.
 */
const derived = [...new Set(communes.map((c) => c.nom_fr))]
  .filter(communeOnly)
  .sort((a, b) => b.length - a.length || a.localeCompare(b))[0];

export const COMMUNE_ONLY_SENTINELS = [...PINNED, derived];

/**
 * Strings that appear in the DAIRA data and nowhere in the wilaya data.
 *
 * `assert-bundle.mjs` promised to catch "the commune or daira array" leaking into
 * a wilayas-only bundle and only ever checked for communes -- so a `DAIRAS` leak
 * was caught by the byte ceiling alone, which is a weaker and much less legible
 * signal than a named string. The daira array is a fifth the size of the commune
 * one, so a ceiling tuned to catch communes can miss it entirely.
 *
 * Derived by the same stable rule: the longest daira name that occurs nowhere in
 * the wilaya file, ties broken alphabetically. Length matters for the same
 * reason -- a short name can occur incidentally inside an unrelated string.
 */
const dairaNames = [...new Set(JSON.parse(dairasText).dairas.map((d) => d.nom_fr))];
const dairaOnly = dairaNames
  .filter((name) => !wilayasText.includes(name))
  .sort((a, b) => b.length - a.length || a.localeCompare(b));

export const DAIRA_ONLY_SENTINELS = [
  // Two, not one: a daira id as well as a name, because the id carries the
  // wilaya prefix and so also proves the ATTRIBUTION travelled, not just the text.
  dairaOnly[0],
  JSON.parse(dairasText)
    .dairas.map((d) => `${d.wilaya_code}-${d.nom_fr.toLowerCase().replace(/[^a-z0-9]+/gu, "-")}`)
    .find((id) => !wilayasText.includes(id) && !communes.some((c) => c.nom_fr === id)),
].filter((s) => typeof s === "string" && s.length > 0);

/**
 * Strings that MUST be present in any bundle carrying real wilaya data.
 *
 * These make the wilaya-side assertion two-sided. Checking only that commune
 * names are absent, under only an upper size bound, is satisfied perfectly by a
 * bundle containing nothing at all -- which is exactly the failure mode a
 * refactor would produce (an accidentally-empty memo, or a bad `external` in a
 * tsup upgrade emitting a stub). ADR-006's canonical wilaya, in both scripts,
 * because a build that dropped the Arabic names while keeping the French ones is
 * a real and otherwise invisible regression.
 */
export const WILAYA_PRESENT_SENTINELS = ["Setif", "سطيف"];

const wilayas = JSON.parse(wilayasText).wilayas;
for (const sentinel of WILAYA_PRESENT_SENTINELS) {
  if (!wilayas.some((w) => w.nom_fr === sentinel || w.nom_ar === sentinel)) {
    throw new Error(
      `"${sentinel}" is not a wilaya name in data/wilayas.json, so asserting its ` +
        "presence would prove nothing. Pick a real one.",
    );
  }
}

for (const sentinel of COMMUNE_ONLY_SENTINELS) {
  if (sentinel === undefined) {
    throw new Error("No commune-only name could be derived — data/communes.json looks wrong.");
  }
  if (!communeOnly(sentinel)) {
    throw new Error(
      `Sentinel "${sentinel}" is no longer commune-only: it now appears in ` +
        `data/wilayas.json or data/dairas.json. Pick a different one — do not ` +
        `weaken the assertion that uses it.`,
    );
  }
}

/**
 * Sentinels for the two customizability exports — **a different problem from
 * the data sentinels above, solved differently on purpose.**
 *
 * ── Why an identifier cannot be the sentinel ────────────────────────────────
 *
 * Everything above is DATA. `Ain Lahdjar` survives any bundler and any minifier
 * because it is a string literal the dataset itself contains, so grepping a
 * bundle for it answers "did the commune table travel?" exactly.
 *
 * `createDataset` and `formatName` are FUNCTIONS, and proving an unused function
 * was shaken is not the same question. Their names are identifiers, and a
 * minifier renames identifiers — `createDataset` becomes `n` and a grep for the
 * name reports "absent" from a bundle that ships the whole feature. An
 * identifier is therefore not a sentinel, it is a coin flip that happens to land
 * correctly while the fixture builds unminified.
 *
 * String literals inside the feature's own code are what survive: a minifier may
 * shorten the variable holding one, but it may not rewrite its contents. So the
 * sentinel for each export is a phrase that exists only inside that export's
 * body, and that the rest of `packages/js/src/` never writes.
 *
 * ── Why THESE strings ──────────────────────────────────────────────────────
 *
 * Both are diagnostic text from a `TypeError` the export throws on a value its
 * type signature already forbade, so each is:
 *
 * - **load-bearing**, not decoration. They are not a marker planted to be
 *   grepped — delete the validation and the library gets worse, which is the
 *   property that keeps them from being quietly removed.
 * - **unambiguous.** Neither phrase is a name, a code, a property or a word the
 *   dataset contains, so no amount of commune data can produce one by accident.
 *   `"createDataset"` as an IDENTIFIER can survive unminified; the phrase below
 *   cannot appear at all unless the throwing statement itself is in the bundle.
 * - **unreachable by the alternative.** A bundle that excludes the feature
 *   contains the statement nowhere, so the literal is nowhere: a string literal
 *   has no existence independent of the code that holds it.
 *
 * Verified on load in both directions, which is this file's standing discipline:
 * each sentinel must appear in `src/dataset.ts` (or the absence check is
 * vacuous) and in no other source file (or it is not specific to the feature).
 * Reword a message without updating this list and the proof goes red here,
 * naming the string, instead of silently starting to assert nothing.
 */
export const DATASET_ONLY_SENTINELS = [
  "createDataset: `normalizer` must be a function",
  "Did you pass `record.name` instead of `record`?",
];

/** The module that is allowed to hold them. */
const DATASET_MODULE = "dataset.ts";

/** Every `.ts` under `packages/js/src/`, recursively, as `[relative path, text]`. */
// `generated/` is skipped: it is the dataset as TypeScript, megabytes of it,
// and reading it to check two short sentinels would put a measurable pause on
// every import of this module. It also cannot hold one -- a sentinel is a
// diagnostic string written by hand, and nothing in `generated/` is written by
// hand. The skip is an exclusion by construction, not a performance shortcut
// that weakens the check: if a sentinel ever did appear there, `build-data`
// would have had to emit it.
const SKIP_DIRS = new Set(["generated"]);

const sourceFiles = (dir = "") => {
  const out = [];
  for (const entry of readdirSync(fileURLToPath(new URL(dir, SRC)), { withFileTypes: true })) {
    const path = `${dir}${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) out.push(...sourceFiles(`${path}/`));
    } else if (entry.name.endsWith(".ts")) {
      out.push([path, readFileSync(fileURLToPath(new URL(path, SRC)), "utf8")]);
    }
  }
  return out;
};

const sources = sourceFiles();

/**
 * One sentinel per exported function, checked against the module rather than
 * pinned as a number.
 *
 * This is the control for assertion 6, and it is not optional for the same
 * reason the `full` control is not: `["x"].filter(...)` on an EMPTY sentinel
 * list returns an empty list, so emptying this array would make the proof
 * report "0 sentinels OK" and assert nothing at all -- the exact shape of the
 * defect that produced a 500x ratio on a ~200 B bundle once already.
 *
 * Derived, not hardcoded, so adding a third export to `dataset.ts` without
 * giving it a marker fails here instead of shipping unproven. Each exported
 * function's own body must hold one: the count alone would let two sentinels
 * both live in `formatName` while `createDataset` went unmarked.
 */
const datasetSource = sources.find(([path]) => path === DATASET_MODULE)?.[1] ?? "";
const exportedFunctions = datasetSource
  .split(/^export (?:async )?(?:function|const|let|var|class) /mu)
  .slice(1)
  .map((body) => [/^(\w+)/u.exec(body)?.[1] ?? "?", body]);

if (exportedFunctions.length === 0) {
  throw new Error(
    `packages/js/src/${DATASET_MODULE} exports no functions, so there is nothing for the ` +
      "tree-shaking proof to look for. Did the module move?",
  );
}

/*
 * The splitter above understands a fixed set of export forms. An export written
 * in any other form -- `export default function`, `export { x } from "./y"`, or
 * anything later versions of the language allow -- would produce no match and so
 * would never be asked for a sentinel, leaving the loop below reporting
 * "2 sentinels OK" while the new export shipped unproven. That is the same
 * failure as an emptied sentinel list, one level up: a check that silently
 * narrows its own scope.
 *
 * So count the value exports independently and require the two to agree. A form
 * the splitter cannot parse fails here, naming itself, instead of passing.
 * `export type` and `export interface` are excluded because they ship no bytes.
 */
const valueExportLines = datasetSource
  .split("\n")
  .filter((line) => /^export /u.test(line) && !/^export (?:type|interface)[ {]/u.test(line));

if (valueExportLines.length !== exportedFunctions.length) {
  throw new Error(
    `packages/js/src/${DATASET_MODULE} has ${valueExportLines.length} value exports but the ` +
      `sentinel check could only parse ${exportedFunctions.length} of them, so at least one ` +
      "would never be required to carry a sentinel. Teach the splitter this export form " +
      `before shipping it. The lines are:\n  ${valueExportLines.join("\n  ")}`,
  );
}

for (const [name, body] of exportedFunctions) {
  if (!DATASET_ONLY_SENTINELS.some((sentinel) => body.includes(sentinel))) {
    throw new Error(
      `\`${name}\` in packages/js/src/${DATASET_MODULE} holds none of the sentinel strings, ` +
        "so nothing proves a bundle that excludes it excludes it. Give it a string literal of " +
        "its own -- an error message is the usual one -- and add that literal here. An " +
        "identifier will not do: a minifier renames identifiers.",
    );
  }
}

for (const sentinel of DATASET_ONLY_SENTINELS) {
  const holders = sources.filter(([, text]) => text.includes(sentinel)).map(([path]) => path);
  if (!holders.includes(DATASET_MODULE)) {
    throw new Error(
      `Sentinel "${sentinel}" no longer appears in packages/js/src/${DATASET_MODULE}, so ` +
        "asserting its absence from a bundle would prove nothing. If the message was " +
        "reworded, update this list to the new wording -- do not delete the assertion.",
    );
  }
  if (holders.length !== 1) {
    throw new Error(
      `Sentinel "${sentinel}" also appears in ${holders
        .filter((p) => p !== DATASET_MODULE)
        .join(", ")}. A sentinel shared with another module cannot distinguish the ` +
        "customizability feature from whatever else put it there. Pick a phrase that is " +
        "specific to it.",
    );
  }
}
