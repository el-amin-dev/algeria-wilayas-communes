/**
 * `createDataset` and `formatName` — configuration, without a second copy of
 * the dataset.
 *
 * ## The rule this module is written under
 *
 * **A consumer who never calls `createDataset` pays zero bytes for it.** Not an
 * aspiration: `benchmarks/treeshake-fixture/assert-bundle.mjs` greps a real
 * Vite production bundle for the two sentinel strings below and fails if either
 * one survives into a bundle that imports only `getWilayas`. See ADR-028.
 *
 * Three properties keep that true, and a change that breaks any of them will
 * show up as a failing byte assertion rather than as a review comment:
 *
 * 1. **No top-level statement with an effect.** Not one — no freeze, no
 *    constant built from the data, nothing. Everything below is a declaration.
 *    `api.ts` explains at length why a module-scope call that NAMES the data is
 *    a side effect no bundler may drop; this module never reaches the data at
 *    module scope at all.
 * 2. **No state.** A `Dataset` holds its resolved options and nothing else.
 *    Every read goes through the same lazy indexes the root accessors use, so
 *    two views, or a view and the root, share one commune index rather than
 *    keeping one each. That is also why `createDataset` cannot be a cache: there
 *    is deliberately nothing here to cache *in*.
 * 3. **The accessors are the root functions themselves**, handed over by
 *    reference rather than wrapped. A wrapper would be a second code path free
 *    to drift from the one `tests/api.*.test.ts` covers, and would cost a
 *    closure per accessor per view for nothing. Only `search` and `formatName`
 *    are bound, because only those two take configuration.
 *
 * ## What a `Dataset` configures
 *
 * Display defaults (`lang`, `fallback`) and search defaults (`normalizer`,
 * `searchWeights`, `threshold`, `include`). That is all. The things it
 * deliberately does **not** configure are in ADR-028 and restated on the
 * options themselves, because every one of them is a question a reader will
 * ask: it does not make a bundle smaller, it does not gate the accessors, it
 * does not re-key the search corpus, and it does not pin an `asOf` map.
 */

import {
  byWilaya,
  findByPostalCode,
  findCommunesByName,
  getCommune,
  getCommunes,
  getCommunesOfWilaya,
  getDaira,
  getDairas,
  getDairasOfWilaya,
  getWilaya,
  getWilayas,
} from "./api";
import { search } from "./search";

import type { SearchKind, SearchOptions, SearchResult } from "./search";

// ---------------------------------------------------------------------------
// formatName
// ---------------------------------------------------------------------------

/**
 * Anything carrying the dataset's three-language `name` object: a
 * {@link Wilaya}, a {@link Daira}, a {@link Commune}, a `WilayaTree` or one of
 * its daïra subtrees.
 *
 * Structural on purpose. A union of the five record types would have to be
 * widened every time a shape is added, and the only thing {@link formatName}
 * touches is `name`.
 *
 * @since 3.1.0
 */
export interface NamedRecord {
  readonly name: {
    readonly ar: string;
    readonly fr: string;
    readonly en: string;
  };
}

/**
 * Which name to print, and what to print when it is absent.
 *
 * @since 3.1.0
 */
export interface FormatNameOptions {
  /** The name to print. Default `"fr"`. */
  lang?: "ar" | "fr" | "en";
  /** The name to print when `lang`'s is absent or empty. Default `"fr"`. */
  fallback?: "ar" | "fr" | "en";
}

/**
 * The display name of a record, in the requested language.
 *
 * A two-step chain — `lang`, then `fallback`, then `""` — and nothing cleverer.
 * A longer chain would print a name in a language the caller did not ask for
 * and did not nominate, which in a trilingual UI is worse than printing nothing.
 *
 * **On the shipped dataset the fallback never fires.** All 2168 records carry
 * all three names, non-empty, and `tests/dataset.test.ts` pins that. It exists
 * for the records that did not come from here: a `Commune`-shaped row read back
 * out of a consumer's own database, where `name.ar` is whatever their column
 * held. That is the case worth a documented rule rather than an `undefined`
 * rendered into a page.
 *
 * **It throws on a record with no `name` object**, which is the one place this
 * library prefers an error to a miss. `formatName(commune.name)` instead of
 * `formatName(commune)` is an easy mistake, it type-checks for nobody but it
 * reaches here from plain JavaScript, and answering it with `""` paints an empty
 * label that no test and no reviewer will see. The error names the likely cause.
 *
 * @param record - Any record carrying a `name`. See {@link NamedRecord}.
 * @param opts - See {@link FormatNameOptions}. Defaults to French for both.
 * @returns The name, or `""` when neither the requested language nor the
 *   fallback has one.
 * @throws {TypeError} When `record` carries no `name` object at all.
 *
 * @example
 * ```ts
 * const setif = getWilaya(19)!;
 * formatName(setif);                              // → "Setif"
 * formatName(setif, { lang: "ar" });              // → "سطيف"
 * formatName(getWilaya(16)!, { lang: "en" });     // → "Algiers"
 *
 * // The fallback is for records that did not come from this package.
 * formatName({ name: { ar: "", fr: "Setif", en: "" } }, { lang: "ar" }); // → "Setif"
 * ```
 *
 * @since 3.1.0
 */
