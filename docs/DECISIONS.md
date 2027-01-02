# Decisions

Architecture decision records for `algeria-wilayas-communes`. Newest last. Each entry states the
decision, what forced it, and what was given up — so a future reader can tell a deliberate choice
from an accident.

---

## ADR-001 — The root entry is pure v2; `/legacy` is pure v1

**Status:** accepted (v2.0.0)

v1 and v2 both want the names `getWilayas`, `getDairas` and `getCommunes`, with different return
shapes, and **a module can export only one binding per name.**

Two compromises were rejected:

- **A mixed root** — v2 owning the named exports while the default export object stays v1 — ships
  two different APIs from one module, so `import { getCommunes } from "pkg"` and
  `import dz from "pkg"; dz.getCommunes()` return different shapes from the same entry point.
  Worse, it makes the failure **silent**: a v1 caller who upgrades and keeps their named import
  gets v2 objects, and `c.wilaya_fr` quietly reads `undefined` — in production, far from the
  upgrade.
- **Dual-shape records** — attaching v1 snake_case aliases as non-enumerable getters — genuinely
  makes both `c.nom_fr` and `c.name.fr` work, but **object spread is ubiquitous in JavaScript** and
  `{...commune}` silently drops non-enumerable aliases. A compatibility shim whose own failure mode
  is silent and spread-dependent is worse than a clean break. It also costs memory and construction
  time on 1541 objects, forever.

**Decision.** The root is pure v2. `/legacy` is pure v1, byte-exact, including its own default
export object, and is **permanent** — never removed for the life of the v2 line. The migration is
a one-line, mechanical import change, and semver is the real protection: a user pinned to `^1.0.0`
never receives v2 at all.

**The root ships no default export.** This is the load-bearing detail. In ESM, importing a default
that does not exist is a **link-time error** — `The requested module does not provide an export
named 'default'` — raised before a single line of user code runs. So the one population that would
otherwise fail silently gets a loud, immediate error instead. *A loud failure at import beats a
silent one at property access.*

---

## ADR-002 — Only `getAll` and `findCommune` are shimmed at the root

**Status:** accepted (v2.0.0) — refines ADR-001

The v2 core already owns `byWilaya` and `findByPostalCode` at the root, with v2 return shapes.
The original plan re-exported v1 versions of those two names from the compatibility module, which
is an impossible duplicate export and would in any case contradict ADR-001.

**Decision.** The root shims are **`getAll` and `findCommune` only** — the two v1 names the v2 API
never claimed. `byWilaya` and `findByPostalCode` stay pure v2 at the root. All seven v1 functions
remain available, unchanged and untagged, at `/legacy`.

**Given up:** a v1 caller of `byWilaya` or `findByPostalCode` who imports from the root now gets v2
shapes rather than a deprecation warning. That is ADR-001's trade taken to its conclusion, and it
is the same one-line fix as every other v1 call site: import from `/legacy`.

---

## ADR-003 — Wilaya codes are numbers in TypeScript, padded strings in JSON

**Status:** accepted (v2.0.0)

v1's `code` was the padded string `"16"`. v2's `WilayaCode` is the **number union `1..69`**, with
the padded official form derived as `Wilaya.codeText`. The reform work was originally specified in
padded strings throughout, which would have introduced a second code namespace and forced callers
to bridge between `getWilaya(59)` and `resolveLegacyWilaya("59")`.

**Decision.** One namespace. The public reform API uses numbers like the rest of v2 —
`REFORM.newWilayas[0].code === 59`, `getWilaya(59)?.parentWilaya`, `resolveLegacyWilaya(68) === 17`,
`resolveCurrentWilaya(17)` → `[17, 68, 69]`. The hand-edited `data/raw/reform.json` keeps padded
strings, because that matches `data/algeria.json`'s own `code` field and the Journal Officiel's
notation; the build converts on emit.

**Migration trap worth repeating:** `` `${w.code}` `` yields `"1"` where v1 yielded `"01"` —
silently, and exactly where it matters (postal prefixes, plate numbers). Use `codeText`.

---

## ADR-004 — The nested daïra keeps its on-disk key order

**Status:** accepted (v2.0.0)

`packages/js/index.d.ts` declares `nb_communes` **before** `communes` on the nested `Daira`;
`data/algeria.json` on disk has `communes` **before** `nb_communes`. Only one can be reproduced by
the legacy projection.

**Decision.** On-disk order wins. The binding constraint is that
`JSON.stringify(legacy.getAll())` must equal the contents of `data/algeria.json` byte for byte —
`data/*.json` is a published contract consumed over jsDelivr and by the jq, Python and Java
examples in the README, and people do serialize these records. A TypeScript interface imposes no
runtime key order, so nothing is lost by declaring one order and emitting the other. A deep-equality
test pins it so it cannot drift.

---

## ADR-005 — The 58→69 parent mapping ships unfilled, and the derived API throws

**Status:** accepted (v2.0.0)

Loi 26-06 (JO n°25, 5 April 2026) raised Algeria from 58 to 69 wilayas. The transfer of powers is
progressive through 2026-12-31, so both maps are operationally live and consumers need to translate
between them. **But the *wilaya mère* mapping does not exist anywhere in the dataset** — verified by
exhaustive key search: zero `mere`/`parent`/`legacy`/`ancien`/`rattach`/`delegue` keys at any
nesting level in `data/algeria.json`.

Two derived signals exist and they **contradict each other**. Postal-code prefixes (the communes of
the new wilayas still carry their old prefixes) and shared daïra names corroborate on 3 of 11 rows,
disagree on 2, and say nothing about the other 6. Neither is a source.

**Decision.** `data/raw/reform.json` ships with all 11 `parentCode` values `null`, every `source`
`null`, every `confidence` `"unverified"`. The whole pipeline, types, API and build gates ship;
**zero guessed values ship.** The maintainer fills it from the text of the law, one line at a time,
each with a citation. Repo invariant #2 — *never invent a data record* — applies: the parent mapping
**is** a data record, and it **is** missing.

Getting this wrong is worse than shipping nothing. A wrong `parentWilaya` silently misroutes real
postal mail and real government paperwork, with the full authority of a package that advertises
itself as handling the transition correctly.

**Consequences, all deliberate:**

- `REFORM` is **always exported and always readable**, including `mappingComplete: false`. Reading
  the law reference and the dates must never throw — those facts are known.
- `parentWilaya` is **absent** on codes 1–58 and **present and `null`** on 59–69. *`undefined` means
  the question does not apply; `null` means the question applies and we do not yet know the answer.*
  It is a field read, not a lookup, so it does not throw.
- `resolveLegacyWilaya`, `resolveCurrentWilaya` and any `asOf: "58"` call throw
  `ReformMappingUnavailableError` — they are **exported unconditionally** and refuse to answer,
  rather than being omitted. A conditionally-present export would make the emitted `.d.ts` differ
  between a filled and an unfilled checkout, so `tsc`, `publint` and `attw` would give different
  results from the same source tree; and filling the mapping would then make the API *appear* in a
  patch release. This does not contradict the "a miss returns `T | undefined`" invariant: a miss is
  *"you asked a valid question and the answer is nothing"*; this is *"the library cannot answer at
  all"* — and encoding it as `undefined` would make it indistinguishable from **"no parent"**, the
  precise wrong answer being guarded against.
- The postal-prefix cross-check is a **build warning that can never fail the build.** The prefix
  disagrees with the commune's own wilaya code for **94 of 1408** communes in wilayas 1–58 —
  **6.7 %** — on data we know is correct. A rule that wrong cannot be an assertion: the first
  maintainer to enter a correct-but-prefix-divergent value would be told by a red CI run that the
  Journal Officiel is wrong. There is deliberately no flag that turns it into a hard failure.
  *(The 94 of 1408 is the figure as measured for this decision. It has since moved; see
  "Recorded, deliberately not fixed" at the end of this file.)*

**Two gaps in this argument, recorded rather than glossed:**

- **The "red CI run" above does not exist yet.** `.github/workflows/ci.yml` runs `jq`,
  `check-jsonschema` and `shared/validate.py` only — there is no Node job, so `pnpm build:data`,
  the R1–R5 assertions, the test suite and the `data/` byte-identity gate are all **local-only**
  today. The schema step added alongside this ADR does *not* close the gap: a filled
  `"parentCode": "03"` is schema-valid, because the schema checks shape, not provenance. Session 6
  owns the CI matrix; until it lands, the assertions gate a developer's machine and a reviewer's
  attention, not a pull request.
- **`/legacy` is not resolvable yet.** `packages/js/package.json` still exports only `"."` and
  `"./data/*"`. Every `@deprecated` tag and every sentence above points at
  `algeria-wilayas-communes/legacy`, which currently throws `ERR_PACKAGE_PATH_NOT_EXPORTED`.
  Session 4 assembles the `exports` map and the dual build; the source, the tests and the
  guarantees are in place ahead of it.

---

## ADR-006 — One canonical example across all documentation

**Status:** accepted (v2.0.0)

**Decision.** Every `@example`, doc snippet and illustrative test uses one dataset row: wilaya
**19** Sétif (`codeText` `"19"`, 20 daïras, 60 communes), daïra **`"19-ain-azel"`** (Ain Azel, 4
communes), commune **`"19-ain-azel-ain-lahdjar"`** (Ain Lahdjar), postal code **`"19018"`**.

A reader learns the shape once. Mixed examples make every module look like a different dataset.

Four exceptions stay, because in each the specific value *is* the fact being shown: the frozen v1
README examples (`16`, `"16000"`, `"adrar"`), which are pinned as tests; `16` → `Algiers`, the only
record in 2168 where `nom_en !== nom_fr`; `6` → `codeText` `"06"`, which is why `codeText` exists;
and the reform API, where `parentWilaya` only exists on codes 59–69 and `68`/`69` under `17` Djelfa
is the one candidate row showing a single mère splitting into two — the reason
`resolveCurrentWilaya` returns an array.

---

## ADR-007 — Supplying a `parentCode` is what costs a citation

**Status:** accepted (v2.0.0) — closes a hole in ADR-005

The first implementation gated only on `confidence`: a row claiming `"confirmed"` had to carry a
`source` and a `parentCode`. That is one-directional, and the hole it left is the exact one the
design exists to close. `parentWilaya` is a **plain field read** on the `Wilaya` record — it does
not consult `confidence`, it does not throw, and it is served to every consumer the moment a
non-null `parentCode` is emitted, even while `mappingComplete` is still `false` and both resolvers
are still refusing to answer.

A row left mid-transcription as `{ parentCode: "03", source: null, confidence: "unverified" }`
therefore built clean and shipped `getWilaya(59).parentWilaya === 3` — a guess, carrying the full
authority of a package that advertises itself as handling the transition correctly. Reproduced
before fixing. The postal-prefix warning (W1) cannot catch it either: a guess taken *from* the
postal prefix agrees with the postal-prefix cross-check by construction, so W1 stays silent on
precisely the case that matters.

**Decision.** The rule is symmetric. Supplying a parent is the act that requires the citation, not
labelling it `"confirmed"`: a non-null `parentCode` must carry a non-empty `source` and a
`confidence` other than `"unverified"`. Together with the original check, a value can only reach
`parentWilaya` sourced.

This also matters because the "all 11 are still null" tripwire in `tests/reform.test.ts` is
expected to be rewritten by the very commit that fills the first row. After that commit the build
assertions are the only thing standing between rows 2–11 and a guess.

---

## ADR-008 — Inlined TS literals cost ~4.7× `JSON.parse`; the fix is deferred

**Status:** accepted (v2.0.0) — the measurement is binding, the remedy is not taken yet

Sessions 2, 4 and 6 all assert, in prose, that v2 "kills the 1.10 ms first-call parse" because
inlined TypeScript constants are evaluated by the JS engine during module evaluation rather than by
a `JSON.parse`. **Measured, that is backwards.**

Isolated, both payloads pre-read into memory, no disk I/O in the timed region (Node v22.18.0):

| | bytes | cost |
|---|---|---|
| `JSON.parse(communes.json)` | 559,881 | ~1.3 ms |
| evaluating the `COMMUNES` literal | 237,041 | ~6.0 ms |

The JS literal is **less than half the bytes** and still costs **4.5–4.9×** more. V8's JSON parser
is specialised; object-literal compilation is not.

End to end, from `pnpm bench` on this checkout — cold is import + first call, reported separately
because v1 and v2 pay it in different places:

| op | v1 import | v1 first | **v1 total** | v2 import | v2 first | **v2 total** |
|---|---|---|---|---|---|---|
| `getWilayas()` | 1.92 | 0.12 | **2.04 ms** | 7.54 | 0.11 | **7.65 ms** |
| `getCommunes()` | 1.89 | 3.49 | **5.38 ms** | 7.43 | 0.04 | **7.48 ms** |
| `getAll()` | 1.90 | 1.96 | **3.85 ms** | 7.46 | 1.30 | **8.76 ms** |
| `findByPostalCode()` | 1.92 | 3.65 | **5.57 ms** | 7.68 | 0.38 | **8.05 ms** |
| `findCommune()` | 1.92 | 3.66 | **5.58 ms** | 7.69 | 1.23 | **8.93 ms** |

**v2's cold path is slower in every row**, and worst where v1 was fastest — `getWilayas()` costs
3.7× more, because v1 parsed only the 13 kB wilaya file while v2 evaluates the whole 578 kB bundle
whatever you asked for.

**Decision.** Publish the regression. `benchmarks/run.mjs` reports both halves of the cold cost and
the honest total; session 6's README table shows this direction, not the spec's. The size budgets in
`.size-limit.js` are seeded from measurement for the same reason: normalizing the records cut the
**raw** payload 59 % (559,881 → 229,334 B) but gzip had already collapsed the denormalized
repetition, so the **compressed** size moved by +1.7 %. The spec's "−41 % on communes" and its
26 KB floor do not exist.

> **Re-measured in session 6** (2026-08-31, Node v22.18.0), and the conclusion is unchanged. The
> figures below are session 4's run and are kept as the record of what this decision was made on;
> the numbers the READMEs publish come from the later run and differ only by benchmark variance:
> warm `findByPostalCode` **5.847 µs → 0.031 µs (188.6×)**, root full API **96.92 kB**, and a cold
> path **1.5–3.3×** slower rather than 1.4–3.7×. If the two ever disagree by more than noise, the
> READMEs are the ones that must be right, and this ADR is the thing to re-open.

**What v2 actually won** — all still true, all worth publishing:

- warm `findByPostalCode` **5.92 µs → 0.032 µs (~185×)**, and O(1) instead of O(n), so it stays flat
  inside a consumer's loop;
- it runs in a browser, a Worker, Deno and React Native **at all**, which v1 cannot — no exports-map
  trick fixes `node:fs`, only removing the filesystem read does;
- the metadata split: a wilaya `<select>` costs **2.36 kB** gzip instead of 96.9 kB.

**The remedy, measured and deliberately not taken in this session.** Emitting
`export const COMMUNES = JSON.parse('[…]')` is the documented V8 technique that would recover the
cold path while keeping fs-free portability. It is not free, and both costs are now measured rather
than estimated:

- **Types.** `JSON.parse` returns `any`, so the `as const` literal types disappear. Viable for
  `COMMUNES` and `DAIRAS` with an explicit annotation; **not** for `WILAYAS`, on which `WilayaCode`
  and `NameOf<C>` narrowing depend.
