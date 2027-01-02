/**
 * The published documentation, as an assertion.
 *
 * Prose rots differently from code: nothing fails when a README goes stale, and
 * the reader has no way to tell. Every check here exists because the failure it
 * catches is silent and reaches a user directly on npm or PyPI.
 *
 * Scope is deliberately narrow. This does not test that the docs are *good* --
 * it tests the handful of claims that must be true, and the two things that
 * must never appear.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { getCommunes, getDairas } from "../packages/js/src/api";
import { COMMUNES_MISSING_POSTAL_CODE } from "../packages/js/src/generated/communes";
import {
  COMMUNE_COUNT,
  DAIRA_COUNT,
  DATA_VERSION,
  LAST_VERIFIED,
  MISSING_POSTAL_CODE_COUNT,
  POSTAL_CODE_COUNT,
  SOURCE_LAW,
  WILAYA_COUNT,
} from "../packages/js/src/generated/meta";

const root = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p: string) => readFileSync(root(p), "utf8");

const JS_README = "packages/js/README.md";
const PY_README = "packages/python/README.md";
const ROOT_README = "README.md";
const LLMS = "llms.txt";

const PUBLISHED_DOCS = [JS_README, PY_README, ROOT_README, LLMS];

/** Every committed document that prints record ids, and so can print a dead one. */
const DOCS_WITH_IDS = [
  ...PUBLISHED_DOCS,
  "docs/DATA_PROVENANCE.md",
  "docs/DATA_POLICY.md",
  "docs/DECISIONS.md",
  "docs/MIGRATION.md",
  "shared/contract/ids.md",
  "shared/contract/slug.md",
  "shared/contract/reform.md",
  // The CLI contract quotes the canonical commune id in its worked `diff`, and
  // the `commune <id>` row is only meaningful with a real id beside it.
  "shared/contract/cli.md",
  "SUPPORT.md",
  "CONTRIBUTING.md",
  "docs/RUNBOOK.md",
];

describe("every record id printed in a document exists", () => {
  // The defect this closes, concretely. The v3 renumbering moved ten wilaya
  // codes, and every daira and commune id carries its wilaya code as a prefix,
  // so `64-sidi-ameur-sidi-ameur` stopped existing. It stayed in
  // docs/DATA_PROVENANCE.md, in packages/python/README.md -- which renders on
  // PyPI -- and in shared/contract/ids.md. One of those was a worked validation
  // example whose premise had inverted: it asserted `Sidi Ameur is in wilaya 64
  // (Bou Saada), not 32 (El Bayadh)` while wilaya 32 does hold a `Sidi Ameur`.
  //
  // Nothing could catch it. The facts gate (ADR-022) matches sentence shapes
  // carrying COUNTS; an id is not a count. So a reader could copy an id out of
  // the documentation and get `undefined` from the library, which is the most
  // expensive kind of wrong a reference dataset can be.
  //
  // An id is machine-checkable against the dataset, so it is checked rather
  // than reviewed.
  const ids = new Set<string>([...getCommunes().map((c) => c.id), ...getDairas().map((d) => d.id)]);

  /**
   * Ids that are SUPPOSED to be dead, each scoped to the documents that may cite
   * it and each with a stated reason.
   *
   * SCOPED BY DOCUMENT, not global. A global exemption is too wide: the first
   * version of this list exempted `64-sidi-ameur-sidi-ameur` everywhere, so it
   * would have let that dead id back into DATA_PROVENANCE.md and the PyPI
   * README -- the exact two files it had to be removed from. Caught by
   * reintroducing it, which is the only way to find out what an allowlist
   * actually permits.
   *
   * Every entry is an escape hatch, so adding one has to be a decision. The
   * alternative -- skipping ids that "look like examples" -- would have skipped
   * all three real defects.
   */
  const DELIBERATELY_DEAD: ReadonlyMap<
    string,
    { readonly docs: readonly string[]; readonly why: string }
  > = new Map([
    [
      "64-sidi-ameur-sidi-ameur",
      {
        docs: ["docs/MIGRATION.md"],
        why: "The migration note cites the v2 id to say what it became. Naming the dead id IS the note.",
      },
    ],
    [
      "09--x",
      {
        docs: ["shared/contract/ids.md", "shared/contract/slug.md"],
        why: "Used to show what a malformed id looks like. It never existed and never will.",
      },
    ],
  ]);

  // Only ids inside backticks or a table cell: a bare token can be a filename
  // (`jo25-loi-26-06-art3-...`) or a heading anchor, and neither is a claim
  // about a record.
  const ID_PATTERN = /`(\d{2}-[a-z0-9-]+)`|\| ?(\d{2}-[a-z0-9-]+) ?\|/g;

  for (const doc of DOCS_WITH_IDS) {
    it(`${doc} cites no id that the dataset does not hold`, () => {
      const dead: string[] = [];
      for (const [i, line] of read(doc).split("\n").entries()) {
        for (const match of line.matchAll(ID_PATTERN)) {
          const id = match[1] ?? match[2];
          if (id === undefined || ids.has(id)) continue;
          if (DELIBERATELY_DEAD.get(id)?.docs.includes(doc) === true) continue;
          dead.push(`${doc}:${String(i + 1)} cites "${id}", which is not a record in this dataset`);
        }
      }
      expect(dead).toStrictEqual([]);
    });
  }

  it("every deliberately-dead id is still absent, and still carries its reason", () => {
    // If one of these comes back into the dataset the exemption is a lie, and
    // worse, it stops covering whatever it was written for.
    for (const [id, { docs, why }] of DELIBERATELY_DEAD) {
      expect(ids.has(id), `${id} is exempted as dead but the dataset now holds it`).toBe(false);
      expect(why.length, `${id} needs a reason`).toBeGreaterThan(20);
      expect(docs.length, `${id} needs at least one document`).toBeGreaterThan(0);
      // An exemption for a document that no longer cites the id is dead weight,
      // and dead weight in an allowlist is how an allowlist widens unnoticed.
      for (const doc of docs) {
        expect(read(doc), `${doc} no longer cites ${id}; drop the exemption`).toContain(id);
      }
    }
  });
});

describe("the gap table lists every commune with no postal code", () => {
  // docs/DATA_PROVENANCE.md carried 27 of the 48 rows through the whole of v2 --
  // the count that ADR-018's corrections made stale -- and closed with
  // "Twenty-seven rows", spelled as a word, so no digit pattern in the facts
  // gate could ever have matched it. The table is the public invitation to send
  // a citation for a missing code, so a short table asks for less than it should.
  it("docs/DATA_PROVENANCE.md names all 48", () => {
    const doc = read("docs/DATA_PROVENANCE.md");
    const absent = COMMUNES_MISSING_POSTAL_CODE.filter((id) => !doc.includes(`\`${id}\``));
    expect(absent, "missing from the gap table in docs/DATA_PROVENANCE.md").toStrictEqual([]);
    expect(COMMUNES_MISSING_POSTAL_CODE).toHaveLength(MISSING_POSTAL_CODE_COUNT);
  });

  it("states that count in digits, so the facts gate can see it", () => {
    // The spelled-out numeral is what let the wrong figure survive. Any document
    // that states this count must state it in digits.
    const doc = read("docs/DATA_PROVENANCE.md");
    const spelled =
      /\b(?:twenty|thirty|forty|fifty)[- ](?:one|two|three|four|five|six|seven|eight|nine)? ?rows\b/i;
    expect(spelled.test(doc), "write the row count in digits, not words").toBe(false);
  });
});