export function formatName(record: NamedRecord, opts?: FormatNameOptions): string {
  // Typed as `NamedRecord`, read as unknown: every caller this guard exists for
  // is a plain-JavaScript caller whose argument the type system never saw.
  const name = (record as { readonly name?: Readonly<Record<string, unknown>> } | null | undefined)
    ?.name;
  if (typeof name !== "object" || name === null) {
    throw new TypeError(
      "formatName: expected a record carrying a `name` object — a wilaya, daira, commune " +
        "or subtree. Did you pass `record.name` instead of `record`?",
    );
  }

  const primary = name[opts?.lang ?? "fr"];
  if (typeof primary === "string" && primary !== "") return primary;
  const secondary = name[opts?.fallback ?? "fr"];
  if (typeof secondary === "string" && secondary !== "") return secondary;
  return "";
}

// ---------------------------------------------------------------------------
// createDataset
// ---------------------------------------------------------------------------

/**
 * Options for {@link createDataset}. Every field is optional;
 * `createDataset()` is the root API with French display names.
 *
 * @since 3.1.0
 */
export interface DatasetOptions {
  /**
   * The name {@link Dataset.formatName} prints. Default `"fr"`.
   *
   * **Display only — it is not the search layer.** Those are different
   * questions: a user of an Arabic UI still pastes a French name out of an
   * address, and a view whose `search("setif")` returned nothing would be a
   * wrong answer dressed as a configuration. Restrict the search layer per call
   * with {@link SearchOptions.lang} or {@link SearchOptions.fields}.
   */
  lang?: "ar" | "fr" | "en";
  /** The name to print when `lang`'s is absent. Default `"fr"`. See {@link formatName}. */
  fallback?: "ar" | "fr" | "en";
  /**
   * A fold applied to the query **before** the library's own, on every search
   * through this view.
   *
   * It composes in front of `normalize()`; it does not replace it. That is
   * structural rather than a policy: the corpus keys are normalized at build
   * time by `scripts/build-data.ts` using the same `normalize()`, so a custom
   * fold can only be honoured by re-keying all 4336 keys per configuration —
   * which is the second cache this whole design refuses. Composing in front
   * costs one call and cannot desynchronize anything.
   *
   * So use it for what a pre-pass can do: strip a prefix users type and the
   * dataset does not carry (`"commune de "`, `"wilaya d'"`), map a local
   * spelling onto the official one, transliterate. Anything your fold emits is
   * then folded again by `normalize()`, so it does not have to lowercase or
   * strip accents itself.
   *
   * @throws {TypeError} from {@link createDataset} if this is not callable. A
   *   normalizer that cannot be called makes every query miss, which is
   *   invisible: an empty result is a legitimate answer from this library.
   */
  normalizer?: (value: string) => string;
  /**
   * The default {@link SearchOptions.boost} for searches through this view.
   *
   * Same shape, same clamping, same warning: boosting suspends the guarantee
   * that makes `limit` safe across tiers.
   */
  searchWeights?: SearchOptions["boost"];
  /** The default {@link SearchOptions.threshold} for searches through this view. */
  threshold?: number;
  /**
   * The default {@link SearchOptions.kinds} for searches through this view.
   *
   * **It governs search and nothing else.** It does not gate the accessors:
   * `getCommunes()` on a `{ include: ["wilaya"] }` view still returns all 1541,
   * because an accessor answering `[]` for data that demonstrably exists is a
   * wrong answer, and removing the method instead would make the view's shape
   * depend on its options — which is a trap for a TypeScript consumer reading
   * one and a `TypeError` for a JavaScript consumer calling the other.
   *
   * It is not a byte lever either. `createDataset` names every accessor, so a
   * view costs the whole library whatever `include` says. The subpath entries
   * (`algeria-wilayas-communes/wilayas`) are the byte lever, and they always
   * were.
   */
  include?: readonly SearchKind[];
}

/**
 * The root API with this view's defaults applied to `search` and `formatName`.
 *
 * The eleven accessors are the root functions themselves, by reference — same
 * behaviour, same memoized indexes, same `asOf` option where they have one. Only
 * `search` and `formatName` differ from the root, because only those two take
 * configuration.
 *
 * @since 3.1.0
 */
export interface Dataset {
  /** {@link formatName} bound to this view's `lang` and `fallback`. */
  readonly formatName: (record: NamedRecord) => string;
  /**
   * {@link search} with this view's `normalizer`, `searchWeights`, `threshold`
   * and `include` applied. **A per-call option always wins**, including a
   * per-call `threshold: 0`, which turns the view's floor off rather than being
   * mistaken for "unset".
   */
  readonly search: (query: string, opts?: SearchOptions) => readonly SearchResult[];
  readonly byWilaya: typeof byWilaya;
  readonly findByPostalCode: typeof findByPostalCode;
  readonly findCommunesByName: typeof findCommunesByName;
  readonly getCommune: typeof getCommune;
  readonly getCommunes: typeof getCommunes;
  readonly getCommunesOfWilaya: typeof getCommunesOfWilaya;
  readonly getDaira: typeof getDaira;
  readonly getDairas: typeof getDairas;
  readonly getDairasOfWilaya: typeof getDairasOfWilaya;
  readonly getWilaya: typeof getWilaya;
  readonly getWilayas: typeof getWilayas;
}