- **Bytes.** It is *larger*: for `COMMUNES`, 46,896 B gzip today as a minified object literal versus
  **49,120 B** as a `JSON.parse` string — a 4.7 % increase, ~2.2 kB, traded for the cold win.

A third option is better on both axes and was not in the spec at all: a **tuple encoding** drops the
repeated keys entirely and measures **41,043 B** gzip, −12.5 % against today *and* a smaller literal
to evaluate. It costs a hand-written row-to-record mapping and changes what `generated/*.ts` looks
like.

Deferred because this session's subject is packaging, and any of the three touches
`scripts/build-data.ts` — the byte-gated emitter behind sessions 2 and 3 — and re-opens every
integrity assertion and the `--check` output contract. **Whichever is chosen needs its own session
and its own ADR.**

> **Taken, 2027-01-02 — see ADR-026.** The tuple encoding shipped, in a slightly stronger form than
> the one measured here (`-20.6 %` rather than `-12.5 %`, by also dropping the `wilaya` and
> `name.en` columns). The prediction above held on bytes within 3 %. It was wrong about the cold
> path only in direction of magnitude: the first call does get slower, by about 1 ms, and the
> module evaluation it replaces gets about 5.5 ms faster, so the regression this ADR resolved to
> publish no longer exists. The `46,896 B` and `41,043 B` figures are session 4's run and are kept
> as the record of what this decision was made on.

What is not acceptable is repeating the original claim: it is exactly the kind of assertion a
sceptical reader benchmarks and catches, which the spec itself warns about for the warm path.

---

## ADR-009 — Three standalone tier entries; `/lite` is not shipped

**Status:** accepted (v2.0.0)

The metadata split (`/wilayas`, `/dairas`, `/communes`) is the headline of the packaging work: a
developer rendering a wilaya `<select>` should download 69 records, not 1541 communes. Two decisions
were forced while implementing it.

**1. The tiers are standalone, not re-exports of `api.ts`.**

Re-exporting looked obvious and is wrong. `api.ts`'s `getWilayas(opts?: AsOfOptions)` calls
`wantsLegacyView(opts)` from `asof.ts`, which imports `generated/communes`. The reference is
unconditional in the module graph even though the *call* is conditional, so **no bundler may drop
it**. Measured: importing `getWilayas` alone from the root is **64.7 kB** gzip; `/wilayas` is
**2.36 kB**. `.size-limit.js` keeps both rows precisely so that comparison cannot rot.

Proven on bytes rather than inferred from the totals — an esbuild bundle of nothing but
`import { getWilayas }`:

| bundle | gzip | corpus-only key `"abelsa"` | commune id `19-ain-azel-ain-lahdjar` |
|---|---|---|---|
| root, full API | 96.9 kB | present | present |
| root, `getWilayas` only | 64.8 kB | **shaken out** | **still present** |
| `/wilayas`, `getWilayas` only | 2.1 kB | absent | absent |

So tree-shaking is working — it removes the 4336-key search corpus and the reform resolvers — and it
still cannot remove the commune table, because `asof.ts` references it unconditionally. The 30×
difference between rows two and three is the entire case for the split.

> **⚠️ Superseded in part, 2027-01-02.** The second row is now **3.06 kB**, not 64.8 kB. "It cannot
> remove the commune table" was half right. `asof.ts` referencing the table unconditionally was
> real, and splitting the record-level views into `asof-records.ts` fixed it — and changed nothing,
> because the binding constraint was elsewhere: `api.ts` ran `Object.freeze(COMMUNES)` at module
> scope, a statement that executes on import and that no bundler may drop. `sideEffects: false` does
> not help, because it permits dropping an unused MODULE and `api.ts` is never unused. Moving the
> freeze to the point where the array is handed out keeps the guarantee and releases the data.
> **The case for the tier split stands on its own** — `/wilayas` is still the smaller import at
> 2.35 kB — but the 30× penalty for using the root was a defect, not a law.

So `src/tiers/{wilayas,dairas,communes}.ts` reimplement their tier over the generated data, behind
thin entry barrels. `tsup`'s `splitting: false` already gives every entry its own copy of everything,
so the duplication costs nothing a shared chunk would have saved. **Given up:** each tier omits
`asOf` (derived over commune re-attribution) and `/communes` omits name search (the normalized
corpus is 109 kB, larger than the commune records). Both live at the root. `tests/entries.test.ts`
pins every overlapping function deeply equal to the root's, because two implementations that
silently diverge is the real cost of this shape.

**2. `/lite` is not shipped.** Seven subpaths, not eight.

The spec describes `/lite` as codes + `fr` names only, dropped from `/communes` by tree-shaking with
`treeshake: true`. **Rollup cannot do that.** Tree-shaking removes unreachable bindings; it cannot
remove `ar` and `en` *properties* from a frozen `as const` array of object literals. `/lite` would
need its own generated data module and a new phase in `scripts/build-data.ts` — the byte-gated
emitter, with 20 integrity assertions and an 80-output `--check` contract.

The spec itself already asks whether `/lite` earns a permanent place, and this session supplies the
number that answers it: at **2.36 kB**, `/wilayas` is roughly a fifth of `/lite`'s projected
12,577 B, and `/lite`'s stated use case is "I only need names for a dropdown". **Removing an export
before 2.0.0 costs nothing; after, it costs a major.** So it is not shipped, and session 6 owns the
cut-down pass with the measurement in hand.


---

## ADR-010 — The cross-language contract is a tier, not a paragraph

**Status:** accepted (v2.0.0)

Two packages describe one dataset. Until now, what they had to agree on lived in three places and
none of them was checkable: the slug rule only in `scripts/build-data.ts`, the normalization rule
only in `packages/js/src/normalize.ts`, and the measured ground truth only in a git-excluded design
document. Porting to Python meant reimplementing all three **by hand, from prose**.

That failure mode is silent. Two normalizers that drift do not crash and do not fail a type check —
every lookup simply misses, and neither test suite notices because each only ever checks itself.

It is not hypothetical. The design document described the slug rule the way it reads in prose:
lowercase, strip accents, drop apostrophes, turn separators into hyphens, collapse, trim. That is
the real rule minus one step — dropping everything outside `[a-z0-9-]` *after* the whitespace pass.
Implemented from that description, two real records come out wrong:

| Record | From the prose | Correct |
|---|---|---|
| `B. B. Arreridj` | `b.-b.-arreridj` | `b-b-arreridj` |
| `Z'barbar (El Isseri )` | `zbarbar-(el-isseri-)` | `zbarbar-el-isseri` |

Two ids in 2099. Nothing crashes, no test fails on its own, and a consumer joining the npm and PyPI
datasets on `id` gets two silent mismatches.

**Decision.** `shared/` is a first-class tier, in three layers:

| Layer | What it is | What it catches |
|---|---|---|
| `shared/contract/*.md` | the rules, and **why** each is the way it is | a reader reimplementing from a misunderstanding |
| `shared/fixtures/*.json` | generated by `build-data.ts`, read by **both** suites | a divergence, in either language, on any covered input |
| `tests/shared-fixtures.test.ts` | asserts the fixtures describe the real shipped API | a fixture hand-edited to make a test pass |

The fixtures are ordinary build outputs — written by `pnpm build:data`, verified by `--check`, swept
for orphans — so a behaviour change that is not reflected in them fails the build. `ids.json` is the
exhaustive slug proof (all 2099). `normalize.json` carries named edge cases plus a SHA-256 of the
sorted key set, so a port can prove all 4336 keys match without shipping a second copy of them.
`search.json` records full ordered results with scores for 35 queries.

`schema/` and `scripts/validate.py` moved into the tier as well, since both were already
language-neutral. `validate.py` moved **byte-identically**, so the standing invariant that it is a
deliberately independent second opinion in another language survives untouched.

**It paid for itself immediately.** The Python port was written against the fixtures and matched on
the first run: 2099 ids, 4336 keys by digest, and all 35 search cases including scores and ordering.

**Given up:** `build-data.ts` now owns files outside `packages/js`, and its `main()` had to become
async — the search fixture is produced by running the real `search()`, which reads the generated
keys, so it must be imported *after* they are written or it would record the previous build.

---

## ADR-011 — The Python root is v2; three v1 names are shimmed; `legacy` holds all seven

**Status:** accepted (v2.0.0) — the Python counterpart of ADR-001 and ADR-002

The same collision as JavaScript, with the same cause: `get_wilayas`, `get_dairas`, `get_communes`
and `find_by_postal_code` exist in both v1 and v2 with different return types, and **a Python module
can bind a name once.** The session spec claimed all seven v1 functions would sit at the top level
beside the v2 API, which is not expressible.

**Decision.** Mirror ADR-002 exactly:

- Those four names mean **v2** at the root — tuples of frozen dataclasses.
- The three v1 names v2 never claimed — `get_all`, `by_wilaya`, `find_commune` — stay at the root
  and emit `DeprecationWarning` with `stacklevel=3`, so the warning points at the caller's line
  rather than at the shim.
- `algeria_wilayas_communes.legacy` exports all seven, in v1 dict shapes, **warning-free**, so a
  consumer who is not ready to migrate pins the old contract with one import change instead of
  suppressing `DeprecationWarning` globally and losing the signal everywhere else.

Both the shims and `legacy` are removed in v3, on the same schedule as the JavaScript side — the two
publish on the same `v*` tag, so the version they name must match.

`find_commune` keeps v1's body in both places: French `nom_fr` substring, `.lower()` on both sides,
unranked, unlimited, `list[dict]`. Routing it through `search()` would change the order, the length
and the element type of a list existing code already iterates and slices — a silent breakage dressed
up as an upgrade.

**One deliberate divergence from v1.** The legacy functions return copies. v1 handed out the live
`lru_cache`d objects, so `get_communes().clear()` permanently corrupted the dataset for every other
consumer in the process. Preserving a hazard is not compatibility worth keeping, and only legacy
callers pay the copy — the v2 API gets the same guarantee for free from frozen dataclasses in tuples.

---

## ADR-012 — `Wilaya.parent_wilaya` is two-state in Python, three-state in TypeScript

**Status:** accepted (v2.0.0)

TypeScript distinguishes three states on `parentWilaya`: **absent** for wilayas 1–58, which have no
parent at all, and **present-and-null** for 59–69, whose parent exists but is not yet published.
That distinction is real and load-bearing — "there is no answer" is not "we do not know the answer."

A frozen dataclass cannot omit a field. Reproducing three states in Python would need a sentinel
object, which then leaks into every type signature, every `repr`, and every consumer's `if`.

**Decision.** `parent_wilaya: int | None`, `None` in both cases. The "absent" state is recovered
exactly by `code <= 58`, which is not a heuristic — it is the definition, since Loi 26-06 created
precisely 59–69. A test pins the equivalence so it cannot rot.

**Given up:** a Python caller cannot tell the two states apart from the field alone and must compare
the code. Given that `REFORM.mapping_complete` is the documented way to ask "is the mapping
available?", and it is `False` today for every one of the 11, nothing real is lost.

---

## ADR-013 — The PyPI wheel ships a sanitized `reform.json`

**Status:** accepted (v2.0.0) — refines ADR-005

ADR-005 refuses to publish the unverified candidate mères, and `publish-npm.yml` enforces it by
deleting `data/raw/` before packing. `publish-pypi.yml` copies all of `data/` and **was shipping
them**: the stub's 11 `todo` strings spell out a postal-prefix candidate for each new wilaya.

Python cannot simply drop the directory the way npm does. By PY-D2 there are no generated `.py` data
literals, so `_reform.py` reads `data/raw/reform.json` at run time; deleting it would mean a filled
mapping never reaches PyPI users at all.

**Decision.** The publish workflow **sanitizes** rather than deletes: `en-overrides.json` is removed
(the one exonym is derived from the data at index time and the file is not needed at run time), and
`reform.json` is rewritten without its `todo` and `$comment` keys. The wheel carries the mapping
machinery and the metadata, and none of the guesses.

A disclaimer attached to a guess is still a guess once it is inside a package, which is the whole
point of ADR-005.

---

## ADR-014 — `requires-python` was a lie; the floor is 3.9

**Status:** accepted (v2.0.0)

The Python package declared `requires-python = ">=3.8"` while its loader was built on
`importlib.resources.files`, **added in 3.9**. pip honoured the declaration: on 3.8 the install
succeeded and the first call raised `ImportError: cannot import name 'files'`.

**Decision.** `>=3.9`, with per-version classifiers for 3.9–3.13 and a CI matrix that matches.
Declaring support for a runtime the code provably cannot run on is worse than dropping it — the
resolver now refuses the install and says why, instead of deferring the failure to import time.
Python 3.8 reached end of life in October 2024.

**`slots=True` was considered and rejected**, so nobody re-opens it. It is the shape the record
model wants, but it landed in `dataclasses` in 3.10. The memory it costs to go without is
**bounded** — 2168 records, so a `__dict__` per instance is a few hundred KB, noise beside the
parsed JSON already resident. The install-base cost of dropping 3.9 is *not* bounded: it is every
user on a distro Python. And `slots=True` is a pure optimization with no API effect, so it drops in
unchanged the moment the floor moves.


## ADR-015 — One `v*` tag publishes both registries; changesets versions but never publishes

**Status:** accepted (v2.0.0)

`.github/workflows/publish-npm.yml` and `.github/workflows/publish-pypi.yml` **both** trigger on
`push.tags: ["v*"]`. Pushing `v2.0.0` publishes `algeria-wilayas-communes@2.0.0` to npm **and**
`algeria-wilayas-communes==2.0.0` to PyPI, from the same commit, carrying the same `data/`. Versions
are locked in lockstep by construction, and neither workflow knows the other exists.

**That coupling is load-bearing and invisible in the YAML.** Adopting changesets — a tool whose
entire job is to compute versions and push tags — is exactly the change that breaks it silently.
This ADR records the shape chosen so it is not relitigated.

**Decision.** `@changesets/cli` owns the version number in `packages/js/package.json` and
`packages/js/CHANGELOG.md`, and nothing else. `.github/workflows/release.yml` runs
`changeset version` on `main` and opens a "chore: version packages" PR. It has **no `publish:`
input**. A human merges that PR and pushes the tag by hand; the tag is the only thing that publishes.

Three reasons, in the order they bind:

1. **The dataset is the product.** Someone comparing `algeria-wilayas-communes@2.1.0` on npm with
   `==2.1.0` on PyPI must be able to assume they hold the same 1541 records. A shared version number
   is the only thing that makes that promise visible from the outside. ADR-010 built the `shared/`
   tier to make the two implementations agree; this keeps the two *releases* agreeing.
2. **`packages/python` is not a pnpm workspace member**, so changesets cannot see it and could never
   publish it. Any design where changesets publishes npm directly needs a second, divergent path for
   PyPI — two release mechanisms for one release.
3. **The cost is accepted and named.** A JS-only fix bumps the Python package too and ships a
   version whose only change is the version. For a dataset library releasing a handful of times a
   year, that is cheaper than explaining a version skew to a user who found one.

