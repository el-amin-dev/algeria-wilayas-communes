# The 2026 wilaya reform, and the gap that must stay a gap

## What the law did

Loi 26-06, signed **4 April 2026**, published in **Journal Officiel n°25 on 5 April 2026**,
raised Algeria from **58 wilayas to 69**. Those two dates are one day apart and are different
facts: the signature date is not the publication date. Do not report one as the other.

The transition of powers ran to **2026-12-31**; the new map is **operational from 2027-01-01**.

The eleven new wilayas carry codes **59–69** and hold **108 communes** between them. Codes 1–58
keep their numbering.

Read the facts from the dataset rather than from this file:

```bash
"${CLAUDE_PLUGIN_ROOT}/skills/algeria-administrative-divisions/scripts/dz.sh" reform
```

## The parent mapping is missing, on purpose

Which of the old 58 wilayas each of the eleven new ones was carved out of — the _wilaya mère_ —
is **not in this dataset**. It is not an oversight and it is not a to-do that a capable
assistant should helpfully complete.

The reason: no source for it exists in the underlying data. An exhaustive key search of the
source found zero `mere` / `parent` / `legacy` / `ancien` / `rattach` / `delegue` keys at any
nesting level. Two derived signals exist and they **contradict each other** — postal-code
prefixes (communes of the new wilayas still carry their old prefixes) and shared daïra names
agree on 3 of 11 rows, disagree on 2, and are silent on the remaining 6. Neither is a source.

So all eleven rows ship as `parentCode: null`, `source: null`,
`confidence: "unverified"`, and the maintainer fills them one line at a time from the text of
the law, each with a citation.

Getting this wrong is worse than shipping nothing: a wrong parent wilaya silently misroutes
real postal mail and real government paperwork, carrying the authority of a package that
advertises itself as handling the transition correctly.

## What that means in the API

`REFORM` is **always readable** — the law reference, the JO issue and the three dates are known
facts, so reading them never throws. `REFORM.mappingComplete` is `false`.

These **throw** `ReformMappingUnavailableError` rather than returning a guess:

- `resolveLegacyWilaya(...)`
- `resolveCurrentWilaya(...)`
- any call passing `asOf: "58"`

The actual message, from the shipped build:

```
Reform mapping not yet supplied: the 58->69 wilaya parent mapping in data/raw/reform.json
has not been filled in from Loi 26-06 / JO n°25. REFORM.mappingComplete is false.
Check REFORM.mappingComplete before calling asOf / resolveLegacyWilaya / resolveCurrentWilaya.
See https://github.com/el-amin-dev/algeria-wilayas-communes#the-2026-reform
```

They throw rather than being conditionally absent for a deliberate reason: a data-dependent
export would make the emitted `.d.ts` differ between a filled and an unfilled checkout, and a
missing export fails at a distance as `TypeError: … is not a function`. Branch on
`REFORM.mappingComplete` before calling them.

Note the distinction on the `Wilaya` record itself:

- `parentWilaya` is **absent** on codes 1–58 — the question does not apply.
- `parentWilaya` is **present and `null`** on codes 59–69 — the question applies and the
  answer is not yet known.

```
getWilaya(19) -> {"code":19,"name":{…},"dairaCount":20,"communeCount":60,"codeText":"19"}
getWilaya(59) -> {"code":59,"name":{…},"dairaCount":5,"communeCount":12,"codeText":"59","parentWilaya":null}
```

It is a field read, not a lookup, so it does not throw.

## How to answer a pre-reform question

When asked "which wilaya was X part of before 2026", or handed a pre-reform wilaya code to
translate, the honest answer names the gap:

> That mapping is not published in this dataset. The eleven wilayas created by Loi 26-06 are
> numbered 59–69, but which of the previous 58 each was carved out of is unsourced here, so the
> dataset refuses to answer rather than guess. The official text of Loi 26-06 (JO n°25,
> 5 April 2026) is the place to settle it.

What is still available, and worth offering instead:

- the new wilaya's own record, including its daïras and communes (`wilaya`, `communes`, `dairas`)
- the commune's current wilaya, which **is** in the dataset (`search`, `commune`)
- the legal facts and dates (`reform`)

Do **not** do any of the following, however plausible the result looks:

- infer a parent from the postal-code prefix of the new wilaya's communes
- infer it from a shared daïra or commune name
- infer it from geographic adjacency or from a map
- supply it from prior knowledge or from a web page, and present it as the dataset's answer

If a user asks for the mapping to be filled in, explain that a value may only land with a
citation from the law, and that the repository gates on it: a non-null `parentCode` must carry
a non-empty `source` and a `confidence` other than `"unverified"`, or the build fails.
