# The CLI contract

Both packages ship a command-line interface over the same dataset, with the
same nine commands. This document says what the two must agree on, byte for
byte, and names the two things they are allowed to differ on.

Reference implementations: `run()` in `packages/js/src/cli-core.ts` and
`run()` in `packages/python/src/algeria_wilayas_communes/_cli.py`.
Fixture: [`shared/fixtures/cli.json`](../fixtures/cli.json), asserted by
`tests/cli-contract.test.ts` and
`packages/python/tests/test_cli_contract.py`.

## Why the CLI is in the contract at all

The other five documents describe rules a *library* must follow. This one
describes a user interface, which is a strange thing to put under a
cross-language contract — until you notice that the CLI is the only part of
this product a reader can check without writing any code:

```sh
diff <(npx algeria-wilayas-communes postal 19018 --json) \
     <(python -m algeria_wilayas_communes postal 19018 --json)
```

That command is in both READMEs. Either it prints nothing or the claim that
"the two packages are one product" is marketing. Nothing else in this repo is
falsifiable in one line by someone who has installed neither package.

There is a second, less rhetorical reason. Everywhere else the two
implementations read the same records and answer the same questions; here they
*serialize*. Serialization is where two correct programs produce different
bytes — different key order, different indentation, `\u0639` instead of `ع`,
`1.0` instead of `1` — and every one of those differences is invisible to a
test that parses the output before comparing it. So the fixture pins bytes, and
both suites compare bytes.

## The nine commands

| Command | Argument | Exits 1 when |
|---|---|---|
| `search <query>` | a name in Arabic, French or English | nothing matches |
| `postal <code>` | a 5-digit code | no commune holds it |
| `wilaya <code>` | 1–69 | never (a bad code is a usage error) |
| `communes <code>` | 1–69 | never |
| `dairas <code>` | 1–69 | never |
| `commune <id>` | a commune id | no commune has that id |
| `wilayas` | — | never |
| `reform` | — | never |
| `version` | — | never |

Flags: `--json` on every command, `--limit <n>` and `--lang <ar|fr|en>` on
`search` only, `-h` / `--help` anywhere.

## Exit codes

**0 found, 1 not found, 2 usage error.** Three codes, and the distinction
between the last two is the one that earns its keep.

`postal 1908` is not a code that missed — it is not a code at all. Reporting it
as "not found" sends someone hunting for a commune when the fix is to add a
digit, so it exits 2. `postal 00000` is a well-formed code that nothing holds,
so it exits 1 and prints `[]`. A lookup that misses is not a crash, and a typo
in a flag is not a miss.

`--help` exits 0 and no command at all exits 2, from the same page of text. "I
asked for help" and "I ran it wrong" are different outcomes, and a port that
returns one code for both looks correct in every manual test.

## `--json` is byte-identical

Four settings carry the whole claim on the Python side, and all four are wrong
by default. `JSON.stringify(value, null, 2)` is the target:

| Setting | Why |
|---|---|
| `indent=2` | matches the third argument. It also switches Python's item separator from `", "` to `","`, which is what removes the trailing spaces `JSON.stringify` never emits. |
| `ensure_ascii=False` | the default escapes every non-ASCII character to `\uXXXX`. More than half of this dataset is Arabic, so the default would make every record-returning command differ. |
| `allow_nan=False` | Python would otherwise emit bare `NaN` and `Infinity`, which are not JSON; `JSON.stringify` renders them as `null`. Nothing here can produce one — the flag is so that a future field which could fails loudly instead of shipping a file `jq` cannot read. |
| `sort_keys` left OFF | see below. |

### Key order is part of the output

`JSON.stringify` follows insertion order, so the key order of a JavaScript
record is the key order of its JSON. None of the four record types is in
alphabetical order, and one of them is not in the order its Python dataclass
declares either:

| Record | Key order, as emitted |
|---|---|
| `Wilaya` | `code`, `name`, `dairaCount`, `communeCount`, `codeText`, `parentWilaya` |
| `Daira` | `id`, `wilaya`, `name`, `communeCount` |
| `Commune` | `id`, `wilaya`, `daira`, `name`, `postalCode` |
| `Name` | `ar`, `fr`, `en` |
| search result | `kind`, `item`, `wilaya`, `score`, `matched` |

`codeText` comes **last** on a wilaya, after both counts, because the
JavaScript record is the generated literal spread into a new object with
`codeText` added (`indexes.ts`). The Python dataclass declares `code_text`
second. A port that serializes by field order — `dataclasses.asdict()`, a
`pydantic` model, anything automatic — produces valid, equivalent,
**non-identical** JSON, and every test that parses before comparing stays
green. This is the single most likely divergence in the whole document, which
is why all four record types appear in the fixture rather than just the
interesting ones.

### `parentWilaya`: absent is not null

A wilaya carries three states, and the difference between the last two is
load-bearing (see [`reform.md`](reform.md)):

- codes 1–58 — the key is **absent**. They have no *wilaya mère*.
- codes 59–69, mapping unfilled — the key is **present and `null`**.
- codes 59–69, mapping filled — the key holds the parent code.

`undefined` means the question does not apply; `null` means it applies and the
answer is not published. TypeScript expresses this with an optional property. A
Python dataclass cannot omit a field, so `parent_wilaya` is `None` in both
states and the serializer decides by code, taking the boundary from
`REFORM.previous_wilaya_count` rather than hardcoding 58. `wilaya 1 --json` and
`wilaya 69 --json` are both in the fixture for this one rule.

### Numbers