**This is not hypothetical — the skew has already happened.** Checked against the live registries
while writing this ADR: npm carries `algeria-wilayas-communes@1.0.0` and PyPI carries `1.1.0`. Two
registries, one name, two different version numbers, and nothing in the repo noticed. A user who
pinned `1.1.0` in `requirements.txt` and `^1.0.0` in `package.json` believes they hold the same data
and cannot check. `v2.0.0` re-synchronizes them from one tag, and the header comment now in both
publish workflows is what stops it drifting again.

**Rejected: separate `js-v*` and `py-v*` tag prefixes**, with changesets publishing npm on merge and
PyPI triggered separately. It doubles the release ceremony, removes the same-number-same-data
guarantee, and requires editing the `on.push.tags` filter in **both** publish workflows — the exact
silent breakage this ADR exists to prevent. Revisit only if the JS and Python APIs genuinely diverge
in cadence, which after session 5 they do not.

Both publish workflows now carry a header comment naming the shared trigger and pointing here,
because the next person to edit one of them will not read this file first.

**Not changed:** `publish-pypi.yml` still authenticates with `PYPI_TOKEN` rather than Trusted
Publishing (ADR-013 has the reasoning and the three-step path back), and neither publish workflow
gets a `concurrency` block — cancelling a half-finished publish is how one registry ends up with a
version the other never receives. `ci.yml` does get one.

---

## ADR-016 — The pre-2.0.0 export-surface pass: one addition, three deliberate holds

**Status:** accepted (v2.0.0)

> Every exported symbol must be supported for the life of the major version. Adding an export is
> cheap today and expensive forever; **removing one is free today and costs a major after 2.0.0.**

The pass was run over the seven published subpaths (`.`, `/wilayas`, `/dairas`, `/communes`, `/zod`,
`/legacy`, `/data/*`), the 25 runtime exports of the root, its type exports, and the 30 names Python
exports. For each symbol: *who calls this, and what breaks if it is not there?* Outcome below —
recorded even where the answer was "keep", because a decision that is not written down gets
relitigated in six months by someone who does not know it was already made.

**1. `/lite` — already closed, stays closed.** ADR-009 settled it: Rollup cannot drop `ar`/`en`
*properties* from a frozen `as const` array, so `/lite` would need its own generated data module and
a new phase in `scripts/build-data.ts`. The measurement that answers the spec's own question is
`/wilayas` at **2.36 kB** gzip against `/lite`'s projected 12,577 B. Seven subpaths, not eight.

**2. `MatchedLang` is now exported — the one addition.** It appears in the public shape of
`SearchResult.matched`, so it is **already frozen for the life of the major** whether or not it has
a name: a consumer can reach it as `SearchResult["matched"]` today, and changing it would break them
either way. Exporting it therefore adds no liability that the structural position had not already
committed to; it only removes an inconsistency, since the exactly parallel `SearchKind` — a string
union in the public `SearchResult.kind` position — *was* exported. This is the whole reason the pass
happens before the tag: after 2.0.0 the inconsistency would be permanent.

**3. The five count constants stay unexported.** `WILAYA_COUNT`, `DAIRA_COUNT`, `COMMUNE_COUNT`,
`POSTAL_CODE_COUNT` and `MISSING_POSTAL_CODE_COUNT` exist in `generated/meta.ts` and are not
re-exported from any entry. They are **merely nice**: every one is a `.length` away
(`getWilayas().length`), and exporting them creates a second source of truth that can disagree with
the array it counts. `DATA_VERSION`, `SOURCE_LAW` and `LAST_VERIFIED` stay exported, because those
are *not* derivable from the data — they are the provenance claim itself. (Python does export the
counts, from `_constants.py`. The asymmetry is noted rather than fixed: removing them there would be
a break for a package whose README already documents them, and adding them to JS to match would be
adding five permanent exports to fix a cosmetic difference.)

**4. `getDaira(id)` keeps its missing `AsOfOptions` — deferred, not overlooked.** `getWilaya`,
`getCommune`, `getWilayas`, `getDairas` and `getCommunes` all take `opts?: AsOfOptions`;
`getDaira(id)` does not, so there is no way to ask for a daïra's re-attributed record by id even
though `getDairas({ asOf: "58" })` rewrites exactly that field. Held for three reasons: the path is
**unreachable today** — every `asOf: "58"` call throws `ReformMappingUnavailableError` while the
mapping is unfilled (ADR-005); the fix is not one line but a new lazy `daira58Idx` in `asof.ts`,
which changes the exact lazy-structure count that `pnpm bench:import` probes; and **adding an
optional parameter is a minor, not a major**, so unlike an export it loses nothing by waiting. It is
the one item on this list that is genuinely cheaper later.

**5. `/zod`'s `addressSchema` drag stays documented, not split.** `addressSchema` validates commune
membership, so it imports the commune tier, so a consumer importing only `postalCodeSchema` still
downloads the 1541-record table: measured **48.81 kB** against **48.93 kB** for the whole module —
importing one schema saves 0.12 kB. Splitting it would fix that and add a **permanent public
subpath**, which is a worse trade than a documented footnote for a module whose realistic consumer
wants `addressSchema` anyway. `.size-limit.js` keeps the row so the comparison cannot rot.

**Kept without change:** all seven subpaths; the two root v1 shims `getAll` and `findCommune`
(ADR-002); all eight v1 type names at the root, three of them aliased `V1*` (ADR-001); `/legacy`'s
default export; and `exports["./data/*"]`, which is byte-identical to v1 and serves consumers who
never touch npm at all.

## ADR-017 — npm publishes via Trusted Publishing; the token path never worked

**Status:** accepted (v2.0.0) — requires a one-time setup on npmjs.com before the first tag

`publish-npm.yml` no longer carries `NODE_AUTH_TOKEN`. It publishes with npm **Trusted Publishing**
(OIDC): the runner presents its GitHub identity, npm mints a short-lived credential, and no
long-lived secret exists to leak, rotate or expire.

**The evidence, because this was diagnosed rather than assumed.** From `gh run list` and
`gh api .../actions/secrets`, all 2026-07-21 UTC:

| time | event |
|---|---|
| 2026-07-20 23:49 | `NPM_TOKEN` created |
| 00:30 | tag `v1.0.0` → PyPI **published**, npm **failed** with `npm error code EOTP` |
| **00:59:04** | **npm 1.0.0 published by hand**, with an interactive OTP |
| 00:59:44 | `NPM_TOKEN` rotated, 40 seconds later |
| 01:08 | tag `v1.1.0` → PyPI **published (1.1.0)**, npm **failed with EOTP again** |

So the automated npm publish has **never once succeeded**. `1.0.0` on npm exists only because a
human ran `npm publish` locally. That is the whole mechanism behind the version skew ADR-015
records: PyPI advanced to 1.1.0 on the same tag that left npm at 1.0.0.

**Why rotating the token did not and could not help.** `EOTP` means npm demanded a one-time
password, which no unattended runner can supply. It is a property of the token's *type* and the
account's 2FA policy, not of its age — so a fresh token of the same kind fails identically. Reaching
for "the token must have expired" is the natural reading and it is wrong; the 90-day clock was never
the constraint. A third tag with a fourth token would have failed the same way.

**Why not simply a classic Automation token.** Those do bypass 2FA and would work today, but npm is
actively restricting 2FA-bypass tokens for publishing — the CLI prints the deprecation notice
unprompted. Choosing the mechanism being phased out, in the session whose subject is longevity,
would be the wrong trade for the sake of ten minutes.

**Costs, accepted.** Trusted publishing requires npm CLI **≥ 11.5.1**, which no Node release bundles
yet, so the workflow upgrades npm explicitly and asserts the floor — a clear failure at that step
beats an EOTP later that names the wrong cause. And it requires a **one-time setup on npmjs.com**
(package → Settings → Trusted Publisher → GitHub Actions, naming this repository and
`publish-npm.yml`). Until that exists the publish step fails loudly with an auth error rather than
publishing something wrong, which is the correct behaviour for an operation npm allows you to undo
for 72 hours and PyPI never lets you redo at all.

**The PyPI side is unchanged and still uses `PYPI_TOKEN`** (ADR-013), which has worked on both tags.
Moving it to trusted publishing is the same shape of change and is worth doing — but it needs its
own TestPyPI dry run first, and doing both in one release would mean neither registry had a proven
path. One at a time.

## ADR-018 — The daira layer carries a name-join artifact; the audit ships before the fix

**Status.** Accepted. Detector landed, corrections deferred to a dedicated release.

**Context.** `data/algeria.json` inherited its trilingual names and postal codes from the
community corpus `othmanus/algeria-cities`, joined on commune name. The ids contract already
establishes why that is dangerous: 1541 communes carry only 1500 distinct French names, and 558
(wilaya, daira) pairs carry only 545 distinct daira names (`shared/contract/ids.md`). A
name-keyed join against data that ambiguous does not fail loudly — it silently drags a
homonym's wilaya, daira and postal code across together.

`scripts/audit-postal-attribution.mjs` now looks for the two shapes that leaves behind.

**Detector 1 — foreign shared postal codes.** 36 communes in wilayas 01–48 carry a postal code
that is also held by a same-named commune in a different wilaya, with a prefix that is not their
own wilaya's. It is restricted to 01–48 on purpose: for wilayas 49–58 (Loi 19-12) and 59–69
(Loi 26-06) a foreign prefix is *correct*, because a wilaya carved out of an older one inherits
the parent's postal space and Algérie Poste has not renumbered. 164 rows there carry a foreign
prefix, and 14 of those also share their code, so they would match the full signature and be
reported as defects.

This supersedes part of `docs/DATA_PROVENANCE.md`. That document described all 94
prefix-divergent rows in wilayas 1–58 as "known to be correct" and used the 6.7% figure to
justify keeping the prefix cross-check a warning. The 58 rows in wilayas 49–58 do support that.
The 36 in 01–48 do not: **every one of them** correlates with a shared postal code, and in 30 of
the 17 shared codes every sharer carries the same name. That is not a coincidence, it is a join.

**Detector 2 — invented daira containers.** The expensive half. A daira holding exactly one
commune, whose name is also a daira of another wilaya where it is larger. 39 candidates. This
matters more than the postal codes because `commune id = <padded wilaya>-<slug(daira)>-<slug(commune)>`,
so an invented container mints a **wrong, stable, public id**.

Verified by hand against independent sources, two examples of each outcome:

| record | shipped | sourced | verdict |
|---|---|---|---|
| `Aïn El Turck`, Oran | daira `Bouira`, code `10033` | daira `Aïn El Turck`, code `31300` | defect |
| `El Marsa`, Alger | daira `El Marsa`, code `02015` | daira `Dar El Beïda`, code `16111` | defect |
| `Hammamet`, Alger | daira `Bir Mokadem`, code `12016` | daira `Chéraga`, code `16060` | defect |
| `Sidi Abderrahmane`, Tiaret | daira `Tenes`, code `02066` | daira `Aïn Kermes`, code `14028` | defect |
| `Sebdou`, Tlemcen | daira `Sebdou`, code `13006` | daira `Sebdou`, code `13006` | **correct** |

Oran is the clearest case: officially 9 daïras and 26 communes. We ship 10 daïras — the extra is
a one-commune `Bouira` — while Oran's real `Aïn El Turck` daïra sits at 3 communes instead of 4,
missing its own seat. Annaba is the same shape: 7 shipped where 6 is correct, and removing the
one-commune `El Eulma` yields exactly 6 daïras and 12 communes.

**Why detector 2 reports candidates and not defects.** Three different things produce that shape
and only one is a bug: a genuine phantom; a **reform split**, which `note_daira` in
`data/algeria.json` already documents as expected and which is exactly what `Sebdou` turned out
to be (its namesake in new wilaya 61 is the other half); and a genuine homonym, which is the
premise of the ids contract. Separating them needs an external source per record. A detector that
called all 39 defects would be wrong about at least one, and the project's governing rule is that
we do not guess.

**Decision: a correction LEDGER, not dozens of hand-edits.**

**26 of the 36 rows are now sourced and corrected.** The mechanism matters more than the
count:

- `data/raw/postal-corrections.json` holds one entry per correction, each carrying `dairaFrom`
  → `dairaTo`, `postalCodeFrom` → `postalCodeTo`, a **citation**, and a confidence. It is
  hand-maintained and never written by a generator, like `en-overrides.json` and `reform.json`.
- `scripts/apply-corrections.mjs` applies it to `data/algeria.json`, re-parenting the commune,
  deleting a container the move empties, and recomputing every denormalized counter. Idempotent,
  with a `--check` mode, and it also supports a **postal-only** correction where the daira is
  genuine (Ghardaïa's `Mansoura` is that case — officially spelled `Mansoura`, so our `Mansourah`
  is a transliteration variant and not a phantom at all).
- `scripts/build-data.ts` asserts **A21–A24**: each entry resolves to exactly one commune, in
  `dairaTo`, with `postalCodeTo`; `dairaFrom` no longer holds it and was not left empty; and
  every entry carries a source. The ledger is the specification, the data is the state, and the
  build fails in **either** direction. All four were verified by tampering.

**Why the correction goes into `data/algeria.json` rather than staying an in-memory overlay.**
That file is itself published — jq users and CDN consumers read it off jsDelivr. An overlay
applied only at build time would leave the packages right and the raw JSON wrong, with nothing
reporting the split.

**What changed.** 591 → **566** daïras: 25 invented one-commune containers removed. Communes
**unchanged at 1541** — nothing deleted, 25 records re-parented. Postal codes 1514 → **1493**.

> The 566 above is the figure as of ADR-018. **ADR-024 later took it to 558**, by moving
> fourteen communes into the wilaya the law puts them in — which collapsed eight daïra entries
> that had only ever been split because of the misplacement.

The most telling number: **shared postal codes fell from 38 to 17.** More than half of what this
dataset documented as "codes shared by several communes" was not a feature of Algerian postal
geography at all — it was the join artifact. And **zero** codes are now shared by two communes of
the same wilaya.

Six wilaya daïra counts now match the official figures they previously contradicted:

| wilaya | shipped | now | official |
|---|---|---|---|
| 16 Alger | 15 | **13** | 13 |
| 31 Oran | 10 | **9** | 9 |
| 23 Annaba | 7 | **6** | 6 |
| 36 El Tarf | 9 | **7** | 7 |
| 38 Tissemsilt | 10 | **8** | 8 |
| 48 Relizane | 16 | **13** | 13 |

**`null` now has two causes, and the docs say which.** 27 communes were never published with a
code; **21 were withdrawn** because they shipped a code belonging to another wilaya's commune.
Only 5 corrections carry a sourced replacement code; the daira was sourceable far more often
than the code, because French Wikipedia's "Daïras de la wilaya de X" pages are systematic while
its commune infoboxes carry postal codes only sometimes.

Withdrawal was chosen over leaving a known-wrong value, and over inventing a plausible one. Two
withdrawals are deliberate retreats rather than absences: Alger's `Hammamet`, whose sourced
`16060` would have created the dataset's only same-wilaya shared code, and Mascara's `Ain Fares`,
whose source offers `29140` and `29530` and settles neither.

**Independently verified, and it changed the result.** All 26 entries were re-checked by a fan-out
of independent verifiers, each prompted to REFUTE rather than confirm.

**0 of 26 daïra verdicts were refuted.** The id-affecting half of this work — the half that is
permanent — is independently corroborated. That is the result worth having.