/**
 * A view over the dataset carrying your application's defaults.
 *
 * The problem it solves is repetition, not capability: every option it takes can
 * be passed per call, and an application that searches in three places was
 * passing the same `{ threshold, boost, kinds }` three times and drifting on the
 * fourth. A view states them once.
 *
 * It is **not** a second dataset. No data is copied, no index is rebuilt, and
 * the accessors on the returned object are the root functions themselves — so a
 * view and the root share one commune index, and building ten views allocates
 * ten small frozen objects and nothing else.
 *
 * Unknown and unusable option values are ignored rather than thrown on,
 * following `kinds` and `limit`: an unrecognised `include` entry is skipped, a
 * non-finite `threshold` or weight means "unset". The one exception is
 * `normalizer`, which is validated here and rejected: it is the only option
 * whose failure is *silent*, since a normalizer that cannot be called turns
 * every query into an empty result, and an empty result is a legitimate answer
 * from this library.
 *
 * @param options - See {@link DatasetOptions}. Omitted, the view behaves exactly
 *   like the root API with French display names.
 * @returns A frozen {@link Dataset}.
 * @throws {TypeError} When `normalizer` is given and is not callable.
 *
 * @example
 * ```ts
 * const dz = createDataset({
 *   lang: "ar",
 *   include: ["commune"],
 *   threshold: 0.7,
 *   normalizer: (q) => q.replace(/^commune de /i, ""),
 * });
 *
 * dz.formatName(dz.getWilaya(19)!);          // → "سطيف"  — the view's lang
 * dz.search("commune de setif")[0]?.kind;    // → "commune" — prefix stripped, kinds applied
 * dz.search("setif").every((r) => r.score >= 0.7); // → true
 * dz.search("setif", { kinds: ["wilaya"] })[0]?.kind; // → "wilaya" — per call wins
 * dz.getCommunes().length;                   // → 1541 — `include` governs search only
 * ```
 *
 * @since 3.1.0
 */
export function createDataset(options?: DatasetOptions): Dataset {
  const normalizer = options?.normalizer;
  if (normalizer !== undefined && typeof normalizer !== "function") {
    throw new TypeError(
      "createDataset: `normalizer` must be a function (value: string) => string. " +
        "Checked here so the error arrives at the line that built the view, naming " +
        "the option: left to the first search it surfaces as `normalizer is not a " +
        "function` from inside this library, in whatever module happened to call " +
        "`search` first, which may be nowhere near the mistake.",
    );
  }

  const nameOpts: FormatNameOptions = {
    lang: options?.lang ?? "fr",
    fallback: options?.fallback ?? "fr",
  };
  // Copied, not aliased. A `Dataset` is frozen and documented as holding its
  // resolved options and no state, and keeping the caller's array by reference
  // breaks both: `inc.push("wilaya")` after the fact would change what a frozen
  // view searches. The Python twin already took a `tuple(include)` snapshot, so
  // aliasing here was also the two languages disagreeing.
  const include = options?.include === undefined ? undefined : [...options.include];
  // `searchWeights` is read and never stored onwards, but a caller who mutates
  // the object they passed has the same expectation about it, and one frozen
  // copy per view is cheaper than explaining the difference.
  const weights =
    options?.searchWeights === undefined ? undefined : Object.freeze({ ...options.searchWeights });
  const threshold = options?.threshold;

  return Object.freeze<Dataset>({
    formatName: (record) => formatName(record, nameOpts),
    search: (query, opts) => {
      // Built by assignment rather than by conditional spread. Under
      // `exactOptionalPropertyTypes` an optional property may not be *assigned*
      // `undefined`, so `{ ...opts, kinds: opts?.kinds ?? include }` does not
      // type-check when `include` is unset -- and the spread form that does
      // (`...(x !== undefined && { kinds: x })`) is the same construct
      // `indexes.ts` calls out for widening a field it must not widen.
      const merged: SearchOptions = { ...opts };
      if (merged.kinds === undefined && include !== undefined) merged.kinds = include;
      if (merged.boost === undefined && weights !== undefined) merged.boost = weights;
      if (merged.threshold === undefined && threshold !== undefined) merged.threshold = threshold;
      return search(normalizer === undefined ? query : normalizer(query), merged);
    },
    byWilaya,
    findByPostalCode,
    findCommunesByName,
    getCommune,
    getCommunes,
    getCommunesOfWilaya,
    getDaira,
    getDairas,
    getDairasOfWilaya,
    getWilaya,
    getWilayas,
  });
}