describe("the LAST_VERIFIED badge", () => {
  // A verification date is the one thing none of the competing datasets
  // publish, and it is the reason a developer picks this one after comparing
  // three. A badge that silently disagrees with the constant is worse than no
  // badge: it is a false claim of freshness, and only this test can catch it,
  // because bumping LAST_VERIFIED in scripts/build-data.ts regenerates the
  // constants and touches no README.
  const shieldsDate = LAST_VERIFIED.replace(/-/g, "--");

  for (const doc of [JS_README, PY_README, ROOT_README]) {
    it(`${doc} shows the current LAST_VERIFIED`, () => {
      expect(read(doc)).toContain(shieldsDate);
    });
  }

  it("no README shows a stale verification date", () => {
    // Any other `verified-YYYY--MM--DD` badge is a date that was hand-edited
    // once and then forgotten.
    for (const doc of [JS_README, PY_README, ROOT_README]) {
      const dates = [...read(doc).matchAll(/verified-(\d{4}--\d{2}--\d{2})/g)].map((m) => m[1]);
      for (const found of dates) expect(found).toBe(shieldsDate);
    }
  });
});

describe("provenance is quoted, not paraphrased", () => {
  // A compliance or procurement reviewer copies this section into a review
  // document. If it drifts from what the packages actually export, the reviewer
  // is citing something untrue.
  for (const doc of [JS_README, PY_README]) {
    it(`${doc} names all three provenance constants`, () => {
      const text = read(doc);
      expect(text).toContain("DATA_VERSION");
      expect(text).toContain("SOURCE_LAW");
      expect(text).toContain("LAST_VERIFIED");
    });
  }

  for (const doc of PUBLISHED_DOCS) {
    it(`${doc} quotes the dataset's own sources array`, () => {
      const text = read(doc);
      expect(text).toContain("ONS Code Geographique National");
      expect(text).toContain("othmanus/algeria-cities");
    });
  }

  it("the published constants are the ones the docs claim", () => {
    expect(DATA_VERSION).toBe("3.0.0");
    expect(SOURCE_LAW).toBe(
      "Loi 26-06 du 4 avril 2026, JO n°25; décret présidentiel 26-206 du 25 mai 2026, JO n°40",
    );
    expect(LAST_VERIFIED).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe("the unverified parent-wilaya mapping never leaks", () => {
  // data/raw/reform.json carries a `todo` string per new wilaya naming an
  // UNVERIFIED postal-prefix candidate mère. ADR-005 refuses to ship that table,
  // and publish-npm.yml deletes data/raw/ from the tarball for the same reason.
  //
  // Publishing a wrong administrative mapping is worse than publishing none: a
  // reader cannot tell a heuristic from a citation once it is in a README, and
  // an address encoded against a guessed mère is wrong in production.
  //
  // This checks the LEAK, not the mention. An earlier version searched for
  // strings like "32 El Bayadh" and failed on the missing-postal-code table,
  // where that is simply the wilaya a commune belongs to. A test that fires on
  // correct prose gets the prose rewritten, which is the test damaging the docs.
  const reform = JSON.parse(read("data/raw/reform.json")) as {
    newWilayas: { code: string; nom_fr: string; todo?: string }[];
  };
  const wilayas = JSON.parse(read("data/wilayas.json")) as {
    wilayas: { wilaya_num: number; nom_fr: string }[];
  };
  const nameOf = new Map(wilayas.wilayas.map((w) => [w.wilaya_num, w.nom_fr]));

  /**
   * Every (new wilaya, candidate parent) pair the stub hints at, derived from
   * the `todo` strings rather than hard-coded — so if a maintainer edits the
   * stub, this test follows.
   */
  const pairs = reform.newWilayas.flatMap((entry) => {
    const m = entry.todo?.match(/candidate:\s*(\d{2})\s+([^(]+?)\s*\(/i);
    const parentCode = m?.[1];
    const parentName = m?.[2]?.trim();
    if (parentCode === undefined || parentName === undefined) return [];
    const childName = entry.nom_fr ?? nameOf.get(Number(entry.code)) ?? "";
    return childName ? [{ childName, parentName, parentCode }] : [];
  });

  it("the stub is still parseable, so this test is still meaningful", () => {
    // If this fails, the todo format changed and the checks below silently
    // stopped covering anything.
    expect(pairs.length).toBe(11);
  });

  // Every committed document, not just the four published pages: docs/ is public
  // on GitHub, and DATA_PROVENANCE.md and DECISIONS.md are the files that
  // discuss the mapping in the most detail — the likeliest place to slip.
  const committedDocs = [
    ...PUBLISHED_DOCS,
    "docs/DATA_PROVENANCE.md",
    "docs/DATA_POLICY.md",
    "docs/DECISIONS.md",
    "docs/MIGRATION.md",
    "SUPPORT.md",
    "CONTRIBUTING.md",
    "docs/RUNBOOK.md",
  ];

  for (const doc of committedDocs) {
    it(`${doc} never pairs a new wilaya with a candidate parent`, () => {
      const lines = read(doc).split("\n");

      for (const { childName, parentName, parentCode } of pairs) {
        for (const [i, line] of lines.entries()) {
          // Co-occurrence ON ONE LINE is the leak shape: a table row
          // `| 59 Aflou | 03 Laghouat |`, or a sentence saying Aflou was
          // detached from Laghouat. Either name alone is innocent, which is why
          // the whole-document check produced false positives.
          // `\b${parentCode}\b` is not tight enough: a word boundary sits
          // between the "26" and the "-" of "décret 26-206" and of "Loi 26-06",
          // so the instrument numbers this project cites in every one of these
          // documents read as a leak of the candidate parent 26 Medea. Require
          // the code NOT to be part of a longer numeric or hyphenated token. A
          // real leak -- the table row `| 67 Ksar El Boukhari | 26 Medea |`, or
          // a sentence detaching one from the other -- still trips it.
          const codeAlone = new RegExp(`(?<![\\d-])${parentCode}(?![\\d-])`);
          const leaked =
            line.includes(childName) && (line.includes(parentName) || codeAlone.test(line));
          expect(
            leaked,
            `${doc}:${i + 1} pairs "${childName}" with candidate parent "${parentCode} ${parentName}":\n  ${line.trim()}`,
          ).toBe(false);
        }
      }
    });

    it(`${doc} carries none of the generator's candidate text`, () => {
      const text = read(doc);
      for (const entry of reform.newWilayas) {
        if (entry.todo) expect(text).not.toContain(entry.todo);
      }
    });
  }

  it("the mapping really is still unfilled, so these docs are current", () => {
    // If a maintainer fills the mapping, this fails and every "not yet sourced"
    // sentence in the docs becomes false and has to be rewritten. That is the
    // intended coupling: the docs and the data change together.
    expect(reform.newWilayas).toHaveLength(11);
    expect(reform.newWilayas.every((w) => w.todo !== undefined)).toBe(true);
  });

  for (const doc of [JS_README, PY_README]) {
    it(`${doc} states that the mapping is unfilled`, () => {
      expect(read(doc)).toMatch(/stub|not (yet )?(in the dataset|sourced|available)|unfilled/i);
    });
  }
});

describe("the 48 documented gaps are published in full", () => {
  // "48 communes have no postal code" is a claim a reader can only trust if the
  // list is there. Publishing the count without the list is how a dataset asks
  // to be taken on faith.
  it("the constant still holds 48 ids", () => {
    expect(COMMUNES_MISSING_POSTAL_CODE).toHaveLength(48);
  });

  // The names a reader actually sees, derived from the dataset rather than
  // hard-coded, so this test cannot drift from the data it is checking.
  const uncoded = (
    JSON.parse(read("data/communes.json")) as {
      communes: {
        wilaya_num: number;
        nom_fr: string;
        daira_fr: string;
        code_postal: string | null;
      }[];
    }
  ).communes.filter((c) => c.code_postal === null);

  for (const doc of [JS_README, PY_README]) {
    it(`${doc} names every commune that has no postal code`, () => {
      const text = read(doc);
      expect(uncoded).toHaveLength(48);

      // Checking all 27 by name, not counting table rows: a table that lost a
      // row still looks complete, and a row count would also match some
      // unrelated table that happens to start with a number.
      const missing = uncoded
        .filter((c) => !text.includes(c.nom_fr))
        .map((c) => `${c.wilaya_num} ${c.nom_fr}`);
      expect(missing, `${doc} omits documented gaps: ${missing.join(", ")}`).toEqual([]);
    });
  }
});

describe("no marketing adjective survives review", () => {
  // The rule for every document in this session: no marketing adjective where a
  // number would do. A claim that cannot be measured cannot be checked by a
  // sceptical reader, and this package's whole pitch is that its claims can be.
  // "the only" and "the best" are banned as SELF-DESCRIPTION, not as English.
  // "the only official identifier", "the only two deprecated names at the root"
  // and "the only other package carrying the 69-wilaya map" are all statements
  // of fact, and a check that rejects them teaches the writer to write worse
  // sentences. So the superlatives are matched only where they describe a
  // package, library, dataset or solution.
  const banned =
    /\b(blazing|lightning[- ]fast|ultra-|insanely|massively|super[- ]fast)\b|\bthe (only|best) (algeria\w*|npm |pypi |python |javascript |typescript )?(package|library|dataset|solution|choice)\b/i;

  for (const doc of PUBLISHED_DOCS) {
    it(`${doc} has none`, () => {
      const offenders = read(doc)
        .split("\n")
        .map((line, i) => [i + 1, line] as const)
        .filter(([, line]) => banned.test(line));
      expect(offenders, `${doc}: ${JSON.stringify(offenders)}`).toEqual([]);
    });
  }
});

describe("the Python README publishes no JavaScript-measured number", () => {
  // Bytes and microseconds measured on Node against the JS bundle say nothing
  // about a wheel on CPython. Copying them across is the easiest possible way
  // to publish a false number, because both files are being written from the
  // same notes.
  // DERIVED, not listed. This was a hardcoded list of the figures current in
  // v2, and the v3 README rewrite orphaned six of its eight entries: they
  // forbade strings that existed nowhere, while every *current* JS figure went
  // unguarded. A denylist of literals cannot survive the rewrite of the file it
  // describes, so the figures are read back out of that file instead.
  const jsFigures = (): string[] => {
    const js = read(JS_README);
    const out = new Set<string>(["gzip"]);
    // Every gzip size in the entry-point table, and the two in the badge.
    for (const m of js.matchAll(/\*{0,2}([\d.]+)\s*kB/g)) out.add(`${m[1] as string} kB`);
    for (const m of js.matchAll(/gzip-([\d.]+)%20kB%20%C2%B7%20([\d.]+)%20kB/g)) {
      out.add(`${m[1] as string} kB`);
      out.add(`${m[2] as string} kB`);
    }
    // Raw byte counts from the Vite tree-shaking paragraph: "3720 B", "81 096 B".
    for (const m of js.matchAll(/\*{0,2}([\d\u00a0 ]{3,})\s*B\b/g)) {
      const digits = (m[1] as string).replace(/[\u00a0 ]/g, "");
      if (digits.length >= 3) out.add(digits);
    }
    return [...out];
  };

  it("derives a non-trivial list of figures from the JS README", () => {
    const figures = jsFigures();
    // Seven table rows + badge + Vite byte counts, minus duplicates.
    expect(figures.length, "the JS README's size table stopped parsing").toBeGreaterThanOrEqual(8);
    expect(figures, "the /wilayas row should be among them").toContain("2.35 kB");
  });

  it("none of the JS figures appear", () => {
    const text = read(PY_README);
    for (const n of jsFigures()) {
      expect(text, `packages/python/README.md leaks the JS-measured "${n}"`).not.toContain(n);
    }
  });

  it("and no JavaScript framework recipe appears", () => {
    // Matched as an IMPORT, not as a bare word. "ZR Express" is a real Algerian
    // carrier and belongs in the shipping recipe; a bare /\bExpress\b/ flagged
    // it and pushed the brand name out of the prose, which is the test breaking
    // the docs rather than checking them.
    expect(read(PY_README)).not.toMatch(
      /\b(from|require|import)\s*\(?\s*["'`](express|hono|react|next)/i,
    );
    expect(read(PY_README)).not.toMatch(/\bNext\.js\b/);
  });
});

describe("the machine-readable dataset descriptors", () => {
  // dataset.jsonld (schema.org/Dataset) and datapackage.json (Frictionless)
  // exist to be crawled and consumed by tools, not read by people -- which
  // means nobody will ever notice them going stale. They restate counts and a
  // version that live in exactly one place, so they get the same treatment as
  // the README badges.
  const jsonld = JSON.parse(read("dataset.jsonld")) as {
    version: string;
    variableMeasured: { name: string; value: number }[];
    license: string;
    distribution: { contentUrl: string }[];
  };
  const dp = JSON.parse(read("datapackage.json")) as {
    version: string;
    resources: { name: string; path: string }[];
    licenses: { name: string }[];
  };

  it("both declare the same data version as the package", () => {
    expect(jsonld.version).toBe(DATA_VERSION);
    expect(dp.version).toBe(DATA_VERSION);
  });

  it("the counts in dataset.jsonld match the dataset", () => {
    const measured = new Map(jsonld.variableMeasured.map((v) => [v.name, v.value]));
    expect(measured.get("wilayas")).toBe(WILAYA_COUNT);
    expect(measured.get("dairas")).toBe(DAIRA_COUNT);
    expect(measured.get("communes")).toBe(COMMUNE_COUNT);
    expect(measured.get("communes with a postal code")).toBe(POSTAL_CODE_COUNT);
    expect(measured.get("communes without a postal code")).toBe(
      COMMUNES_MISSING_POSTAL_CODE.length,
    );
  });

  it("both state CC0, matching LICENSE", () => {
    expect(jsonld.license).toContain("publicdomain/zero/1.0");
    expect(dp.licenses[0]?.name).toBe("CC0-1.0");
  });

  it("every datapackage resource points at a file that exists", () => {
    // A Frictionless consumer resolves these paths; a renamed data file would
    // make the descriptor point at nothing.
    for (const r of dp.resources) {
      expect(() => read(r.path), `${r.name} -> ${r.path}`).not.toThrow();
    }
  });

  it("every jsonld distribution URL names a data file that exists", () => {
    for (const d of jsonld.distribution) {
      const file = d.contentUrl.split("/data/")[1];
      expect(file, d.contentUrl).toBeDefined();
      expect(() => read(`data/${file ?? ""}`), d.contentUrl).not.toThrow();
    }
  });
});

describe("the descriptor and manifest claims found wrong in review", () => {
  const jsonld = JSON.parse(read("dataset.jsonld")) as {
    datePublished: string;
    dateModified: string;
  };
  const dp = JSON.parse(read("datapackage.json")) as {
    resources: { name: string; path: string; dialect?: { property?: string } }[];
  };
  const pyproject = read("packages/python/pyproject.toml");

  it("dataset.jsonld is not modified before it was published", () => {
    // It shipped with datePublished 2026-07-21 and dateModified 2026-07-20,
    // which schema.org consumers and Google Dataset Search read as inconsistent.
    expect(jsonld.dateModified >= jsonld.datePublished).toBe(true);
  });

  it("dataset.jsonld's dateModified is the real verification date", () => {
    // Tie it to the one date the project actually maintains, so it cannot rot
    // independently of LAST_VERIFIED.
    expect(jsonld.dateModified).toBe(LAST_VERIFIED);
  });

  it("every datapackage resource says where its array lives", () => {
    // data/*.json are JSON OBJECTS wrapping the rows under a key. Without a
    // dialect naming that key, a conforming Frictionless reader sees a
    // non-tabular object and cannot apply the declared fields; the prose note
    // "Records live under the `wilayas` key" is for humans only.
    for (const r of dp.resources) {
      expect(r.dialect?.property, `${r.name} needs dialect.property`).toBeDefined();
      const doc = JSON.parse(read(r.path)) as Record<string, unknown>;
      const key = r.dialect?.property ?? "";
      expect(Array.isArray(doc[key]), `${r.path} should hold an array at "${key}"`).toBe(true);
    }
  });

  it("the Python package does not advertise TypeScript", () => {
    // The description was pasted from the npm manifest, so the PyPI page for a
    // pure-Python package promised "JSON and TypeScript".
    const desc = /^description = "(.*)"$/m.exec(pyproject)?.[1] ?? "";
    expect(desc).not.toMatch(/TypeScript/i);
    expect(desc.length).toBeGreaterThan(40);
  });

  it("every repo-relative project_url in pyproject points at a file that exists", () => {
    // Changelog pointed at packages/python/CHANGELOG.md, which did not exist,
    // so the PyPI sidebar link 404'd.
    const urls = [
      ...pyproject.matchAll(/^\w+ = "https:\/\/github\.com\/[^"]*\/blob\/main\/([^"]+)"$/gm),
    ];
    expect(urls.length, "expected at least one blob/main url to check").toBeGreaterThan(0);
    for (const [, path] of urls) {
      expect(() => read(path ?? ""), path).not.toThrow();
    }
  });
});

describe("every documented count comes from shared/facts.json", () => {
  // ── Why this block exists ────────────────────────────────────────────────
  //
  // The ADR-018 correction pass moved "communes with no postal code" from 27 to
  // 48 and "shared codes" from 38 to 17. The root README was updated. llms.txt
  // was not -- and llms.txt is the file written FOR AI assistants, so for ten
  // months the one document aimed at the largest possible audience taught a
  // dataset this repository does not ship, including a pair of numbers (1493
  // coded + 27 missing) that do not sum to 1541. Three more survived in the two
  // package READMEs, where they render on npm and PyPI, and one of them was a
  // worked example claiming `findByPostalCode("19046")` returns three communes
  // in Setif, Khenchela and Relizane. It returns two, in Setif and Khenchela.
  //
  // Nothing failed. That is the whole problem: a wrong count in prose is
  // invisible to every gate this repository has, and a reader cannot tell.
  //
  // ── Why it matches CLAIMS and not bare numbers ───────────────────────────
  //
  // The obvious test -- "the string 27 must not appear in any README" -- cannot
  // work here. `27 Mostaganem` and `38 Tissemsilt` are wilaya codes, and they
  // appear in the very tables that list the documented gaps. A test that
  // rejected them would push correct content out of the docs, which is the test
  // breaking the documentation rather than checking it.
  //
  // So each entry below pins a SENTENCE SHAPE and captures the number inside
  // it. A document that does not make the claim is skipped; a document that
  // makes it must make it correctly. Adding a new phrasing to a README without
  // adding it here is the one gap left, and it is why `facts.json` is also
  // asserted against the generated constants: the numbers themselves cannot
  // drift, only a new sentence can escape the net.
  //
  // See docs/DECISIONS.md ADR-022.

  const facts = JSON.parse(read("shared/facts.json")) as {
    dataVersion: string;
    sourceLaw: string;
    lastVerified: string;
    counts: { wilayas: number; dairas: number; communes: number };
    postal: {
      withCode: number;
      missing: number;
      missingNeverPublished: number;
      missingWithdrawn: number;
      distinctCodes: number;
      sharedCodes: number;
      communesSharingACode: number;
      maxCommunesPerCode: number;
    };
    records: { total: number; ids: number };
    searchKeys: { total: number; distinct: number; duplicates: number; distinctDairaNames: number };
    corrections: { total: number; withdrewCode: number; reassignedCode: number };
  };

  // facts.json is generated from the same model as generated/meta.ts. Pinning
  // them against each other means a wrong number cannot enter through the
  // generator either -- one of the two would have to be edited by hand.
  it("facts.json agrees with the generated constants", () => {
    expect(facts.counts.wilayas).toBe(WILAYA_COUNT);
    expect(facts.counts.dairas).toBe(DAIRA_COUNT);
    expect(facts.counts.communes).toBe(COMMUNE_COUNT);
    expect(facts.postal.withCode).toBe(POSTAL_CODE_COUNT);
    expect(facts.postal.missing).toBe(COMMUNES_MISSING_POSTAL_CODE.length);
    expect(facts.dataVersion).toBe(DATA_VERSION);
    expect(facts.sourceLaw).toBe(SOURCE_LAW);
    expect(facts.lastVerified).toBe(LAST_VERIFIED);
  });

  // These two were TAUTOLOGIES until 2027-01-02, and green by algebra.
  //
  // `buildFacts` defines missingNeverPublished = missing - withdrawn and
  // missingWithdrawn = withdrawn, so the first asserted (m - w) + w === m and
  // w === w. The second asserted withCode + (total - withCode) === total. Both
  // would have stayed green through any corruption of the underlying data,
  // which is the one thing a gate must not do.
  //
  // They now compare facts.json against the DATASET and the correction LEDGER --
  // two independent artifacts - so the identity has something to fail against.
  it("the two causes of a missing code partition the 48, against the ledger", () => {
    const communes = getCommunes();
    const missing = communes.filter((commune) => commune.postalCode === null);
    expect(facts.postal.missing).toBe(missing.length);
    expect(facts.postal.withCode).toBe(communes.length - missing.length);

    const ledger = JSON.parse(read("data/raw/postal-corrections.json")) as {
      corrections: readonly { readonly postalCodeTo: string | null }[];
    };
    const withdrew = ledger.corrections.filter((entry) => entry.postalCodeTo === null).length;
    expect(
      facts.postal.missingWithdrawn,
      "withdrawn gaps must equal the ledger's null-to rows",
    ).toBe(withdrew);
    expect(facts.postal.missingNeverPublished).toBe(missing.length - withdrew);
  });

  it("coded and missing communes sum to the commune count, counted from the data", () => {
    const communes = getCommunes();
    expect(facts.counts.communes).toBe(communes.length);
    expect(facts.postal.withCode + facts.postal.missing).toBe(communes.length);
  });

  const { postal, counts, corrections, records, searchKeys } = facts;

  /** [what the number means, how a document phrases it, the only right answer] */
  const CLAIMS: readonly (readonly [string, RegExp, number])[] = [
    // --- communes with no postal code ---
    [
      "communes with no postal code",
      /(\d+) of the 1541 communes are published without/g,
      postal.missing,
    ],
    [
      "communes with no postal code",
      /(\d+) of the 1541 communes have `postal_code = None`/g,
      postal.missing,
    ],
    ["communes with no postal code", /carry a postal code; \*\*(\d+)\*\* do not/g, postal.missing],
    ["communes with no postal code", /and (\d+) do not; the 1493 resolve/g, postal.missing],
    [
      "communes with no postal code",
      /Communes with \*\*no\*\* postal code \| \*\*(\d+)\*\*/g,
      postal.missing,
    ],
    [
      "communes with no postal code",
      /Communes with `code_postal: null` \| \*\*(\d+)\*\*/g,
      postal.missing,
    ],
    ["communes with no postal code", /the other (\d+) are `None`/g, postal.missing],
    [
      "communes with no postal code",
      /== len\(COMMUNES_MISSING_POSTAL_CODE\) == (\d+)/g,
      postal.missing,
    ],
    ["communes with no postal code", /The (\d+) communes with no postal code/g, postal.missing],
    ["communes with no postal code", /the (\d+) missing postal codes/g, postal.missing],
    ["communes with no postal code", /the (\d+) documented gaps/g, postal.missing],
    [
      "communes with no postal code",
      /(\d+) communes ship with `code_postal: null`/g,
      postal.missing,
    ],
    ["communes with no postal code", /the-(\d+)-communes-with-no-postal-code/g, postal.missing],
    // docs/RUNBOOK.md annotates a jq one-liner with its own row count. That
    // number sat at 27 while the command beside it printed 48 rows, which is
    // the worst place for a stale count: the reader runs the command and is
    // told the output is wrong.
    ["communes with no postal code", /missing postal code \((\d+) of them\)/g, postal.missing],

    // --- codes shared by more than one commune ---
    ["shared postal codes", /(\d+) of the 1476 distinct codes are shared/g, postal.sharedCodes],
    ["shared postal codes", /(\d+) of which are shared by more than/g, postal.sharedCodes],
    [
      "shared postal codes",
      /\*\*(\d+)\*\* codes are used by more than one commune/g,
      postal.sharedCodes,
    ],
    [
      "shared postal codes",
      /Codes shared by more than one commune \| \*\*(\d+)\*\*/g,
      postal.sharedCodes,
    ],
    [
      "shared postal codes",
      /Distinct codes \*\*shared\*\* by more than one commune \| \*\*(\d+)\*\*/g,
      postal.sharedCodes,
    ],
    ["shared postal codes", /wrong on (\d+) codes/g, postal.sharedCodes],
    ["shared postal codes", /\((\d+) codes are shared\)/g, postal.sharedCodes],
    ["shared postal codes", /(\d+) codes are shared/g, postal.sharedCodes],

    // --- communes that carry a code ---
    [
      "communes carrying a postal code",
      /\*\*(\d+)\*\* of the 1541 communes carry a postal code/g,
      postal.withCode,
    ],
    [
      "communes carrying a postal code",
      /Communes \*\*carrying\*\* a postal code \| \*\*(\d+)\*\*/g,
      postal.withCode,
    ],
    [
      "communes carrying a postal code",
      /Communes with a postal code \| \*\*(\d+)\*\*/g,
      postal.withCode,
    ],
    ["communes carrying a postal code", /(\d+) of 1541; the other/g, postal.withCode],

    // --- distinct codes ---
    [
      "distinct postal codes",
      /Distinct non-null postal codes \| \*\*(\d+)\*\*/g,
      postal.distinctCodes,
    ],
    [
      "distinct postal codes",
      /\*\*Distinct\*\* non-null postal codes \| \*\*(\d+)\*\*/g,
      postal.distinctCodes,
    ],

    // --- the two causes ---
    ["gaps never published", /(\d+) of the 48 are never published/g, postal.missingNeverPublished],
    ["gaps whose code was withdrawn", /\*\*(\d+) were withdrawn\*\*/g, postal.missingWithdrawn],

    // --- the correction ledger ---
    ["corrected communes", /of (\d+) daira corrections/g, corrections.total],

    // --- record and id totals ---
    //
    // These four classes were documented in more than twenty places and every
    // one of them was wrong after the v3 recount, because ADR-022's gate only
    // ever looked at postal-code claims. The id count is the worst of them: a
    // reader who trusts "all 2107 ids" and writes a length assertion gets a
    // green test against a number the dataset stopped holding.
    ["records in the dataset", /\b(\d+) records x 2 language layers/g, records.total],
    ["records in the dataset", /all (\d+) records\b/g, records.total],
    ["records in the dataset", /record in (\d+) where/g, records.total],
    ["records in the dataset", /\bin (\d+) has an English exonym/g, records.total],
    ["records in the dataset", /one record in (\d+)\b/g, records.total],
    ["records in the dataset", /Freezing (\d+) records/g, records.total],
    ["records in the dataset", /but one record in (\d+)\b/g, records.total],
    ["records in the dataset", /\b(\d+) records, so a `__dict__`/g, records.total],
    ["records in the dataset", /\b(\d+) duplicate English strings/g, records.total],

    ["synthesized record ids", /all (\d+) ids/g, records.ids],
    ["synthesized record ids", /\b(\d+) ids, in\b/g, records.ids],
    ["synthesized record ids", /Two ids out of (\d+)/g, records.ids],
    ["synthesized record ids", /Two ids in (\d+)/g, records.ids],
    ["synthesized record ids", /(\d+) wrong ids out of/g, 2],
    ["synthesized record ids", /ids out of (\d+)\b/g, records.ids],
    ["synthesized record ids", /\b(\d+) record ids and\b/g, records.ids],
    ["synthesized record ids", /Synthesized ids \| (\d+), all unique/g, records.ids],
    ["synthesized record ids", /the (\d+) synthesized ids/g, records.ids],
    ["synthesized record ids", /All (\d+) synthesized ids/g, records.ids],
    ["synthesized record ids", /every one of the (\d+) ids/gi, records.ids],

    ["search keys", /= (\d+) keys\b/g, searchKeys.total],
    ["search keys", /\b(\d+) keys by digest/g, searchKeys.total],
    ["search keys", /all (\d+) keys\b/g, searchKeys.total],
    ["search keys", /the (\d+)-key search corpus/g, searchKeys.total],
    ["search keys", /\b(\d+) object literals/g, searchKeys.total],
    ["search keys", /over all (\d+) keys/g, searchKeys.total],
    ["search keys", /scanning (\d+) keys/g, searchKeys.total],
    ["search keys", /ANY of the (\d+) keys/g, searchKeys.total],
    ["search keys", /the (\d+) keys that/g, searchKeys.total],
    ["search keys", /a \.sort\(\) over (\d+)/g, searchKeys.total],
    ["search keys", /\((\d+) keys, 3055 distinct\)/g, searchKeys.total],

    ["duplicate search keys", /\b(\d+) of the 4336 keys are duplicates/g, searchKeys.duplicates],

    // The only commune-count pattern here, and a deliberately narrow one. The
    // tier counts are not pinned by a bold-number pattern for the reason set
    // out below -- a pattern that cannot tell "**58 wilayas**", stated as
    // history, from a current count would force the history out of the docs --
    // but "returns all N communes" is a statement about what an accessor does
    // TODAY and cannot be read as history. It gates ADR-028's claim that an
    // `include`-scoped view still hands back the whole table.
    ["communes", /returns all (\d+) communes/g, counts.communes],

    ["distinct daira names", /only (\d+) distinct daira names/g, searchKeys.distinctDairaNames],
    [
      "distinct daira names",
      /carry only (\d+) distinct daira names/g,
      searchKeys.distinctDairaNames,
    ],
    ["distinct daira names", /over only (\d+) distinct names/g, searchKeys.distinctDairaNames],

    // The tier counts are deliberately NOT pinned by a bold-number pattern.
    // "**58 wilayas**" and "**48 wilayas**" are the pre-reform maps, stated
    // correctly as history in llms.txt and the migration guide, and a pattern
    // that cannot tell a historical count from a current one would force that
    // history out of the docs. WILAYA_COUNT, DAIRA_COUNT and COMMUNE_COUNT are
    // already pinned against generated/meta.ts by `facts.json agrees with the
    // generated constants` above, and against the crawlable descriptors by
    // `the machine-readable dataset descriptors`.
  ];

  // Every file a reader or a crawler can reach, not just the four on the
  // registries: docs/ is linked from all of them and llms.txt points at it.
  //
  // The runbook and shared/contract/ were the gap this list had. Both were in
  // DOCS_WITH_IDS -- so a dead *id* in them failed the build -- and in neither
  // was a *count* ever checked. shared/contract/ids.md still read "1493
  // communes have one, 27 have null" and "38 are shared by more than one
  // commune" against an actual 48 and 17, and docs/RUNBOOK.md annotated a jq
  // command with "(27 of them)" while the command itself printed 48 rows. The
  // contract is the document both language implementations are written
  // against, and the runbook is what a maintainer copies from, so a stale count
  // in either is worse than one in a README: it gets executed.
  const FACT_BEARING = [
    ...PUBLISHED_DOCS,
    "packages/mcp/README.md",
    "packages/js/CHANGELOG.md",
    "packages/python/CHANGELOG.md",
    "docs/DATA_PROVENANCE.md",
    "docs/DATA_POLICY.md",
    "docs/MIGRATION.md",
    "docs/DECISIONS.md",
    "docs/RUNBOOK.md",
    "shared/contract/cli.md",
    "shared/contract/ids.md",
    "shared/contract/normalize.md",
    "shared/contract/reform.md",
    "shared/contract/search.md",
    "shared/contract/slug.md",
    "SUPPORT.md",
    "CONTRIBUTING.md",
  ];

  for (const doc of FACT_BEARING) {
    it(`${doc} states every count correctly`, () => {
      const text = read(doc);
      const wrong: string[] = [];

      for (const [label, pattern, expected] of CLAIMS) {
        // A fresh RegExp per document: a /g regex carries lastIndex between
        // calls, so sharing one silently skips matches in the second file.
        for (const match of text.matchAll(new RegExp(pattern.source, "g"))) {
          const found = Number(match[1]);
          if (found !== expected) {
            wrong.push(`"${match[0]}" says ${found} for ${label}, but it is ${expected}`);
          }
        }
      }

      expect(wrong, `${doc} contradicts shared/facts.json:\n  ${wrong.join("\n  ")}`).toEqual([]);
    });
  }

  /**
   * How many CLAIMS each fact-bearing file matches, pinned exactly.
   *
   * The control for the loop above, and the same kind of control as
   * `EXPECTED_STATE_KEYS` in `benchmarks/import-time.bench.mjs`: a document that
   * matches NO pattern passes "states every count correctly" by construction,
   * and keeps passing through any corruption. That is not a check, it is a
   * tautology wearing one.
   *
   * It also guards the wrapping. Every pattern here is a single-line regex, so
   * reflowing `carry a postal code; **48** do not` across two lines silently
   * un-gates that number with nothing going red -- and `shared/contract/` is
   * covered by neither the `format` globs nor `.prettierignore`, so nothing
   * else pins its wrapping at all.
   *
   * Pinned EXACTLY rather than as a floor: a floor of one would not notice
   * ids.md dropping from ten matches to nine, which is precisely what a reflow
   * does. Verified by reflowing one claim across a newline -- the number it
   * states does not change, no other test goes red, and this one does.
   *
   * A file legitimately entitled to zero needs a reason, not an exemption:
   * `shared/contract/reform.md` states the counts that are pinned ELSEWHERE
   * (`WILAYA_COUNT`, `DAIRA_COUNT`, `COMMUNE_COUNT` are asserted against
   * `generated/meta.ts` by "facts.json agrees with the generated constants")
   * plus the postal-prefix divergence rate, which is not in `facts.json`
   * because it is measured against two dataset states rather than one.
   *
   * Raising a number is the normal cost of adding a checked sentence. LOWERING
   * one means a claim stopped being matched, which is the defect this exists to
   * catch -- find out why before editing it.
   */
  const PINNED_CLAIM_COUNTS: Record<string, number> = {
    // 12 -> 14: ADR-028 added two, both in the `createDataset` section -- the
    // 1541 communes an `include`-scoped view still returns from `getCommunes`
    // (which also needed a CLAIMS pattern of its own, added above),
    // and the 2168 records that all carry all three names, which is why
    // `formatName`'s fallback never fires on the shipped data.
    "packages/js/README.md": 14,
    // 13 -> 15: ADR-028's `create_dataset` section, the same two claims its
    // TypeScript twin added -- the 1541 communes an `include`-scoped view still
    // returns, and the 2168 records that all carry all three names.
    "packages/python/README.md": 15,
    "README.md": 3,
    "llms.txt": 4,
    "packages/mcp/README.md": 0,
    // A changelog's numbers are historical BY CONSTRUCTION -- "the daira count is
    // 558, from 566" and a v2.0.0 size table reading "wilayas + 566 dairas" are
    // both correct as records of their release. packages/js/CHANGELOG.md also
    // quotes the ADR-022 defect verbatim ('llms.txt said "1493 carry a postal
    // code and 27 do not"'), and a pattern matching that sentence would demand
    // it say 48, forcing the history out of the document to satisfy the gate.
    "packages/js/CHANGELOG.md": 0,
    "packages/python/CHANGELOG.md": 1,
    "docs/DATA_PROVENANCE.md": 10,
    "docs/DATA_POLICY.md": 3,
    "docs/MIGRATION.md": 1,
    "docs/DECISIONS.md": 9,
    "docs/RUNBOOK.md": 1,
    // Entitled to zero, like reform.md, and for the same kind of reason: the
    // CLI contract is about the SHAPE of the output, not about what the
    // dataset contains. The only numbers in it are the wilaya code range
    // (1-69, pinned against generated/meta.ts by "facts.json agrees with the
    // generated constants") and the row counts of two fixture cases, which are
    // pinned by the fixture's own digests. Restating the postal-code or
    // search-key counts here would be a copy to keep in step for no reader.
    "shared/contract/cli.md": 0,
    "shared/contract/ids.md": 10,
    "shared/contract/normalize.md": 1,
    "shared/contract/reform.md": 0,
    "shared/contract/search.md": 4,
    "shared/contract/slug.md": 3,
    "SUPPORT.md": 1,
    "CONTRIBUTING.md": 0,
  };

  it("every fact-bearing file is listed in PINNED_CLAIM_COUNTS", () => {
    expect([...FACT_BEARING].sort()).toEqual(Object.keys(PINNED_CLAIM_COUNTS).sort());
  });

  for (const doc of FACT_BEARING) {
    it(`${doc} matches exactly ${String(PINNED_CLAIM_COUNTS[doc] ?? 0)} claim(s)`, () => {
      const text = read(doc);
      let matched = 0;
      for (const [, pattern] of CLAIMS) {
        matched += [...text.matchAll(new RegExp(pattern.source, "g"))].length;
      }
      expect(
        matched,
        `${doc} matches ${String(matched)} claim patterns, pinned at ` +
          `${String(PINNED_CLAIM_COUNTS[doc] ?? 0)}. FEWER means a sentence was reworded or ` +
          "REFLOWED out of its pinned shape and its number is no longer checked -- find out " +
          "which before touching this number. MORE means a new checked claim was added, " +
          "which is good: raise the number in the same commit.",
      ).toBe(PINNED_CLAIM_COUNTS[doc] ?? 0);
    });
  }

  // The sum sentence is its own check: it is the one claim that was wrong in a
  // way no single-number pattern catches -- the Python README read
  // "1493 + 30 = 1541", which is both arithmetically false and disagreed with
  // the table three lines above it.
  it("any published sum actually adds up", () => {
    for (const doc of FACT_BEARING) {
      for (const m of read(doc).matchAll(/(\d+) \+ (\d+) = (\d+) communes/g)) {
        const [, a, b, total] = m;
        expect(Number(a) + Number(b), `${doc}: "${m[0]}" does not add up`).toBe(Number(total));
        expect(Number(total), `${doc}: "${m[0]}" totals the wrong thing`).toBe(counts.communes);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// ADR-022 gates PROSE: `FACT_BEARING` lists `.md` files and the claim patterns
// are sentence shapes. Three facts escaped it by not being prose.
//
// `pyproject.toml`'s `description` is the summary PyPI renders under the
// package name, and it said "566 daïras" through the entire v3.0.0 release --
// the release whose only purpose was correcting 566 to 558. PyPI metadata is
// immutable per version, so that page stays wrong until the next tag.
// `dataset.jsonld` contradicted itself, claiming 566 in two differently worded
// sentences while its own `numberOfItems` said 558.
//
// Worse, `scripts/build-data.ts` EMITS a header into `generated/communes.ts`
// naming `Sidi Ameur` as shared between wilayas 32 and 64. ADR-023 renumbered
// old 64 to new 68 two releases ago. A wrong wilaya code shipped inside the
// generated file itself -- the most authoritative place in the package for a
// reader to find one -- because it is a string in a generator.
// ---------------------------------------------------------------------------
describe("the facts gate reaches past prose, into metadata and generated headers", () => {
  const facts = JSON.parse(read("shared/facts.json")) as {
    counts: { wilayas: number; dairas: number; communes: number };
  };
  const { wilayas, dairas, communes } = facts.counts;

  // `dataset.jsonld` deliberately says "most other sources still describe
  // Algeria as having 58 wilayas, which was correct only until April 2026" --
  // a TRUE sentence about the past, and the reason this gate cannot simply
  // compare every number it finds. The carve-out is per clause and deliberately
  // narrow, and the tests below assert that it stays narrow: if it ever
  // swallowed the live claims too, `checked` would fall to zero and fail.
  const HISTORICAL = /still describe|was correct only|until April|formerly|before the 2026/i;
  const clauseAround = (text: string, at: number): string => {
    const start = text.lastIndexOf(".", at - 1) + 1;
    const end = text.indexOf(".", at);
    return text.slice(start, end === -1 ? text.length : end);
  };

  it.each([
    ["packages/python/pyproject.toml", /^description = "(.*)"$/m],
    ["dataset.jsonld", /"name": "(Algeria administrative divisions[^"]*)"/],
    // dataset.jsonld's `description` carries the counts too, in different
    // wording ("daira entries"), which is why one search-and-replace fixed the
    // name and missed this. It was unguarded until the review caught it.
    ["dataset.jsonld", /"description": "([^"]*)"/],
  ])("%s states the current counts, not a superseded one", (file, pattern) => {
    const text = pattern.exec(read(file))?.[1] ?? "";
    expect(text, `${file}: no description matched`).not.toBe("");
    const found = [...text.matchAll(/(\d[\d ,]*) (wilayas|daïras|daïra entries|communes)/g)];
    expect(found.length, `${file} should state all three counts`).toBeGreaterThanOrEqual(3);
    let checked = 0;
    for (const m of found) {
      const digits = m[1] ?? "";
      const unit = m[2] ?? "";
      if (HISTORICAL.test(clauseAround(text, m.index))) continue;
      const want = unit === "wilayas" ? wilayas : unit === "communes" ? communes : dairas;
      expect(Number(digits.replace(/[ ,]/g, "")), `${file}: "${digits} ${unit}"`).toBe(want);
      checked++;
    }
    expect(checked, `${file}: every count was written off as historical`).toBeGreaterThanOrEqual(3);
  });

  it("dataset.jsonld agrees with facts.json wherever it states a count", () => {
    // Positively, not as a denylist. The first version of this test forbade
    // exactly 566 and 591 -- the two values that had been wrong -- so a future
    // drift to any third value would have passed it.
    const json = read("dataset.jsonld");
    const units: Record<string, number> = {
      wilayas: wilayas,
      daïras: dairas,
      "daïra entries": dairas,
      communes: communes,
    };
    let seen = 0;
    for (const m of json.matchAll(/(\d[\d  ,]*) (wilayas|daïras|daïra entries|communes)/g)) {
      const unit = m[2] as string;
      const digits = (m[1] as string).replace(/[  ,]/g, "");
      if (HISTORICAL.test(clauseAround(json, m.index))) continue;
      expect(Number(digits), `dataset.jsonld: "${digits} ${unit}"`).toBe(units[unit]);
      seen++;
    }
    expect(seen, "dataset.jsonld stopped stating any live count").toBeGreaterThanOrEqual(5);

    // numberOfItems is the machine-readable sibling those sentences must match.
    const doc = JSON.parse(json) as { variableMeasured?: { value?: number }[] };
    const values = (doc.variableMeasured ?? []).map((v) => v.value);
    expect(values, "numberOfItems no longer carries the daira count").toContain(dairas);
  });

  it("the generated commune header's shared-name examples are true of the data", () => {
    const header = read("packages/js/src/generated/communes.ts").split("const ROWS")[0] ?? "";

    const byName = new Map<string, number[]>();
    for (const c of getCommunes()) {
      const seen = byName.get(c.name.fr) ?? [];
      if (!seen.includes(c.wilaya)) seen.push(c.wilaya);
      byName.set(c.name.fr, seen);
    }
    const shared = [...byName.values()].filter((w) => w.length > 1).length;

    // The count the header claims, and every worked example in it.
    const claimed = /(\d+) commune names are\s*\/\/?\s*shared across wilayas/.exec(
      header.replace(/\n/g, " "),
    );
    expect(claimed, "the header no longer states a shared-name count").not.toBeNull();
    expect(Number(claimed?.[1]), "shared-name count in the generated header").toBe(shared);

    const examples = [...header.matchAll(/`([^`]+)` in (\d+) and (\d+)/g)];
    expect(examples.length, "the header should work at least one example").toBeGreaterThan(0);
    for (const m of examples) {
      const name = m[1] ?? "";
      expect(byName.get(name), `the header names "${name}", which is not a commune`).toBeDefined();
      expect(
        [...(byName.get(name) ?? [])].sort((x, y) => x - y),
        `"${name}" in the header`,
      ).toEqual([Number(m[2]), Number(m[3])].sort((x, y) => x - y));
    }
  });
});

// ---------------------------------------------------------------------------
// The README's bundle-size table was never gated by anything. ADR-022 covers
// counts; `.size-limit.js` enforces budgets against the BUILD, not against the
// prose. So the table drifted for two releases and nobody noticed that the
// `getWilayas`-only row read 64.73 kB against a real 3.06 kB -- a 21x
// overstatement that told readers the root was a trap after it had been fixed.
//
// A published size can legitimately sit well under its budget, so the only
// assertion available is the one that would have caught this: a figure the
// build could not possibly produce, because it exceeds the budget CI enforces.
// ---------------------------------------------------------------------------
describe("the README's size table cannot exceed the budgets CI enforces", () => {
  const sizeLimit = read(".size-limit.js");
  const budgets = new Map<string, number>();
  for (const m of sizeLimit.matchAll(/name:\s*"([^"]+)"[\s\S]*?limit:\s*"([\d.]+)\s*kB"/g)) {
    budgets.set(m[1] as string, Number(m[2]));
  }

  it("parsed every budget from .size-limit.js", () => {
    expect(budgets.size, "no budgets parsed — the config's shape changed").toBeGreaterThanOrEqual(
      8,
    );
    expect(budgets.get("root, getWilayas only")).toBeDefined();
  });

  const ROWS: Record<string, string> = {
    "`algeria-wilayas-communes/wilayas`": "/wilayas",
    "`algeria-wilayas-communes/dairas`": "/dairas",
    "`algeria-wilayas-communes/communes`": "/communes",
    "`algeria-wilayas-communes/zod`": "/zod",
    "`algeria-wilayas-communes/legacy`": "/legacy",
    "`algeria-wilayas-communes` (root, full API)": "root, full API",
    "`algeria-wilayas-communes` (root, `getWilayas` only)": "root, getWilayas only",
  };

  it("every row's published figure is within its budget", () => {
    const readme = read("packages/js/README.md");
    let checked = 0;
    for (const [label, budgetName] of Object.entries(ROWS)) {
      const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const row = new RegExp(`\\|\\s*${esc}\\s*\\|\\s*\\*{0,2}([\\d.]+)\\s*kB`).exec(readme);
      expect(row, `README has no size row for ${label}`).not.toBeNull();
      const budget = budgets.get(budgetName);
      expect(budget, `.size-limit.js has no budget named "${budgetName}"`).toBeDefined();
      expect(
        Number(row?.[1]),
        `README claims ${row?.[1]} kB for ${label}, over its ${String(budget)} kB budget`,
      ).toBeLessThanOrEqual(budget as number);
      checked++;
    }
    expect(checked, "not every row was checked").toBe(Object.keys(ROWS).length);
  });

  it("the gzip badge agrees with the wilayas and root rows", () => {
    const readme = read("packages/js/README.md");
    const badge = /gzip-([\d.]+)%20kB%20%C2%B7%20([\d.]+)%20kB/.exec(readme);
    expect(badge, "the gzip badge changed shape").not.toBeNull();
    const rowOf = (label: string) => {
      const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return Number(
        new RegExp(`\\|\\s*${esc}\\s*\\|\\s*\\*{0,2}([\\d.]+)\\s*kB`).exec(readme)?.[1],
      );
    };
    expect(Number(badge?.[1]), "badge's small figure vs the /wilayas row").toBe(
      rowOf("`algeria-wilayas-communes/wilayas`"),
    );
    expect(Number(badge?.[2]), "badge's large figure vs the root full-API row").toBe(
      rowOf("`algeria-wilayas-communes` (root, full API)"),
    );
  });
});