The postal half did not survive as well, and the failure mode is instructive. This column holds
**one numbering family**: 1470 of 1493 codes are `NN0xx`, the 23 exceptions being `NN1xx` clusters
in wilayas 05, 15, 16 and 19. Algeria also uses a 100-increment locality numbering — the family in
which Bouhadjar is `36300`, while this dataset records it as `36005`. Three codes written here came
from that other family, and each was the **only** non-`NN0xx` code in its whole wilaya: `31300`
(Aïn El Turck), `44240` (Aïn Soltane), `30120` (Aïn Beïda). All three are withdrawn.

The same test worked in the other direction, replacing two values that were wrong with two that
fit: `26036` for Ouled Brahim and `36011` for Aïn Kerma, the latter slotting exactly between this
dataset's Aïn El Assel `36010` and Asfour `36012`.

The lesson is a sourcing rule, now written into `docs/DATA_PROVENANCE.md`: a candidate code needs
an external citation **and** agreement with the family its wilaya already uses. "The prefix matches
the wilaya" is what produced the `36330` error and is not sourcing. Verifiers also proposed codes
for 13 of the withdrawals, mostly from aggregator lists; those are recorded in the ledger as
**leads**, not written, because supplying a value requires a citation.

**What is left, and it is a different shape now.** The audit reports **10** rows, down from 36 —
and **`PHANTOM_DAIRA` is 0**. Every invented container in wilayas 01–48 is gone; all 10 remaining
rows are `POSTAL_ONLY`, meaning the daïra is genuine and only the postal code came from a
homonym. That matters because `POSTAL_ONLY` rows do **not** affect ids: fixing them later is a
field correction, not a breaking change, so they no longer have to be done before v2.0.0.

Detector 2 still reports **15** container candidates, down from 39. Most sit in wilayas 49–69,
which detector 1 must exclude, and each still needs a source before it is called a defect — a
documented reform split looks identical, as `Sebdou` demonstrated. One known case is
`Souk El Had` in Relizane, inside a container named `Thenia` that Relizane does not officially
have; its real daïra is not yet sourced, so it is left alone.

A21 cannot be promoted to a hard failure on the artifact signature until the remaining 10 are
resolved.

## ADR-019 — The MCP server is its own package, and is NOT on the `v*` tag

**Status.** Accepted. Package built and tested; release path deliberately left open.

**Context.** An MCP server makes the dataset callable by an assistant instead of recalled by
one, which matters more here than for most data: a model asked about Algeria's wilayas answers
**58** with confidence, because that was true from 2019 until April 2026 and is what nearly
every page on the open web still says.

**Why not a second `bin` on `algeria-wilayas-communes`.** That was the cheaper option and it
was rejected. The library's **zero runtime dependencies** is a headline property — it is why it
works unchanged in a browser, a Worker, Deno and Bun, and `packages/python` goes as far as
hand-rolling a bounded Levenshtein rather than taking a fuzzy-matching dependency. The MCP SDK
would be that package's first `dependencies` entry, inflicted on every consumer who only wanted
`getWilaya(19)`. Implementing MCP by hand over stdio to keep the dep count at zero was also
considered — it is only JSON-RPC 2.0 and a short handshake — and rejected as the wrong place to
hand-roll: a protocol we do not own, whose spec moves, is exactly what a maintained SDK is for.

**Why it is not wired into `publish-npm.yml` / `publish-pypi.yml`.** Those both fire on `v*` and
publish npm and PyPI from the same commit, which is what makes "`algeria-wilayas-communes@2.1.0`
on npm and `==2.1.0` on PyPI hold the same 1541 records" true by construction (ADR-015). A third
artifact on that tag would either have to share the version — claiming a data version it does
not contain — or carry its own, which means the tag no longer identifies one version. Neither is
acceptable for a guarantee whose whole value is that it needs no checking.

So `packages/mcp` is a workspace member (unlike `packages/python`, which cannot be one), it
builds, lints, typechecks and is tested in CI, and it has **no automated publish**. Adding one
needs its own decision about tag naming — `mcp-v*` is the obvious shape — and that decision is
not made here.

**Testing.** `tests/mcp.test.ts` speaks newline-delimited JSON-RPC to the built artifact
directly rather than using the SDK's client. Using the SDK on both ends would test the SDK
against itself; framing the requests by hand proves the published server answers what a real
client sends. What it asserts is the part that rots silently: the six tool **names** (renaming
one breaks every already-configured assistant and nothing else in the repo would notice), their
**input schemas**, and the **guard rails in the descriptions** — which are not documentation but
the only text a model reads before deciding to call, and the single defence against it answering
from memory. A tidy-up that reworded them would pass every other test here.

**Cost, accepted.** A third package to keep in step, with no release automation, and the MCP
protocol version pinned by a dependency rather than by us.

## ADR-020 — Geospatial data is not shipped, and the blocker is the reform mapping

**Status.** Accepted. Measured, not assumed. Re-run `scripts/geo-feasibility.py` before
re-opening it.

**Context.** Coordinates and GeoJSON are the largest single gap against the competing packages.
`geoalgeria` ships them; this package does not. It was attempted.

**What is actually available.** geoBoundaries is the only open source of Algerian commune
boundaries with a usable licence: 1540 ADM3 polygons, OSM-derived, **CC BY-SA 2.0**. Two facts
about it decide everything that follows.

First, **ADM3 carries no wilaya attribute** — the properties are `shapeName`, `shapeISO` (empty),
`shapeID`, `shapeGroup`, `shapeType`. So a join has to go through the commune *name*, which is the
exact failure mode ADR-018 is about. Measured: 1134 of 1541 communes would match 1:1 by name, and
**97 are ambiguous** — and they are the same names that were already corrupted once (`El Marsa`
×3, `Larbaa` ×3, `Timezrit` ×2, `El Hassi` ×2, `Sidi Abderrahmane` ×2). A 74% join that silently
misplaces those is worse than no geometry, because a wrong polygon draws a commune in the wrong
part of the country and looks authoritative doing it.

Second, **ADM1 is the pre-2019 48-wilaya map.** Not 58, and certainly not 69.

**What was tried, and it works better than expected.** Assign every ADM3 polygon to a wilaya by
point-in-polygon against ADM1, then match on `(wilaya, name)` instead of name alone. That
**removes ambiguity entirely: 97 → 0.** Every one of the 1509 named polygons gets a unique
`(wilaya, name)` key, because an Algerian place name repeats *across* wilayas but never *within*
one — the same property the ids contract is built on (`shared/contract/ids.md`).

So the technique is sound. The coverage is not:

| band | matched | unmatched |
|---|---|---|
| wilayas 01–48 | 1025 / 1375 (**74.5%**) | 350 |
| wilayas 49–69 | 0 / 166 (**0.0%**) | 166 |

**The 0% is the decisive number, and it is structural.** ADM1 predates both reforms, so a commune
now in wilaya 49–69 lands inside its **parent** wilaya — and which parent that is, is precisely the
58→69 mapping this project refuses to guess (ADR-005). Geospatial coverage for the eleven new
wilayas is therefore **blocked on the same unsourced mapping**, not on effort. That connection was
not obvious before measuring it, and it is the reason this is not a quick win.

The remaining 350 in band 01–48 are transliteration differences between OSM and this dataset
(`Aïn` vs `Ain`, hyphenation, `El`/`Al`). Closing them means fuzzy matching, which is how the
original artifact got in.

**Decision.** Ship no geometry yet. Specifically rejected: a name-only join (misplaces 97 records),
and a 66.5% spatially-matched set shipped as-is (leaves the eleven newest wilayas — the package's
headline differentiator — with no geometry at all, which is the worst possible place to have a
hole).

**When it becomes worth doing**, the shape is already known:
- Source the reform parent mapping (ADR-005). That unlocks the 49–69 band and is the gating item.
- Use spatial-then-name matching, never name alone. Record a per-record `confidence` and commit
  the match report. Unmatched stays `null`.
- Dissolve commune polygons by **our** `wilaya_num` to derive wilaya boundaries. Never take
  upstream ADM1 wilaya shapes: they are 48 units, so this dissolve is the only route to a
  69-wilaya boundary set, and that set would not exist anywhere else.
- **Licence isolation is mandatory, not tidiness.** CC BY-SA 2.0 is share-alike. It cannot sit in
  this repo's CC0 data or in the npm package. It needs its own package and its own `LICENSE`, and
  centroids derived from those polygons inherit the same obligation — so the plan's original idea
  of putting centroids in the main CC0 package does not survive contact with the licence.

**Cost, accepted.** The package stays names-and-postal-codes while competitors ship maps. In
exchange it does not ship 97 knowingly-misplaced polygons three days after fixing 26
knowingly-misattributed postal codes.

## ADR-021 — Release gates state invariants; they do not enumerate instances

**Status.** Accepted, the hard way. Adopted after the v2.0.0 release took four
tagged attempts, three of which failed inside the gates rather than in the packages.

**Context.** Two pre-publish gates broke on the same tag, for the same underlying
reason in two different disguises.

`benchmarks/pack-check.mjs` read `npm pack --json` by destructuring it as an array.
That is correct on npm 11.15, which is what runs locally. `publish-npm.yml`
installs **`npm@latest`** deliberately, because trusted publishing requires
≥ 11.5.1 — and the current npm returns a map keyed by package name. So the gate
passed on every local run and failed in CI, twice, because the first fix guessed
a second shape and the runner produced a third.

The PyPI wheel check failed with *"expected 74 data files (73 published +
reform.json), got 75"*. The strip step removed build inputs **by name** —
`en-overrides.json`, then `reform.json` — and `data/raw/postal-corrections.json`
(ADR-018) had been added long after that step was written. Nothing in it knew.

**Decision.** A release gate must be written against the invariant it is
defending, never against a list of the cases that happened to exist when it was
written.

- The wheel's contract is *"exactly one raw file, the sanitized reform table"* —
  and two assertions already said so. The strip step now enforces it by
  **exclusion** (delete everything in `data/raw/` except `reform.json`) instead
  of by naming files. A future build input cannot fail a release by existing.
- `pack-check.mjs` now **searches for the first record carrying a `files[]`
  array**, whatever wraps it, rather than asserting a wrapper shape. It also
  prints the payload and exits cleanly on an unrecognised shape, instead of
  throwing a `TypeError` that names nothing.

**Why this is a decision and not a bug fix.** This repo deliberately runs its
release against a moving target: `npm@latest`, whatever GitHub's `ubuntu-latest`
currently is (which already cost the Python 3.9 job when it rolled to 26.04),
and a `data/raw/` whose contents grow as the correction ledger does. Gates
written against today's shapes will keep breaking releases, and they break them
at the worst moment — after the tag, with one registry possibly already
published.

**Cost, accepted.** An exclusion rule is slightly laxer than an allow-list: a
genuinely unwanted file in `data/raw/` would now be silently stripped rather
than loudly failing the build. That is the right trade here, because the wheel
check still asserts positively that exactly one raw file survives and that it is
the sanitized reform table — the strip step is not the only thing looking.

**Not adopted.** Pinning npm to an exact version in the publish workflow. It
would make this gate stable and would also freeze the half of the toolchain that
trusted publishing depends on, which is the part most likely to need a security
update. Tolerating drift beats pretending it will not happen.

## ADR-022 — A documented count is a build output, not a sentence

**Status:** accepted (v2.1.0)

Fourteen numbers in the published documentation disagreed with the shipped data. The ADR-018
correction pass moved "communes with no postal code" from 27 to 48 and "codes shared by more than
one commune" from 38 to 17; the root README was updated and nothing else was.

The worst of them were not merely stale:

- `packages/python/README.md` read **"1493 + 30 = 1541"** — arithmetically false, and in
  contradiction with its own table three lines above, which said 27.
- That same table published **38** shared codes while the paragraph beneath it said **17**.
- `packages/js/README.md` claimed `findByPostalCode("19046")` returns **three** communes, "in Setif,
  Khenchela and Relizane". It returns **two** — `El-Ouldja` in Setif and `El Oueldja` in Khenchela —
  and no shared code in the dataset maps to more than two communes.
- `llms.txt`, the file written specifically so that AI assistants quote this dataset correctly,
  carried two of the wrong numbers, including the pair that does not sum to 1541.

**Nothing failed.** That is the decision's whole premise: a wrong count in prose is invisible to
every gate this repository has, a reader cannot tell, and the one document aimed at the largest
possible audience was the one that went longest without being checked.

**Decision.** Counts stop being prose. `scripts/build-data.ts` emits `shared/facts.json` from the
same model as `generated/meta.ts`, and the two are pinned against each other, so a wrong number
cannot enter through the generator either — one of the two would have to be hand-edited. The split
of the 48 gaps into their two causes is **derived** (21 communes had a wrong code withdrawn by the
correction ledger; the remaining 27 were never published by any source) rather than restated.

**Why the gate matches sentence shapes and not bare numbers.** The obvious test — "the string `27`
must not appear in a README" — cannot work here. `27 Mostaganem` and `38 Tissemsilt` are wilaya
codes, and they appear in the very tables that list the documented gaps. A test that rejected them
would push correct content out of the documentation, which is the test breaking the docs rather
than checking them. So each entry in `tests/docs.test.ts` pins a phrasing and captures the number
inside it; a document that does not make the claim is skipped.

**The gap this leaves, named rather than hidden:** a NEW phrasing in a README escapes the net until
someone adds its pattern. That is why `facts.json` is also asserted against the generated constants
— the numbers themselves cannot drift, only a new sentence can.

The tier counts are deliberately **not** pinned by that mechanism. "58 wilayas" and "48 wilayas" are
the pre-reform maps, stated correctly as history in `llms.txt` and the migration guide, and a
pattern that cannot tell a historical count from a current one would force that history out of the
documentation. `WILAYA_COUNT`, `DAIRA_COUNT` and `COMMUNE_COUNT` are pinned against
`generated/meta.ts` directly, and against the crawlable descriptors by the existing
`the machine-readable dataset descriptors` block.

---

## ADR-023 — The wilaya codes 60–69 were wrong, and the *Journal Officiel* says so

**Status:** accepted (v3.0.0) — **supersedes the research note of 2026-11-18 in
`docs/DATA_PROVENANCE.md`**

**Ten of the eleven new wilaya codes this project shipped are wrong.** Only 59 (Aflou) was right.

The primary source was retrieved directly from the official government site, `joradp.dz`:

- **`F2026025.pdf`** — *Journal Officiel* n°25 of 5 April 2026, carrying **Loi 26-06** of
  4 April 2026. Its Art. 2 rewrites Art. 3 of Loi 84-09 to read "soixante-neuf (69) wilayas et
  mille cinq cent quarante-et-une (1541) communes", and its Art. 3 appends articles
  `52 bis 10` … `52 bis 20` — the eleven new wilayas, each with its full commune list.
- **`F2026040.pdf`** — *Journal Officiel* n°40 of 3 June 2026, carrying **décret présidentiel
  n° 26-206** of 25 May 2026, which completes décret 84-79 and **names and numbers** wilayas 59–69.

Décret 26-206, Art. 1, verbatim order:

| Code | Official name | This project shipped |
|---|---|---|
| 59 | Aflou | Aflou ✅ |
| 60 | **Barika** | El Abiodh Sidi Cheikh |
| 61 | **El Kantara** | El Aricha |
| 62 | **Bir El Ater** | El Kantara |
| 63 | **El Aricha** | Barika |
| 64 | **Ksar Chellala** | Bou Saada |
| 65 | **Aïn Ouessara** | Bir El Ater |
| 66 | **Messaad** | Ksar El Boukhari |
| 67 | **Ksar El Boukhari** | Ksar Chellala |
| 68 | **Bou Saâda** | Ain Oussara |
| 69 | **El Abiodh Sidi Cheikh** | Messaad |

**The name-to-commune-set pairing was always right; only the number attached to each pair was
wrong.** Every one of the eleven commune counts matches its name exactly — Aflou 12, Barika 8,
El Kantara 5, Bir El Ater 4, El Aricha 4, Ksar Chellala 6, Aïn Ouessara 10, Messaad 8,
Ksar El Boukhari 21, Bou Saâda 23, El Abiodh Sidi Cheikh 7, summing to the 108 this project already
published. So the repair is a **renumbering**, not a re-partition.

**Why the 2026-11-18 research note got it backwards, recorded because the reasoning is instructive.**
That note saw the correct ordering in two web sources and rejected it, on the grounds that it "is
exactly the list of wilayas mères sorted by code ascending, which is what one would expect a content
farm to generate from a parent table". The observation was right and the inference was inverted: the
official codes **are** ordered by wilaya mère ascending (03, 05, 07, 12, 13, 14, 17, 17, 26, 28, 32),
because Loi 26-06 amends the articles of Loi 84-09 in ascending order and appends the new wilayas in
that same order. The pattern the note treated as evidence of fabrication was evidence of
authenticity.

The note's second argument — that our codes are "corroborated from inside the dataset" because each
new wilaya's communes carry the postal prefix of the parent named in its own `todo` string — proves
nothing about the **numbering**. It confirms the name-to-commune-set pairing, which was never in
doubt, and is silent on which integer the decree assigns to that pair.

**The rule this replaces.** ADR-005 set the bar at "the text of JO n°25" and held it for two
sessions against a 11/11 agreement between heuristics. That bar was right, and it was finally met
the only way it could be: by fetching the *Journal Officiel* itself rather than reading about it.
**A secondary source is not evidence about a legal instrument that is published for free.**

---

## ADR-024 — Fourteen communes sat in the wrong wilaya, and every count said otherwise

**Status:** accepted · **Date:** 2027-01-02 · **Supersedes nothing; completes ADR-023**

**Context.** ADR-023 corrected the *numbers* attached to the eleven new wilayas. It explicitly
found that every (name → commune set) pairing was already right, on the evidence that all eleven
commune counts matched their name exactly and summed to the published 108. That evidence was
sound for what it tested and blind to what it did not.

Reading Loi 26-06's article lists **by name** against the shipped data showed fourteen communes in
the wrong wilaya, in two swaps:

Stated one wilaya at a time, because this table is about commune membership and **nothing here
is a claim about which wilaya any new wilaya was carved from** (ADR-005 still stands; the
resolvers still throw). Each line lists the communes the cited article places in that wilaya and
which the package held somewhere else:

- **28 M'Sila**, art. 32 — Maadid, M'tarfa, Sidi Hadjeres, Maarif
- **68 Bou Saâda**, art. 52 bis 19 — Djebel Messaad, El Houamed, Khoubana, M'cif
- **32 El Bayadh**, art. 36 — Brezina, Ghassoul, Cheguig
- **69 El Abiodh Sidi Cheikh**, art. 52 bis 20 — Aïn El Orak, El Bnoud, El Meharra

**Why nothing caught it.** Both swaps are *perfectly balanced*. Four communes left 28 and four
arrived; three left 32 and three arrived. So every count this repository asserts stayed correct:
each wilaya held exactly the number its article states (24, 15, 23, 7), the national total stayed
1541, `shared/validate.py` reported "all counts consistent", and the build's own integrity
assertions passed. **Cardinality cannot detect a permutation.** Neither can a checksum over a
dataset that is itself the thing in question.

This is the same failure as ADR-023 one level down, and it has the same shape: a check that
compares the data to *itself* proves internal consistency and nothing about correctness. ADR-022
made documented counts build outputs; that stops prose from drifting from data, and is silent when
the data is wrong. The only test that could find this was the one nobody had written — comparing
each wilaya's commune **names** against the list in the law.

**Decision.**

1. The moves are recorded in `data/raw/commune-membership-corrections.json`, one row per commune,
   each citing the article and item number that places it. The ledger is the spec; the data is
   state; `scripts/apply-membership.mjs` reconciles them and `--check` fails if they disagree —
   the same pattern as ADR-018's corrections and ADR-023's renumbering.
2. The script gates the ledger as balanced *before* it writes, and asserts each affected wilaya's
   post-move count against the figure stated in its own article *after*. Both gates earned their
   keep during development: the post-condition caught a stale-index bug that duplicated three
   communes while keeping the total plausible at 1545.
3. **The daïra count becomes 558, from 566.** This is a consequence, not a decision. Loi 26-06
   defines wilaya → commune and says nothing about daïras; this project's daïra layer comes from
   the pre-2025 structure, so each commune carries its daïra name with it. A daïra is counted once
   per wilaya it has communes in. Eight entries were being double-counted *because* of the
   misplacement — daïras Khoubana, Djebel Messaad, Ouled Derradj, Chellal, Aïn El Hadjel, Brezina,
   Rogassa, Labiodh Sidi Cheikh and Chellala straddled a boundary they never actually straddled.
   Once every commune is where the law puts it, those collapse and 558 remains, over the same 545
   distinct names. For reference, `geoalgeria` gives the official post-reform count as 564.
4. **The spelling map is itself gated, because it is an escape hatch.** An alias
   is the one way to make a `missing`/`extra` failure go away without touching
   data, so a maintainer facing a real membership error could silence it by
   adding one row. The test therefore also asserts that **no other commune in the
   same wilaya folds closer to the law's spelling than the mapped one does**.
   This was not hypothetical: the fixture's first commit had four Médéa rows
   forming a 4-cycle, because the map was generated by a greedy pass in list
   order — `Deux Bassins` took the best remaining candidate and pushed three
   correct pairs one step down the chain. Set comparison cannot see a permutation
   inside one wilaya's set, which is the same blind spot as the balanced swaps,
   one level down. The one genuine translation (`Deux Bassins` → `El Haoudane`,
   الحوضين, "the two basins" — the law prints the French name, the dataset the
   Arabic one) is exempt from the closest-match rule by an explicit, justified
   declaration, and the exemption list is gated in turn: an entry that would pass
   the rule anyway is rejected as special pleading.
5. **Transliteration differences are out of scope and deliberately left.** After the moves, the
   remaining gap to the law is thirteen spellings — `Bouti Sayah`/`Bouti Sayeh`,
   `Hammam Dhalaa`/`Hammam Dalaa`, `Aïn El Meleh`/`Ain El Melh`, `El Meharra`/`El Mehara` and so
   on. Every commune id derives from its French name, so changing a spelling changes an id, and
   ADR-014 fixed ids as a published contract. The house transliteration is internally consistent;
   the law's is not always (it prints `Sidi Amar` in art. 36 and `Sidi Ameur` in art. 52 bis 19 for
   what 1984's text called `Sidi Ameur` in both). **Candidate v4 data break; needs its own ADR.**
   One inconsistency is worth naming now: wilaya 69 is `El Abiodh Sidi Cheikh` while its own
   chef-lieu commune is `Labiodh Sidi Cheikh`.

**Consequences.** A second breaking data change in the same release, which is why v3.0.0 carries
both. Anyone who joined on `(wilaya, commune)` for these four wilayas had fourteen rows wrong and
no way to know. The lesson is narrow and worth stating plainly: **this project's data was
validated for consistency and never, until now, against the text it claims to encode.** Counts
agreeing with counts is not verification. Reading the law is.

---

## ADR-025 — The tag is the version; the v3 changelog stays hand-written

**Status:** accepted (v3.0.0)

`.changeset/` held only `config.json` and `README.md` when v3 was ready to ship, while
`packages/js/CHANGELOG.md` already carried a complete, hand-authored `## 3.0.0` section in
changesets' own output shape. The runbook says changesets "owns the version bump and the
changelog — neither is edited by hand", so the two disagreed and the disagreement had to be
settled before an irreversible tag push.

**What the publish path actually does.** Both `publish-npm.yml` and `publish-pypi.yml` trigger on
`v*` and patch the version **from the tag**: npm runs
`npm version "${GITHUB_REF_NAME#v}" --no-git-tag-version --allow-same-version`, and PyPI rewrites
`pyproject.toml` and `__version__` the same way. Neither reads the committed version to decide
what to publish, and neither fails on a mismatch. So a changeset was never required for the
release to be correct — it is required only for the repo's own bookkeeping.

**Decision.** Keep the hand-authored changelog, bump `packages/js/package.json` in the same
commit, and do not add a retroactive changeset.

Adding one would make `release.yml` open a `chore: version packages` PR that prepends a **second**
`## 3.0.0` heading to a changelog that already has one, and `@changesets/changelog-github` would
re-render carefully authored prose with commit and PR links the existing `2.0.0` entry does not
carry. Deleting the authored section to let the generator rebuild it trades prose quality for a
process invariant that buys nothing here, because the tag is what publishes.

**Consequences, stated rather than discovered later:**

- **This is a deviation, and it is bounded to this release.** Routine releases should go back to
  `pnpm changeset` → version PR → tag. The exception is for a release whose changelog is an
  argument rather than a list, which a data break is.
- **A hand-authored changelog means the version bump is hand-authored too.** They are one commit,
  never two. A bumped version with no changelog entry, or the reverse, is the failure mode this
  note exists to prevent.
- **Python's committed version stays behind on purpose.** `pyproject.toml` and `__version__` both
  read `1.0.0`; the publish workflow patches them from the tag, and the runbook already documents
  that as intentional. Hand-bumping one of the three Python version strings and not the others
  would create a worse inconsistency than the one it fixed. Left as is, flagged here.
- `claude-init check`'s version-drift check reads the JavaScript manifest, which is now honest
  about what is published.

---

## ADR-026 — The generated tables are row tuples, and the cold path got faster as a side effect

**Status:** accepted (unreleased) — takes the remedy ADR-008 measured and deferred

ADR-008 closed with "whichever is chosen needs its own session and its own ADR". This is it. The
object literals in `generated/communes.ts` and `generated/dairas.ts` are gone; both files now hold
positional row tuples and a hand-written mapper that turns them into records on first call.

**What was measured.** Five encodings, each as a standalone esbuild bundle, minified, gzip -9,
Node v22.22.1, esbuild 0.28.2. COMMUNES only, 1541 rows:

| encoding | min+gzip | vs today |
|---|---|---|
| object literal — what v3.0.0 ships | 47,687 B | — |
| `JSON.parse('…')` | 48,515 B | +1.7 % |
| **A** `[id, wilaya, daira, ar, fr, en, postal]` — ADR-008's proposal | 42,448 B | −11.0 % |
| **G** `[id, daira, ar, fr, postal, en?]` — **chosen** | 37,882 B | **−20.6 %** |
| **F** `[id, dairaLen, ar, fr, postal, en?]`, `daira` sliced out of `id` | 36,778 B | −22.9 % |
| **C** `[daira, slug, ar, fr, postal, en?]`, `id` recomposed | 35,329 B | −25.9 % |

ADR-008 predicted 41,043 B for encoding A against 46,896 B for the literal; this run reproduces
both within 3 % and the same ordering. `JSON.parse` is still the worst of the three on bytes, as
ADR-008 said.

**Why G and not C, which is 2.5 kB smaller.** Two columns are dropped in all of A→G: `wilaya`,
which is the first two characters of the id because that is where it came from, and `name.en`,
which equals `name.fr` for every daira and every commune — the dataset's one English exonym is
`Alger` → `Algiers`, and that is a *wilaya*, so the other 2099 records were carrying a third name
column to serve nobody. Those two cost 1,129 B and 3,020 B respectively.

The remaining 2.5 kB is the `daira` string repeated inside the `id` string, and F and C spend the
commune id to get it:

- **C** stops emitting the id at all and recomposes it as `daira + "-" + slug`. The literal
  `"19-ain-azel-ain-lahdjar"` then appears nowhere in the file — which breaks
  `benchmarks/treeshake-fixture/sentinels.mjs`, where ADR-006's canonical commune id is pinned
  **as a byte sentinel** searched for in built bundles. Weakening a working leak detector to save
  2.5 kB is the wrong trade, and "grep the generated file for an id" is a thing a maintainer does.
- **F** keeps the id and stores `daira.length` instead of the string, slicing the prefix back out.
  It saves 1.1 kB more than G and costs an opaque integer column plus 1541 freshly allocated
  substrings where G hands every commune one of 558 interned literals.

So G: both identifier strings verbatim, nothing derived but arithmetic on the id's own documented
prefix. The generator re-reads that derivation for every row it emits
(`assertWilayaDerivable`) and throws rather than shipping records attributed to wilaya `NaN`.
DAIRAS took the same treatment — `[id, ar, fr, communeCount, en?]`, 14,315 B → 10,637 B, −25.7 %.

**What it cost, and the surprise.** The expectation going in was a real trade: mapping 1541 rows to
objects is work the object-literal form did at parse time, so the first call had to get slower.
It did. It is also, measured, nowhere near what the module evaluation it replaced was costing.
Fresh process per sample, 25 samples, median, the module in isolation (0.85 ms harness baseline
subtracted):

| | module evaluation | first call | total |
|---|---|---|---|
| COMMUNES, object literals | 9.98 ms | 0 | **9.98 ms** |
| COMMUNES, row tuples | 4.55 ms | 0.99 ms | **5.54 ms** (−44 %) |
| DAIRAS, object literals | 3.96 ms | 0 | **3.96 ms** |
| DAIRAS, row tuples | 2.12 ms | 0.54 ms | **2.66 ms** (−33 %) |

ADR-008's finding explains this: V8 compiles object literals far more slowly than it does anything
else here, so removing 1541 × 5 property keys from the parse is worth more than a `.map()` costs.
The tuple form lands much closer to `JSON.parse`'s 1.3 ms without giving up types or portability.

End to end, `pnpm bench`, same checkout before and after (15 fresh processes per cell; the v1
column is the frozen v1.0.0 fixture and is reproduced only to show the comparison flipping):

| op | v2 import before → after | v2 first before → after | **v2 total** | v1 total |
|---|---|---|---|---|
| `getWilayas()` | 16.52 → **9.24** | 0.24 → 0.27 | 16.76 → **9.52** | 13.60 |
| `getCommunes()` | 17.69 → **9.00** | 0.11 → 1.08 | 17.80 → **10.09** | 19.90 |
| `getAll()` | 18.10 → **8.96** | 1.46 → 3.81 | 19.56 → **12.77** | 16.86 |
| `findByPostalCode()` | 18.71 → **8.96** | 0.62 → 1.77 | 19.33 → **10.73** | 18.67 |
| `findCommune()` | 18.00 → **9.96** | 1.38 → 3.28 | 19.38 → **13.24** | 19.43 |