Both runtimes print the shortest representation that round-trips, so a score of
`0.41000000000000003` is already identical on both sides. They disagree on
exactly one case: an **integral** double. `JSON.stringify(1)` is `1`, and
Python's `json` renders a float through `repr`, so an exact search match would
be `1.0`. The Python serializer converts an integral score to `int` first.

The human-readable `search` table has the same problem one layer down.
`score.toFixed(2)` rounds half **up** on the exact binary value; Python's
`f"{score:.2f}"` rounds half to **even**. They differ on any double that lands
exactly on a half-cent — `0.125` prints `0.12` in Python and `0.13` in
JavaScript. No score in the current corpus lands there, which is precisely why
the obvious format string would have shipped and then broken on a data change
rather than in review. The Python side uses
`Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)`, which is
what `toFixed` is defined to do.

## Argument parsing

Both CLIs hand-roll their argv parsing. On the Python side that is a deliberate
refusal of `argparse`, which is stdlib and would have been allowed: `argparse`
owns `--help`, its own error wording and its own exit code 2, and none of those
three would then match. Mirroring thirty lines is less work than bending
`argparse` into agreeing with them.

**`Number()`, not `int()`.** The numeric flags convert their argument the way
JavaScript does, because the two languages' obvious builtins disagree on inputs
a user can really type:

| Input | `Number()` | `int()` |
|---|---|---|
| `"0x13"` | 19 | raises |
| `"1e1"` | 10 | raises |
| `""` | 0 | raises |
| `"1_0"` | `NaN` | 10 |

So `wilaya 0x13` prints Setif in both languages, and `wilaya 1_9` is a usage
error in both. A port reaching for `int()` exits 2 where JavaScript exits 0 —
the same input, a different exit code — and no amount of `--json` fixture
coverage would notice, because the command never gets far enough to print
anything. `wilaya 0x13` and `wilaya 1.5` are both in the fixture.

The whitespace trimmed before conversion is given as an explicit character
class, for the reason in [`README.md`](README.md): JavaScript's set includes
`U+FEFF` and excludes `U+001C`–`U+001F`, and Python's `str.strip()` and `\s` do
the reverse.

**A flag is honoured or rejected, never ignored.** `--limit` and `--lang` mean
something only to `search`, and `communes 19 --limit 2` used to print all 60
rows and exit 0 — a wrong answer rather than an error. Accepting a flag and
ignoring it is the one failure mode here that returns data, so the other eight
commands reject both flags. Eight of the fixture's usage-error cases exist for
this.

**Positionals are rejoined with spaces**, so `search bordj bou arreridj` needs
no quoting through a shell. `-h` and `--help` return immediately and validate
nothing after themselves: a user who asked for help is not helped by being told
their next flag is also wrong.

## What the two CLIs are allowed to differ on

Two things, both recorded here so that a third cannot be added quietly.

**1. The invocation.** `npx algeria-wilayas-communes` against
`python -m algeria_wilayas_communes`. The fixture stores **one** usage template
with `{invocation}` where the command goes, and each suite substitutes its own
before comparing. Two stored copies of the text would let the wording drift on
one side with nothing going red, and the wording is part of the surface — it is
the only place a user is shown the nine commands and the three exit codes. The
same substitution applies to the shim's `Run \`… --help\` for usage.` line.

Note that the first line of the usage text names the *package*, which is
spelled `algeria-wilayas-communes` in both ecosystems, so it is not
substituted.

**2. The function names in the `reform` warning.** While the 58→69 parent
mapping is unsourced, `reform` warns that the derived API refuses to answer.
The JavaScript CLI names `resolveLegacyWilaya`, `resolveCurrentWilaya` and
`asOf: "58"`; the Python CLI names `resolve_legacy_wilaya`,
`resolve_current_wilaya` and `as_of="58"`, and says *raise* where the other
says *throw*. Telling a Python user to call `resolveLegacyWilaya` would be a
wrong answer, and the warning exists to stop someone calling a function that is
about to refuse.

This divergence is confined to the human-readable form. `reform --json` is the
reform record itself and is byte-identical, which is why the fixture pins
`reform --json` and not `reform`.

Everything else is identical, human-readable output included: the column
widths, the em dash printed for a commune with no postal code, the blank postal
column on a non-commune search hit, and the `no match` line.

## How it is enforced

`shared/fixtures/cli.json` is generated by running the real `run()` from
`cli-core.ts` — not by a generator's private copy of the rules — and records,
per command line:

- `json`: the exit code, and the stdout byte stream as a length and a SHA-256,
  plus the literal text for outputs under `inlineTextLimitBytes`. A digest-only
  fixture is a true pin and a miserable failure report; a fully literal one
  would restate the 69-wilaya and 60-commune dumps that `ids.json` already pins
  record by record. Both are asserted, so nothing rests on the cutoff being in
  the right place.
- `errors`: the exit code and the **message**, for every usage error. "Exit 2"
  alone would pass for a port that rejects everything. A non-numeric wilaya
  code and an out-of-range one deliberately produce the same sentence, because
  they are one question, and only a pinned string stops a port helpfully
  splitting them in two.
- `usage`: the exit code for `--help`, `-h` and no arguments, against the one
  usage template.

The byte stream is the lines a command emits, each followed by one `\n` —
`console.log` and `print` both do exactly that, which is what lets a line-based
output sink be compared byte-for-byte across the two languages. Output is
injected rather than written to stdout, in both implementations, so a test can
assert on precisely what a user would see and on the exit code without spawning
a process. Each suite then spawns its own entry point once, for the one command
the READMEs quote, because the shebang, the bundle and the `SystemExit` wiring
are outside `run()`.

Both suites also assert that the fixture covers all nine commands. Narrowing a
contract to the commands that already agree is the failure this directory
exists to prevent, and a suite that loops over whatever it finds is green by
omission.