The first-call column is the honest cost and it rose in every row, by 0.03 ms (`getWilayas`, which
is noise — that call reaches no commune) to 2.35 ms. The import column paid for it eight times
over. **ADR-008's headline regression is gone**: v2's
cold total now beats the v1 fixture in every row, where ADR-008 had to publish it as slower in
every row. That was never the goal of this change — it is a by-product of emitting fewer object
literals — and it is the one claim here most worth re-measuring before it is published, because
"we made the cold path 1.6-1.8x faster by changing the data encoding" is exactly the sort of
sentence a sceptical reader benchmarks.

**The warm path does not move, and one run said otherwise.** Every warm figure is within noise of
the pre-change run — `findByPostalCode` 0.069 µs, `findCommune` 92.2 µs before and 92.7 µs after —
which is expected, since the records are identical objects once materialized and every index is
built over them exactly as before. One of three runs reported `findCommune` at 114.8 µs, a 24 %
regression that did not reproduce in either other run. It is recorded here rather than dropped
because a single `pnpm bench` run is not enough evidence to publish a warm number from, in either
direction, and the next person to see a 20 % swing on this row should know it has been seen before.

**Size budgets, all lowered in this commit.** `pnpm size`, 8/8:

| row | before | after | budget |
|---|---|---|---|
| `/wilayas` | 2.35 kB | 2.35 kB | 2.6 kB (untouched — see below) |
| `/dairas` | 16.18 kB | **12.89 kB** | 18 → 14 kB |
| `/communes` | 64.31 kB | **50.92 kB** | 70 → 55 kB |
| `/zod` | 48.74 kB | **38.95 kB** | 53 → 42 kB |
| `/zod, postalCodeSchema only` | 48.62 kB | **38.80 kB** | 53 → 42 kB |
| `/legacy` | 64.27 kB | **51.09 kB** | 70 → 55 kB |
| root, full API | 96.77 kB | **83.67 kB** | 105 → 90 kB |
| root, `getWilayas` only | 3.06 kB | 3.06 kB | 3.4 kB (the regression guard — never raised) |

**`generated/wilayas.ts` keeps its `as const` object literals, deliberately.** `NameOf<C>` in
`types.ts` resolves through `(typeof import("./generated/wilayas"))["WILAYAS"][number]`, so those
literal types are load-bearing public API. 69 records cost 2.35 kB; there is no win here worth
losing them for, and the row above proves the encoding change did not touch that entry.

Dropping `as const` from the other two was a second, quieter win. `asof-records.ts` had to assign
each record to a widened `Daira` / `Commune` before spreading it, because spreading a union of 558
literal object types made tsc give up with TS2590. `dairaRecords()` returns `readonly Daira[]`
outright, so that workaround is deleted rather than documented.

**Consequences, stated rather than discovered later:**

- **The records are now a lazy structure, and they are gated as one.** `communeRecords()` and
  `dairaRecords()` memoize behind a module-scope `let`, reported by `__communeDataState()` /
  `__dairaDataState()`, pinned in `tests/import-purity.test.ts` and in
  `benchmarks/child-source.mjs`; `EXPECTED_STATE_KEYS` went 32 → 34. This is the most consequential
  entry in that gate, not another line on a list: it is what the `root, getWilayas only` budget has
  been a proxy for all along.
- **Both tier entries dropped their module-scope `Object.freeze`.** `api.ts` explains at length why
  a module-scope statement that NAMES the array cannot be dropped by any bundler; the tiers were
  exempt from that argument because they ship the data unconditionally and had no bytes to save.
  Under this encoding they are not exempt any more — the same statement now *materializes* 1541
  records on import. Both freeze where the array is handed out instead, which `tests/entries.test.ts`
  already asserted and `pnpm bench:import` now proves. `tiers/wilayas.ts` keeps its freeze and is
  right to: `WILAYAS` exists the moment the module is evaluated.
- **The published size table in `packages/js/README.md` was wrong, and is now fixed in this same
  wave.** It predated the tree-shaking fix as well, claiming 64.73 kB for `getWilayas`-only against
  a real 3.06 kB, and the paragraph under it ("tree-shaking will not save you at the root", "that
  27x gap") argued from the defect rather than the fix — it was steering readers away from an entry
  point that works. Six of its seven rows moved again here. Because the argument changed and not
  only the figures, it was rewritten as prose rather than patched as numbers, and the table is now
  gated against the budgets `size-limit` enforces, which had never checked the prose.

---

## ADR-027 — `importlib.resources` is not on the Python data path's fast route

**Status:** Accepted · **Date:** 2027-01-02 · Refines PY-D2. Companion to ADR-026.

**Context.** Wave 1c asked whether the Python package shares the cold-path problem ADR-008
records for JavaScript — that inlining the data as source literals moved the cost from
`JSON.parse` into module evaluation and made it *bigger*. **It does not.** PY-D2's reasoning
holds: the data stays as `data/*.json`, nothing runs at import, and the first call reads only
the file it needs. A caller who wants `get_wilayas()` still never parses the commune data.
That is the answer to the question the wave was sent to ask, and no production code needed to
change to produce it.

But this project's standard is that a performance claim is measured rather than asserted, and
the Python side had no measurement at all. `benchmarks/python/` was built to produce one, and
it indicted something nobody had gone looking for: the **import** column, not the data path.
Importing the package cost 33.6 ms against a 12.3 ms bare interpreter, and a fifth of that sat
in a single module the package barely uses. `from importlib.resources import files` pulls in
`importlib.resources._common`, which imports `tempfile` for `as_file()`, which imports
`shutil`, which on 3.14 imports the compression modules — `compression.zstd` among them — all
to resolve one directory path that `os.path` already knows.

**Decision.** `_loader.load()` resolves the data directory from `__file__` with `os.path` and
reads it with plain `open()`. `os` is imported before any user code runs, so the fast path
costs nothing. `importlib.resources` is imported *inside* `_load_via_resources()`, reached only
when the fast path raises `FileNotFoundError` or `NotADirectoryError`.

The fallback is **kept, not deleted.** `importlib.resources` was chosen originally for a real
reason: a package inside a zip, a `pex` or a frozen executable has a `__file__` that is not a
filesystem path, and `Traversable` is the API that exists for exactly that. A normally
installed wheel is a directory; those consumers pay the 7 ms and nobody else does.

The fallback is also what raises the not-found error for every caller, filesystem ones
included. The fast path cannot distinguish "this file is missing" from "this package is not a
directory" — both arrive as an `OSError` — and resolving that ambiguity the wrong way would
report "no dataset" to someone whose dataset is merely in a zip. The `make dev` hint is
therefore unchanged and still fires from exactly one place. The `except` clause names
`FileNotFoundError` and `NotADirectoryError` rather than catching `OSError`: a
`PermissionError` or an `EISDIR` means the file is present and something else is wrong, and
retrying through a second API would turn a precise diagnosis into a misleading one.

**Consequences.** Median of 15 fresh interpreters per cell, Python 3.14.4, startup excluded:

| op | import | first call | total |
|---|---|---|---|
| *(control, imports nothing)* | 33.6 → **25.9** | — | 33.6 → **25.9 ms** |
| `get_wilayas()` | 33.3 → **25.8** | 3.40 → **0.42** | 36.7 → **26.3 ms** |
| `get_communes()` | 33.2 → **25.8** | 12.54 → **9.85** | 45.7 → **38.0 ms** |
| `find_by_postal_code()` | 33.1 → **26.5** | 14.69 → **10.34** | 47.8 → **36.6 ms** |
| `search()` | 33.2 → **25.8** | 27.44 → **23.20** | 60.6 → **49.0 ms** |

Every first call also got ~3 ms cheaper, because `files()` did its package-spec resolution on
first use rather than at import, so that work had been sitting in the first-call column too.
A one-shot script that imports and makes one call went **67.4 → 54.0 ms** of wall time, of
which 12.3 ms is Python's own startup and not ours to give back.

**Warm timings do not move, in any row, and must not:** `load()` is behind `functools.cache`,
so no warm call ever reaches this code. Every warm difference measured was inside the spread
of a 0.057 µs control. **No row is slower**, so Wave 1d has no Python regression to publish.

Verified rather than assumed, and then verified a second time from scratch rather than carried over
from the first measurement:
a genuinely zipped copy of the package loads 69/558/1541 and resolves postal `19018`, with
`importlib.resources` present in `sys.modules` confirming the fallback is what ran; and on a
normal filesystem install, after `find_by_postal_code`, `get_wilaya_tree` and `get_communes`,
none of `importlib.resources`, `tempfile`, `shutil` or `compression.zstd` is loaded at all.

**Rejected.** Dropping the fallback entirely: 7 ms is not worth silently breaking everyone who
ships this package in a zip. Inlining the data as `.py` literals, the JavaScript approach:
rejected again, for PY-D2's reasons and now with ADR-008's and ADR-026's evidence about what
it actually costs.

**Headroom deliberately left.** The remaining 25.9 ms is mostly unavoidable. `dataclasses`
costs ~15.9 ms (it imports `inspect`, which imports `dis`, `ast` and `annotationlib`) and the
entire public API is frozen dataclasses, so it cannot go without an API break. `typing` costs
~5.2 ms across eight importers, annotation-only in six — but `_api.WilayaLike = Union[int, str]`
is evaluated at runtime and `_guards.py` imports `TYPE_CHECKING` *from* `typing`, which costs
the whole module. An eight-file diff for 5 ms against a 12.3 ms interpreter startup; not taken.

**Found while measuring, deliberately not changed here** — each wants its own issue and its own
test, and none is in `_loader.py`: `get_wilaya_tree(code)` is the only accessor that does not
memoize, at 51 µs; `get_wilayas()` costs 0.66 µs against 0.15 µs for the other bulk accessors,
from a function-scope `from ._reform import wilayas_as_of` executed on every call; and the
installed `mypy` refuses `python_version = 3.9` and silently type-checks at 3.10+, so the 3.9
floor ADR-014 commits to is not actually being checked anywhere.

---

## ADR-028 — `createDataset` configures the API, and costs nothing to the callers who don't

**Status:** accepted (unreleased)

`createDataset({ lang, fallback, normalizer, searchWeights, threshold, include })` and
`formatName(record, { lang, fallback })` are added to both packages, and `SearchOptions` gains
`fields`, `boost` and `threshold`. The problem is repetition, not capability: every option a view
takes can be passed per call, and an application that searches in three places was passing the same
floor and the same weights three times and drifting on the fourth.

### The rule the design is written under

**A consumer who never calls `createDataset` pays zero bytes for it.** Not advisory, and not
something a review can check by reading: `createDataset` is the widest export in the package — it
names every accessor in `api.ts` and reaches the whole of `search.ts` — so it is exactly the shape
of addition that has cost this package 64 kB before.

Three properties hold it, and each is asserted rather than trusted:

1. **No top-level statement with an effect in `dataset.ts`.** Not one: no freeze, no constant built
   from the data. `api.ts` explains at length why a module-scope call that NAMES the data is a side
   effect no bundler may drop; this module never reaches the data at module scope at all.
2. **No state.** A view holds its resolved options and nothing else, and every read goes through the
   same lazy indexes the root accessors use. Two views share one commune index. That is also why
   `createDataset` cannot be a cache: there is deliberately nothing in it to cache.
3. **The accessors are the root functions themselves**, handed over by reference. A wrapper would be
   a second code path free to drift from the one `tests/api.*.test.ts` covers, and would cost a
   closure per accessor per view. Only `search` and `formatName` are bound, because only those two
   take configuration. `tests/api.dataset.test.ts` asserts that with `toBe`, not `toEqual` —
   reference equality is the claim.

### The byte evidence

`pnpm size`, 8/8, **no budget raised and none lowered** (no row has the ~30 % slack the header's
rule asks a reduction for):

| row | before | after | budget |
|---|---|---|---|
| `/wilayas` | 2.35 kB | 2.35 kB | 2.6 kB |
| `/dairas` | 12.89 kB | 12.89 kB | 14 kB |
| `/communes` | 50.92 kB | 50.92 kB | 55 kB |
| `/zod` | 38.95 kB | 38.95 kB | 42 kB |
| `/zod, postalCodeSchema only` | 38.80 kB | 38.80 kB | 42 kB |
| `/legacy` | 51.09 kB | 51.09 kB | 55 kB |
| root, full API | 83.67 kB | **84.67 kB** | 90 kB (unchanged) |
| root, `getWilayas` only | 3.06 kB | **3.06 kB** | 3.4 kB (the regression guard — never raised) |

Six rows are byte-identical because the six narrow entries do not import `dataset.ts`. The root
full-API row is the one that grew, and it owes a justification even though it stayed inside budget,
so: **+0.29 kB** for the three search options (three resolvers, three tier gates, the clamp) and
**+0.64 kB** for `createDataset` and `formatName` — attributed by rebuilding with the
`export { createDataset, formatName }` line removed, which is the only honest way to split it.
Roughly a third of that second figure is the two `TypeError` messages, and they are not decoration;
they are the proof mechanism, below.

The last row is the acceptance criterion and it did not move: 3.06 kB before and after, and in the
unminified bundle `pnpm treeshake:proof` builds with real Vite, **3,720 B before and 3,720 B
after** — byte-identical, not merely within rounding.

It moved once, by 31 B, and the cause is the useful part. The three tier ceilings were first written
`PREFIX_BASE + PREFIX_SPAN`, and a module-scope `const x = a + b` is an initializer esbuild will not
fold away, so the three constants and the four they derive from survived into a bundle importing
nothing but `getWilayas`. They are literals now. The derived form was also not the number it looked
like: `0.7 + 0.2` is `0.8999999999999999` and `0.4 + 0.2` is `0.6000000000000001`. Neither rounding
changes a decision — no prefix or substring hit can reach its own ceiling, since that needs
`q.length === key.length` and the exact tier takes those — but a constant should be the value it is
written as, and the arithmetic moved into a test that pins each ceiling from outside, by the work a
floor either side of it provokes.

### Why the sentinels are string literals, and which ones

Proving an unused **function** was shaken is not the problem the existing sentinels solve. Those are
data: `Ain Lahdjar` survives any bundler and any minifier because the dataset itself contains it, so
grepping a bundle for it answers "did the commune table travel?" exactly. `createDataset` is an
identifier, and **a minifier renames identifiers** — it becomes `n`, and a grep for the name reports
"absent" from a bundle shipping the whole feature. An identifier is not a sentinel; it is a coin
flip that lands correctly only while the fixture builds unminified.

String literals inside the feature's own code are what survive. A minifier may shorten the variable
holding one; it may not rewrite its contents, and a string literal has no existence independent of
the statement that holds it. So the two sentinels are diagnostic text:

- ``createDataset: `normalizer` must be a function``
- ``Did you pass `record.name` instead of `record`?``

Each was chosen for three properties. They are **load-bearing**, not markers planted to be grepped —
delete either validation and the library gets worse, which is what keeps them from being tidied
away. They are **unambiguous**: neither phrase is a name, a code, a property or a word the dataset
contains, so no amount of commune data can produce one by accident. And they are **unreachable by
the alternative**: a bundle that excludes the feature contains the throwing statement nowhere, so
the literal is nowhere.

`sentinels.mjs` verifies both on load, in both directions — each must appear in `src/dataset.ts` or
the absence check is vacuous, and in no other source file or it is not specific to the feature. The
control is `full.ts`, which now calls `createDataset`, so deleting a validation fails loudly instead
of making every absence check pass for the wrong reason. That is the discipline a previous session
bought the hard way: a proof that asserted nothing, passed on a ~200 B bundle and boasted a 500x
ratio.

### Two throwing exports, which is a change of policy worth naming

`api.ts` said `assertWilayaCode` and `ReformMappingUnavailableError` "is the entire set of throwing
exports". It is now four, and the rule is stated rather than the count: **accessors and lookups never
throw; the exports that throw are the ones whose argument the type system already forbade, or whose
misconfiguration would otherwise fail silently at a distance.**

- `createDataset` rejects a non-callable `normalizer`. It is the only option whose failure is
  invisible — a normalizer that cannot be called turns every query into an empty result, and an
  empty result is a legitimate answer from this library. Every other unusable value is *ignored*,
  following `kinds` and `limit`: an unrecognised `include` entry is skipped, a non-finite threshold
  or weight reads as "unset".
- `formatName` rejects a record with no `name`. `formatName(commune.name)` instead of
  `formatName(commune)` type-checks for nobody but reaches it from plain JavaScript, and answering it
  with `""` paints an empty label that no test and no reviewer will see. The message names the likely
  cause.

### What it deliberately does not configure

- **It does not make a bundle smaller.** `createDataset` names every accessor, so a view costs the
  whole library whatever `include` says. The subpath entries are the byte lever and always were. An
  `include` that pruned the graph would have to be a build-time choice, which is what
  `algeria-wilayas-communes/wilayas` already is.
- **`include` governs search and nothing else.** `getCommunes()` on an `{ include: ["wilaya"] }`
  view still returns all 1541. An accessor answering `[]` for data that demonstrably exists is a
  wrong answer, and removing the method instead would make the view's *shape* depend on its options —
  a trap for a TypeScript consumer reading one view and a `TypeError` for a JavaScript consumer
  calling another.
- **`lang` is display only.** It is not the search layer. Those are different questions: a user of an
  Arabic UI still pastes a French name out of an address, and a view whose `search("setif")` returned
  nothing would be a wrong answer dressed as a configuration. The search layer stays per call, which
  is what `fields` is for.
- **`normalizer` composes in front of `normalize()`; it does not replace it.** That is structural
  rather than a policy. The corpus keys are folded at build time by the same `normalize()`, so
  honouring a different fold means re-keying the whole corpus per configuration — the second cache
  this design refuses. Composing in front costs one call and cannot desynchronize anything, and it
  is still useful for what a pre-pass can do: strip a prefix users type and the dataset does not
  carry, map a local spelling, transliterate.
- **No `asOf` on the view.** Five accessors take it per call and keep taking it through the view,
  because the view hands back the root functions unwrapped. Pinning an era into a long-lived object
  is how a process ends up serving two maps without noticing.
- **No `options` property on the JavaScript view.** A consumer configured it; it does not need to be
  told back. Python's view is a frozen dataclass and its resolved options are readable as fields,
  which is the one place the two surfaces differ in shape — see below.

### `threshold` is a candidate reduction, not a filter

The part worth keeping beyond this release. The score bands are published and do not overlap, so a
floor above a tier's ceiling *proves* that tier can emit nothing qualifying, and the tier is not
entered at all. Measured with `__searchStats()`, which counts query-versus-key comparisons because a
stopwatch on a 10 µs operation is flaky by construction:

| call | key comparisons |
|---|---|
| `search("setif")` | 2,173 |
| `search("setif", { threshold: 0.7 })` | 5 |
| `search("setif", { threshold: 0.95 })` | 1 |
| `search("setif", { threshold: 1.5 })` | 0 — answered before an index is built |

The floor is applied to the boosted score *as each result is collected*, not to the finished array,
so `limit` counts only results that passed: `{ limit: 20, threshold: 0.7 }` returns twenty rows when
twenty qualify, rather than truncating to twenty and filtering down to three.

Soundness is argued from the non-overlapping bands, and there is a second step the argument needs
that is easy to miss: a record the floor rejects in one tier is deliberately **not** marked `seen`,
so the later tiers do re-test it. Rejecting at prefix needs a floor above 0.7; reaching the
substring tier needs one at or below 0.6; the two cannot both hold, and the same holds for fuzzy.
A proof by reading is only as good as its reader, so both suites also carry the proof by exhaustion:
every band edge, both sides of every ceiling, fuzzy on and off, and a one-character query that forces
the full 4336-key substring scan — 242 cases per language, in which a thresholded search returns
**exactly** what an unthresholded one filtered by hand returns, scores included, with a control that
stops the equality being satisfied by a search that returns nothing. A second sweep, over query × floor × factor × kind, covers the one
region the first does not — it passes no `boost`, and `boost` is the option that makes the bands
overlap — and asserts that no published score leaves `[0, 1]` or sits below the floor it was given.
Both sweeps are committed tests, in both languages, each with a control that stops the assertion
being satisfied by a search that returns nothing.

Not marking a rejected result `seen` has one consequence worth writing down, because the fuzzy
tier's ceiling is what licenses pruning it. The fuzzy tier's scoring line was documented as
unreachable at distance 0 — the exact tier runs first and puts every key equal to the query in
`seen` — and `threshold` made that premise conditional. With a floor, a rejected exact hit is
re-tested by the fuzzy tier at distance 0, where `FUZZY_BASE - FUZZY_STEP * (0 - 1)` is **0.4**:
above the declared fuzzy ceiling of 0.35 and inside the substring band. It is never *published*, and
the reason is monotonicity rather than reachability. Let `f` be the boost factor for the record's
kind. The exact tier rejected it, so `min(1, 1.0 · f) < floor`; `search` answers nothing before any
tier when `min(1, maxBoost) < floor`, so `floor ≤ 1`, so that rejection means `f < floor`. The fuzzy
tier would publish `min(1, 0.4 · f) ≤ 0.4 · f < f < floor`, which the same floor rejects. The 0.4 is
computed and discarded.

That lemma is written into both implementations beside the line that computes the score, in place of
the paragraph that `threshold` had falsified. A published band that holds for a reason nobody wrote
down is a band that stops holding at the next change.

`boost` is the mirror image and it is the honest cost of the pair. Unboosted, the non-overlapping
bands are what make the `limit` short-circuit *correct* and not merely fast. A per-kind factor makes
the bands overlap across kinds, so a de-boosted exact hit can sit below a full-price substring hit
and the scan can stop before reaching a record that would have ranked higher. **The order of what
was collected stays correct; the selection does not.** It is opt-in, it is documented on the option,
and the tier prune is computed against the largest boost in play so the two options cannot conspire
to skip a tier that could still have qualified.

### Where the two languages diverge

Behaviour: nowhere. Same options, same defaults, same precedence (`fields` beats `lang`, a per-call
option beats a view default including a per-call `threshold` of 0), same refusals, same clamp. The
shared contract in `shared/contract/search.md` now states all of it normatively, and
`packages/python/tests/test_dataset.py` and `test_search_options.py` are deliberate case-for-case
mirrors of their JavaScript twins so a reviewer can diff them by eye.

Four differences in *shape*, each local and each for a reason:

1. **There is no byte half in Python.** No bundler, no tree-shaking, so the acceptance criterion this
   whole ADR is built around has no Python counterpart. The feature was designed on the JavaScript
   side for that reason and ported, not the other way round.
2. **The Python view is a frozen dataclass**, so its resolved options are readable as fields; the
   JavaScript view is a frozen object of functions with no `options` property. Exposing them in
   Python is free and idiomatic; adding a property in JavaScript would be surface with no caller.
   `eq=False` on the dataclass, because a frozen dataclass derives `__hash__` from its fields and
   `search_weights` is a mapping — `hash(view)` would raise for some views and not others.
3. **The boost factors are a tuple in Python and three separate fields in JavaScript.** Under
   `noUncheckedIndexedAccess` a TypeScript tuple read is `number | undefined`, so the array form
   there would add a fallback arm no input can reach and that coverage would then have to suppress.
4. **Python needs an explicit `bool` check on a boost factor**, exactly as it already needs one for
   `wilaya=True`: `bool` is an `int` subclass, so without it `False` would silently zero every score
   of its kind. TypeScript gets the same behaviour free from `Number.isFinite(true)` being `false`.
   The behaviour is identical; only the code needed to reach it differs.

And one claim this wave could not make on the Python side: `__search_state__()` reports which caches
exist, not how many keys were looked at, so the comparison-counter proof that `threshold` skips a
tier has no Python equivalent. `TestThresholdSkipsTiersStructurally` makes the coarser structural
claim instead — a tier that was entered and filtered would have built its index, so "this cache does
not exist after the call" proves the tier never ran — with a control per case, because an absent
cache is also what a `search` that did nothing at all would report.

#### Three places the behaviour HAD diverged, found by review

"Behaviour: nowhere" was not true when it was first written, and the three counterexamples are
recorded rather than quietly fixed, because each is the same mistake: Python needs a guard to reach
behaviour TypeScript gets from its own semantics, and writing the guard for the *values* while
leaving the *container* or the *key* unguarded looks complete from inside one language.

1. **`format_name(record, lang=None)` raised where JavaScript fell back to French.** Bare
   `getattr(name, None)` is `TypeError: attribute name must be string`, which names neither the
   function nor the option. `create_dataset(lang=request.args.get("lang"))` passes `None` the moment
   the query parameter is absent, so the JavaScript twin of that exact line rendered French while
   this one threw from inside a template render. Now resolved through `_layer`, which treats any
   non-`str` `lang` as `"fr"` — the rule every other unusable option value already got.
2. **A `boost` that is not a mapping raised.** `_resolve_boost` was scrupulous about the factors —
   an `object` parameter, an explicit `bool` rejection — while `boost.get(...)` went unguarded, so
   `boost=[1, 2]` was an `AttributeError` against a docstring promising the function never raises.
   The container is now a separate check from the values, which is the general lesson.
3. **`format_name` returned `""` for a name held as a mapping.** `{"fr": "Setif"}` is the natural
   shape for a row out of a consumer's own database, which is precisely the population the two-step
   fallback exists for, and JavaScript reads its records and its plain objects with the same
   `name[lang]`. `_layer` now reads a `Mapping` by key.

A fourth, in the opposite direction and found the same way: **JavaScript aliased the caller's
`include` array** where Python had taken a `tuple(include)` snapshot, so `inc.push("wilaya")` after
the fact changed what a *frozen* view searched — contradicting "no state" two paragraphs into the
section that asserts it. Both `include` and `searchWeights` are now copied on the way in.

All four are pinned by a test on each side, written as a pair, so the next drift fails in one
language instead of being discovered in the other.

#### And one stale justification of its own

The `normalizer` check's error message claimed an uncallable normalizer "would make every query
return an empty result, which is indistinguishable from an honest miss". That is not what happens:
`normalizer(query)` on a non-function throws. The check earns its place for a smaller and truer
reason — it fails at the line that built the view and names the option, instead of surfacing as
`normalizer is not a function` from inside this library, in whatever module called `search` first.
The message now says that. A validation that argues for itself with the wrong failure mode is how a
check survives past the point where it is still the right check.

### The review gate found a fourth divergence, and it was the same mistake again

The three divergences above were found by a review run against the working diff. A second review,
run as the gate before the PR, found a **fourth** — and it is worth recording that it was the same
shape as the first three, in the same option pair the first review had already flagged:

> `create_dataset(search_weights=…)` stored the caller's mapping **by reference**, while `include`
> beside it was copied with `tuple(include)`, and the JavaScript twin copied both.

```python
w = {"wilaya": 0.5}
dz = create_dataset(search_weights=w)
dz.search("setif")[0].kind   # 'daira'
w["wilaya"] = 1.0
dz.search("setif")[0].kind   # 'wilaya'  <- a frozen view, reconfigured
```

That made `packages/python/README.md`'s published sentence — *"`Dataset` is a frozen dataclass, so
a view cannot be reconfigured after the fact"* — false. `.size-limit.js` attributes 0.07 kB of this
wave's root growth to *"copying `include` and `searchWeights` on the way into a view instead of
aliasing the caller's objects"*. **Only half of that fix crossed the language boundary**, and the
half that did not was the one the byte note was written about.

**Why the paired test did not catch it.** The JS twin mutates both `include` and `searchWeights`;
the Python test mutated only `include`. Its name said why:
`test_it_snapshots_the_sequences_it_was_handed` — *a mapping is not a sequence*. The test was
asymmetric, and its name documented the asymmetry as though it were the scope.

The lesson is narrower and more useful than "write paired tests": **a paired test whose two halves
assert different things is worse than no pair**, because the pair is what is inspected, not the
bodies. Two further divergences found by the same gate support it — `format_name` coerced *any*
non-string `lang` to `"fr"` before the primary lookup, where JavaScript substitutes French for a
nullish `lang` only and otherwise misses into `fallback`:

```
format_name(w, lang=5, fallback="ar")        ->  'Setif'   (was)   'سطيف'  (now)
formatName(w, { lang: 5, fallback: "ar" })   ->  'سطيف'
```

This hid behind the default `fallback="fr"`, under which both languages return `'Setif'` for two
different reasons. The existing assertion `format_name(w, lang=5) == "Setif"` passed throughout.
And `format_name` returned `""` for a **callable** `name`, where `typeof name !== "object"` makes
JavaScript raise — the silent blank label that raise exists to prevent, reached by the one shape
the guard did not enumerate. A `fields` mapping was the fourth: iterable in Python, not in
JavaScript, so `fields={"ar": 1}` silently searched the Arabic layer where the twin threw.

Each is now pinned by a test on **both** sides, with the distinguishing case — a non-French
`fallback` — rather than the case that passes either way.

### Two claims the contract made that nothing checked

The same gate found two documented promises with no gate behind them. Both were **true** when
checked by hand, which is exactly what makes them worth recording: a published claim that holds
for no enforced reason is a claim that stops holding at the next change.

1. **`shared/contract/cli.md` said `wilaya 0x13` was in the fixture.** It was not
   (`grep -c 0x13 shared/fixtures/cli.json` → 0). That is the one sentence in the document whose
   audience is a port author deciding whether `int()` will do, and it pointed at a fixture that
   would not catch them. The Python suite proved the behaviour Python-to-Python, so nothing pinned
   the JavaScript side either. The case is now generated.
2. **`cli.md` promised the two CLIs' *human-readable* output is identical** — "the column widths,
   the em dash … and the `no match` line" — and the fixture held **zero** non-`--json` cases.
   `json` is all `--json`, `errors` is all stderr, so the whole rendering path could drift in
   either language without a test noticing. `shared/fixtures/cli.json` now carries a `text` block:
   eight cases chosen for what they render (69-row column sizing, the null-postal placeholder, the
   `no match` line, Arabic rendered to a width), asserted byte-for-byte by both suites, with a
   control that one case exceeds the inline limit and one does not, and that no `--json` case can
   slip in. Verified by perturbing the Python renderer (`daïras` → `daieras`) and watching
   `wilaya 69` fail on both byte length and digest.

A third, smaller one: `shared/contract/reform.md` claimed
`python -m algeria_wilayas_communes` "inherits" the check-precedes-lookup ordering. Neither CLI
takes an `--as-of` flag, so neither can exhibit it; `reform` only reports that the resolvers raise.
The sentence asserted nothing and now says so.

### The sentinel derivation narrowed its own scope

`sentinels.mjs` derives one required sentinel per export in `dataset.ts`, so a new export with no
marker fails instead of shipping unproven. It split on `/^export function /`, which meant
`export const foo = () => {}`, `export async function`, `export class` and `export default`
produced **no match and so were never asked for a sentinel** — the check would keep reporting
"2 sentinels OK" while the new export leaked into the root bundle.

This is the emptied-list defect one level up: not a check that asserts nothing, but a check that
silently narrows what it covers. The fix is two-part, because widening the pattern alone only moves
the boundary: the splitter now understands more forms, **and** the value exports are counted
independently, with the two required to agree. An export form the splitter cannot parse now fails
naming itself. Both halves were proven by adding an unmarked `export const` (caught by the widened
splitter) and an `export default function` (caught by the count), and watching each throw.

### Left for later, deliberately

Three things a review raised that are **not** fixed here, each with its reason:

- **`Dataset` is importable and directly constructible in Python**, bypassing `create_dataset`'s
  `normalizer` check; its docstring says "never directly" and nothing enforces it. JavaScript exports
  only the *type*. A Python user needs the name importable to annotate with it, and a private alias
  plus a public type alias costs more than the hazard: the constructor takes already-resolved values
  and building one by hand is not a thing a reader does by accident.
- **A `normalizer` that returns a non-string** fails as `TypeError: value.toLowerCase is not a
  function` in JavaScript and `AttributeError: 'int' object has no attribute 'lower'` in Python.
  Neither is diagnosed and they are not the same message, but both are immediate and both name the
  operation. Checking the return type would cost a branch on every query to improve an error a
  developer sees once, on their own code, at the first search they run.
- **`limit` is still type-unguarded, and that one is pre-existing.** `limit=True` gives 1 result in
  Python against 20 in JavaScript, and `limit="5"` raises in Python where JavaScript ignores it:
  `_resolve_limit` guards `NaN` and negatives but not the type, which is finding 2 of this section's
  three, in a function this ADR did not touch. `Dataset.search` re-exposes it, which is how it
  surfaced. It belongs in its own change, with the same container-and-values treatment, not smuggled
  in here — noted so it is not found a third time. **Filed as issue #8**, where the three candidate
  semantics (reject, coerce with `Number()` rules, or ignore — symmetrically, whichever is chosen)
  are written out, because the fix is a decision about meaning rather than a patch to one side.

One more, found by the gate and out of this ADR's scope: `packages/js/src/zod.ts` documented
*"27 of the 1541 communes have no postal code"* and *"where the 30 holes live"*. The figure is
**48**, and `_api.py` said 48 correctly, so the two packages contradicted each other in print. The
numbers are corrected here because they are wrong and the fix is a comment, but the reason they
survived is **filed as issue #9**: ADR-022 asserts documented counts against `shared/facts.json`
over a list of `.md` files, and these live in source JSDoc, which ships in the `.d.ts` and renders
in every IDE hover. Extending the gate there is not a one-line change — the `CLAIMS` patterns are
single-line and a JSDoc count usually wraps across a ` * ` continuation — so it gets its own issue
rather than a hurried pattern here.

### Verified

`pnpm build`, `test`, `typecheck`, `lint`, `format:check`, `test:types`, `size`
(8/8), `treeshake:proof`, `bench:import` (none of 34 — the feature adds no lazy structure, so the
count is unchanged), `lint:publish`, `build:data --check` with `data/` byte-identical; and on the
Python side `pytest` (`--doctest-modules` included), `mypy src`, `ruff check`,
`ruff format --check`.

No passing-test counts are quoted here on purpose: nothing gates a number in an ADR, and the next
test added to the repository would make one stale the same way the size table went stale for two
releases. The gate list is the claim; `vitest.config.ts` and `.size-limit.js` hold the numbers that
CI enforces.

Coverage went **up**, which is the direction the ratchet in `vitest.config.ts` exists to capture:
statements 99.89 → 99.90 %, branches 99.57 → 99.64 %, lines and functions still 100 %. Both
thresholds were raised to match in the same commit, per that file's own rule. The two arms still
short are the pre-existing `a.key < b.key` / `a.key > b.key` tie-break in `compareScored`, which
that comment already names.

The 3.9 floor was checked against a **real 3.9.25 interpreter** (`uv run --python 3.9`), not against
`mypy`: as ADR-027 recorded, the installed mypy refuses `python_version = 3.9` and silently checks at
3.10+, so it cannot see a 3.10-only construct at all. Everything new here runs there.

---

## ADR-029 — The MCP server releases on `mcp-v*`, and the tarball is packed once and shipped verbatim

**Status:** accepted (unreleased) — takes the decision ADR-019 named and deliberately deferred.

ADR-019 accepted that `packages/mcp` is its own package with no automated publish, said `mcp-v*`
was "the obvious shape", and left the choice to its own decision. This is it.

### The tag is `mcp-v*`, and inheriting it is not the reason

The trigger is `push.tags: ["mcp-v*"]` in `.github/workflows/publish-mcp.yml`. What makes it right
rather than merely suggested is that it is the only shape that cannot collide with `v*` **by the
matcher's own rules** rather than by anyone remembering. GitHub matches a tag filter against the ref
name from its first character, so `v*` requires a leading `v` and `mcp-v0.1.0` does not have one.
No filter has to be edited in `publish-npm.yml` or `publish-pypi.yml` for that to hold — and
ADR-015 records that editing the `on.push.tags` filter in those two files is exactly the silent
breakage it exists to prevent. A prefix that is disjoint by construction keeps this workflow out of
their blast radius permanently.

Why the server stays off `v*` at all is settled, not reopened: ADR-019 rejected the coupling and
ADR-015 says what it would cost. Nothing here weakens either. One thing worth making explicit,
because it is the strongest form of the argument and neither ADR states it in these terms: the
two `v*` workflows publish the same `data/` from the same commit, so the lockstep guarantee needs
**no checking** — that is its whole value. The MCP server carries no `data/` at all. It depends on
the library and reads whatever version resolves, so a shared version number would assert something
about it that is not even well-formed.

**Rejected shapes, each for a reason rather than taste:**

- **`mcp/v*`** — a slash makes `refs/tags/mcp/v0.1.0`, which blocks a tag ever named `mcp` (git
  refuses a ref that is a prefix directory of another), and reads like a branch everywhere a tag is
  printed. No benefit against `mcp-v*`.
- **`algeria-wilayas-communes-mcp-v*`** — unambiguous and unusable. The repository holds one MCP
  server; the prefix buys nothing and a 35-character tag is mistyped.
- **`changeset tag`'s shape, `algeria-wilayas-communes-mcp@0.1.0`.** `.changeset/config.json` has
  an empty `ignore`, so changesets **does** see `packages/mcp` and `pnpm release:tag` would emit a
  tag of that shape. No workflow listens for it, so running that script publishes nothing and looks
  like it should have. Recorded here rather than fixed: the runbook has always tagged by hand
  (`git tag "v$(...)"`), and `release:tag` is unused for the library too.

### The `workspace:^` trap, and the evidence

`packages/mcp/package.json` declares `"algeria-wilayas-communes": "workspace:^"`. That is not a
version any registry can resolve. Measured, not assumed, against this tree:

| command | what lands in the tarball's `package.json` |
|---|---|
| `pnpm pack` (pnpm 11.21.0) | `"algeria-wilayas-communes": "^3.0.0"` |
| `npm pack` (npm 11.15.0) | `"algeria-wilayas-communes": "workspace:^"`, verbatim |

pnpm reads the range from the **local `packages/js/package.json`**, whose committed version is
`3.0.0`. npm rewrites nothing and would ship an uninstallable package, at a version npm never lets
you replace.

Both halves were verified by packing and reading the tarball, and the pnpm-packed tarball was then
installed into a clean project outside the workspace, where npm resolved `^3.0.0` from the real
registry and the installed `bin` answered a JSON-RPC `initialize` and a `get_algeria_wilaya` call
for wilaya 19. Only an install from **outside** the repository proves anything: inside it, pnpm
resolves the library to the workspace link, so the defect resolves too and the check passes for the
wrong reason.

**The fix is structural, not a choice of command.** The workflow packs with `pnpm pack`, asserts the
tarball, and then runs `npm publish "$TARBALL"` — publishing the packed bytes rather than the
directory. `npm publish <tarball>` never re-reads `packages/mcp/package.json`, so no flag, tool
upgrade or later edit can reintroduce the unrewritten spec between the assertion and the upload.
Picking the right command is the part that rots; packing once and shipping those exact bytes does
not. This is the v3.0.0 rule — replay a release step against a copy before trusting it — applied
deliberately, because this is the same shape as the defect that broke that release: a publish step
behaving differently from the way it had been exercised locally.

The assertion was checked in **both** directions. It passes the pnpm tarball and fails the npm one
with a named cause rather than a stack trace. A gate verified only on the input it accepts is the
`pack:check` defect of the v2.0.0 release over again.

### Versioning, idempotence, provenance

**Patched from the tag**, `${GITHUB_REF_NAME#mcp-v}`, exactly as `publish-npm.yml` and
`publish-pypi.yml` do, and for a reason beyond consistency: the trigger hands the job nothing else,
and the idempotence guard, the tarball assertions and the publish all have to be naming the same
version or the guard protects a different version than the one shipped. `packages/mcp/package.json`
commits `0.1.0`, so the two **can** disagree. When they do, the tag wins and the run log carries a
`::warning::` naming both numbers. Not a failure: failing would forbid the pattern ADR-025
deliberately blessed for `packages/python`, whose committed version sits behind on purpose because
the tag is what publishes. Silence was the other option and it is worse — the committed manifest is
what a contributor reads.

**Idempotent**, for `publish-npm.yml`'s reason and one of its own. The inherited reason: moving a
tag must stay a safe recovery move, and without the guard a tag move after a successful publish
leaves a red run indistinguishable from a real failure. The new one: **the first version cannot be
published by this workflow at all.** npm configures a trusted publisher per package, and a package
that does not exist has no settings page, so `algeria-wilayas-communes-mcp@0.1.0` goes up by hand.
Pushing `mcp-v0.1.0` afterwards then has to be a clean green run that publishes nothing, and the
guard is what makes it one. (That ordering constraint is read from how npm's trusted publishing is
documented to work, not from having configured it — confirm it on npmjs.com before the first tag.)

**Provenance** is `--provenance` plus `id-token: write`, with no `NODE_AUTH_TOKEN`, identical to
`publish-npm.yml` and resting on the same history (ADR-017). It is `npm publish` and not
`pnpm publish` for a measured reason: pnpm 11.21.0's `publish --help` lists no `--provenance`, and
passing it drew no complaint. A flag that is accepted and possibly ignored is the worst outcome for
an attestation — it fails silently, and only a missing badge shows it. **The cost, stated: the
hand-published first version carries no attestation**, because provenance needs a CI OIDC token.
Every version from `mcp-v0.2.0` on does. Buying the attestation for `0.1.0` would mean a publish
token, which is the path ADR-017 removed.

### What the job builds, and what it deliberately does not gate

`pnpm -F algeria-wilayas-communes-mcp build` emits one file, `packages/mcp/dist/index.mjs`, an
executable ESM bundle with a `#!/usr/bin/env node` shebang; the SDK, zod and the library stay
external. `pnpm pack` would rebuild it anyway through the package's own `prepack`, so the explicit
build step is not there for the artifact — it is there because `tests/mcp.test.ts` is
`describe.skipIf(!HAS_SERVER)` against `dist/`, and without it the whole MCP suite skips while the
gate goes green having asserted nothing about the thing being published. `pnpm build` (the library)
comes first for a third reason again: `packages/mcp/src/index.ts` imports the library, whose types
reach it only through `packages/js` `exports` → `./dist/index.d.ts`, which is gitignored.

The gate runs `typecheck`, `lint`, `format:check` and the full `test`. It does **not** run
`pnpm size`, `pnpm lint:publish` or `pnpm pack:check`: all three gate `packages/js`'s published
tarball, which this workflow does not publish, and wiring them in would let a `packages/js`
regression fail an MCP release — a coupling on the tag that ADR-019 spent its argument refusing.
`pnpm test` runs in full rather than filtered to the MCP suite, because the server's answers are the
library's answers.

### What a maintainer must do by hand

Four things, and the first two cannot be automated at all. Publish `0.1.0` by hand with
**`pnpm publish`** — `npm publish` from the package directory is the trap. Configure the trusted
publisher on npmjs.com naming `publish-mcp.yml`, which needs a 2FA key touch in a browser. Push the
`mcp-v*` tag. And check, before tagging, that the `packages/js` version in that commit is actually
on npm: the rewrite reads the committed library version, so tagging at a commit whose
`packages/js/package.json` has been bumped ahead of its release produces a well-formed range that
nothing can install. The workflow's install-and-run step catches that last one — the full sequence
is in `docs/RUNBOOK.md`, "Release the MCP server".

### Costs, named

A fourth release ceremony with its own tag, and a second trusted-publisher connection to create and
remember. One version on the registry without provenance. And nothing in this repository lints
workflow YAML — there is no actionlint step in `ci.yml` and `.prettierignore` excludes `.github/` —
so the only pre-tag check on this file is that it parses and that its shell steps were replayed
offline. That replay is what `docs/RUNBOOK.md` now documents, because the alternative is finding out
at a tag push.

---

## Recorded, deliberately not fixed

- **The postal-prefix divergence figure is stale in two places, and its breakdown has to be
  re-derived before it can be fixed.** ADR-005 above and `docs/DATA_PROVENANCE.md` both state
  **94 of 1408** communes in wilayas 1-58 whose postal prefix differs from their wilaya code.
  Measured today: **69 of 1388 (5.0 %)** on the data as shipped, and **95 of 1409 (6.7 %)** with
  the ADR-018 postal corrections backed out, which is the state the original figure was measured
  on -- one of the v3 commune moves crossed the 58/59 boundary, which is why even the
  backed-out figure shifted by one. `shared/contract/reform.md` now carries both figures;
  `scripts/build-data.ts`'s W1 comment was corrected in the same pass.

  Why ADR-005 and `DATA_PROVENANCE.md` are left alone for now: the provenance document does not
  state the number in isolation. It splits those rows 58 + 36, says **six** are corrected, and
  tells the reader to run `node scripts/audit-postal-attribution.mjs` for "**30** rows remain,
  plus 33 container candidates". The ledger now holds 26 applied corrections and the audit
  prints **11 rows and 12 container candidates**, so every number in that paragraph moved
  together and re-deriving the 58/36 split is a measurement task, not a find-and-replace. Fixing
  one number in an interlocking set is how the ADR-022 defect happened. ADR-005 itself is a
  record of a decision taken when 94 of 1408 was true; per the precedent ADR-018 set, a
  historical figure keeps its value and gains a forward reference rather than being rewritten.
  **Needs its own pass, with the audit re-run and the 58/36 split recomputed.**

- **`DairaFlat` has no `wilaya_ar`** (8 fields) while `CommuneFlat` does (12). Almost certainly an
  oversight in the original `jq` filter that generated `data/dairas.json`, but that file is a
  published contract. Adding the field would change what `getDairas()` returns. **Candidate v3 data
  break**; needs its own ADR before v3.
