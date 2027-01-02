"""``python -m algeria_wilayas_communes`` - the dataset from a terminal.

The Python half of a CLI that already exists in JavaScript
(``packages/js/src/cli-core.ts``). That file is the **specification**, not a
loose model: same nine commands, same flags, same exit codes, and ``--json``
output that is byte-identical across the two languages. The claim a reader
should be able to check in one line is::

    diff <(npx algeria-wilayas-communes postal 19018 --json) \\
         <(python -m algeria_wilayas_communes postal 19018 --json)

and ``shared/fixtures/cli.json`` is what keeps it true in CI. The rules behind
it - what is pinned, what is deliberately allowed to differ, and why - are in
``shared/contract/cli.md``.

Design rules carried over from the JavaScript side, all of them load-bearing:

- **Zero dependencies, hand-rolled argv parsing.** ``argparse`` is stdlib and
  would have been allowed, but it is not used: it owns ``--help``, its error
  text, and its exit code 2, and none of those three would then match the
  JavaScript CLI's. Mirroring a hand-rolled parser is less work than bending
  ``argparse`` into agreeing with one.
- **``--json`` on every command.** The human table is for humans; anything that
  might get piped into ``jq`` has a machine-readable form that is the real API.
- **Exit codes mean something.** 0 found, 1 not found, 2 usage error. A lookup
  that misses is not a crash, and a typo in a flag is not a miss.
- **It composes the public API only.** No reach into ``_indexes`` or
  ``_loader``. If the CLI can do it, a consumer can do it.

**Why this is a separate module from ``__main__.py``.** Everything here is
pure: it takes an argv sequence and an output sink and returns an exit code.
``__main__.py`` is the shim that wires it to ``sys``. The split is what lets
the exit-code contract be tested without spawning a subprocess, and nothing
here touches ``sys.stdout`` or ``sys.exit``, so a test can assert on exactly
what a user would see.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Sequence
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Callable

from ._api import (
    find_by_postal_code,
    get_commune,
    get_communes_of_wilaya,
    get_dairas_of_wilaya,
    get_wilaya,
    get_wilayas,
)
from ._constants import (
    COMMUNE_COUNT,
    DAIRA_COUNT,
    DATA_VERSION,
    LAST_VERIFIED,
    SOURCE_LAW,
    WILAYA_COUNT,
)
from ._guards import is_postal_code
from ._models import Commune, Daira, Name, Wilaya
from ._reform import Reform, get_reform
from ._search import DEFAULT_LIMIT, SearchResult, search

#: How this CLI is invoked. The one token that differs from the JavaScript
#: usage text, which says ``npx algeria-wilayas-communes``. Everything else in
#: USAGE below is the same wording, and ``shared/fixtures/cli.json`` carries
#: the text with this substring as a ``{invocation}`` placeholder so that both
#: suites assert against one template rather than against two copies.
INVOCATION = "python -m algeria_wilayas_communes"

USAGE = f"""algeria-wilayas-communes — Algeria's 69 wilayas, 558 daïras, 1541 communes

Usage
  {INVOCATION} <command> [argument] [flags]

Commands
  search <query>        ranked search in Arabic, French or English
  postal <code>         communes holding a 5-digit postal code
  wilaya <code>         one wilaya (1-69) and its counts
  communes <code>       every commune of a wilaya
  dairas <code>         every daïra of a wilaya
  commune <id>          one commune by id
  wilayas               list all 69 wilayas
  reform                the 2026 reform (Loi 26-06) facts
  version               data version and provenance

Flags
  --json                machine-readable output
  --limit <n>           cap results (search, default 20)
  --lang <ar|fr|en>     restrict search to one language
  -h, --help            this text

Examples
  {INVOCATION} search "سطيف"
  {INVOCATION} postal 19018
  {INVOCATION} communes 19 --json | jq '.[].name.fr'

Exit codes: 0 found, 1 not found, 2 usage error."""


@dataclass(frozen=True)
class Io:
    """Where output goes.

    Injected rather than imported, exactly as the JavaScript ``Io`` type is, so
    a test can capture what a user would see. ``__main__.py`` passes writers
    onto ``sys.stdout`` and ``sys.stderr``.

    Both callables take one line WITHOUT a trailing newline and are expected to
    add one, like ``print``. The byte stream a command produces is therefore
    ``"".join(line + "\\n" for line in lines)``, which is what the fixture
    records and what ``diff`` compares.
    """

    out: Callable[[str], None]
    err: Callable[[str], None]


class UsageError(Exception):
    """Raised for a usage error, so the shim can exit 2 rather than 1."""


@dataclass(frozen=True)
class _Flags:
    json: bool = False
    limit: int | None = None
    lang: str | None = None


@dataclass(frozen=True)
class _Parsed:
    cmd: str | None
    arg: str | None
    flags: _Flags


# --------------------------------------------------------------------------
# JavaScript's Number(), mirrored
# --------------------------------------------------------------------------

#: The exact set JavaScript trims before parsing a numeric string: WhiteSpace
#: plus LineTerminator. NOT ``str.strip()``'s set and not ``\\s``'s - the two
#: runtimes disagree on both (see shared/contract/README.md, "Language notes").
#: ``U+FEFF`` is in JavaScript's set and not in Python's; ``U+001C``-``U+001F``
#: are in Python's ``\\s`` and not in JavaScript's.
_JS_WHITESPACE = (
    "\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006"
    "\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
)

#: A StringNumericLiteral in decimal form. Strict on purpose: ``float()`` also
#: accepts ``"nan"``, ``"inf"`` and digit separators like ``"1_0"``, none of
#: which JavaScript's ``Number()`` accepts.
_JS_DECIMAL = re.compile(r"[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?\Z")

#: ``Number("0x13")`` is 19. A non-decimal radix takes no sign and no exponent.
_JS_RADIX_PREFIXES = frozenset({"0x", "0X", "0o", "0O", "0b", "0B"})
_JS_RADIX = (
    (re.compile(r"0[xX]([0-9a-fA-F]+)\Z"), 16),
    (re.compile(r"0[oO]([0-7]+)\Z"), 8),
    (re.compile(r"0[bB]([01]+)\Z"), 2),
)


def _js_number(text: str) -> float | None:
    """``Number(text)`` as JavaScript computes it; ``None`` for ``NaN``.

    Mirrored rather than approximated with ``int(text)`` because the argument
    parser's two numeric flags are part of the cross-language surface, and
    ``int()`` disagrees with ``Number()`` on inputs a user can really type:
    ``int("0x13")`` raises where ``Number("0x13")`` is 19, ``int("")`` raises
    where ``Number("")`` is 0, and ``int("1e1")`` raises where ``Number("1e1")``
    is 10. Accepting a value in one language and rejecting it in the other is a
    divergence even when both outcomes are "an error", because the exit codes
    differ: 0 on one side, 2 on the other.

    Example:
        >>> _js_number("19")
        19.0
        >>> _js_number("0x13")
        19.0
        >>> _js_number("")
        0.0
        >>> _js_number("abc") is None
        True
        >>> _js_number("1_0") is None
        True
    """
    stripped = text.strip(_JS_WHITESPACE)
    if not stripped:
        return 0.0
    if stripped in {"Infinity", "+Infinity"}:
        return math.inf
    if stripped == "-Infinity":
        return -math.inf
    # Checked before the decimal branch and never falling through to it: "0b1"
    # is binary 1 in JavaScript, and letting it reach `float()` would make it
    # NaN, while "0x" with no body must stay NaN rather than become 0.
    #
    # Both cases of each prefix are spelled out rather than folded with
    # `.lower()`. Case folding is what _normalize.py is for, the package has a
    # hard rule against a second implementation of it, and `toLowerCase()` and
    # `str.lower()` do not agree on every code point anyway - the one place
    # this parser must be exact about ASCII is the worst place to reach for it.
    if stripped[:2] in _JS_RADIX_PREFIXES:
        for pattern, radix in _JS_RADIX:
            match = pattern.match(stripped)
            if match is not None:
                try:
                    return float(int(match.group(1), radix))
                except OverflowError:
                    # `int()` has no ceiling and `float()` does; JavaScript's
                    # Number is a double throughout and saturates to Infinity.
                    return math.inf
        return None
    if _JS_DECIMAL.match(stripped) is not None:
        return float(stripped)
    return None


def _js_integer(text: str) -> int | None:
    """``Number(text)`` when ``Number.isInteger`` accepts it, else ``None``.

    ``NaN``, ``Infinity`` and ``1.5`` all come back ``None``, which is the one
    answer the two callers need: both report "that is not a number I can use"
    with their own message.

    Example:
        >>> _js_integer("19")
        19
        >>> _js_integer("1.5") is None
        True
        >>> _js_integer("Infinity") is None
        True
    """
    value = _js_number(text)
    if value is None or not math.isfinite(value) or value != int(value):
        return None
    return int(value)


# --------------------------------------------------------------------------
# Argument parsing
# --------------------------------------------------------------------------


def parse_args(argv: Sequence[str]) -> _Parsed:
    """Split argv into a command, its argument and the flags.

    Positional arguments after the command are rejoined with spaces, so
    ``search bordj bou arreridj`` needs no quoting through a shell.
    """
    json_flag = False
    limit: int | None = None
    lang: str | None = None
    positional: list[str] = []

    index = 0
    while index < len(argv):
        token = argv[index]
        if token == "--json":
            json_flag = True
        elif token in {"-h", "--help"}:
            # Returns immediately, exactly like the JavaScript parser: anything
            # after --help is not validated, because the user asked for help
            # and telling them their next flag is also wrong helps nobody.
            return _Parsed(cmd="help", arg=None, flags=_Flags(json=json_flag))
        elif token == "--limit":
            index += 1
            # `--limit` with no value used to yield NaN and silently return
            # nothing.
            if index >= len(argv):
                raise UsageError("--limit needs a number")
            raw = argv[index]
            number = _js_integer(raw)
            if number is None or number < 1:
                raise UsageError(f'--limit expects a positive integer, got "{raw}"')
            limit = number
        elif token == "--lang":
            index += 1
            # Missing value and wrong value take the SAME branch, and the
            # message renders a missing one as `""`. That is the JavaScript
            # parser's behaviour (`got "${v ?? ""}"`), not an accident: two
            # messages here would be two strings to keep in step for one
            # mistake.
            value = argv[index] if index < len(argv) else None
            if value not in {"ar", "fr", "en"}:
                raise UsageError(f'--lang expects ar, fr or en, got "{value or ""}"')
            lang = value
        elif token.startswith("-"):
            raise UsageError(f'unknown flag "{token}"')
        else:
            positional.append(token)
        index += 1

    rest = " ".join(positional[1:])
    return _Parsed(
        cmd=positional[0] if positional else None,
        arg=rest or None,
        flags=_Flags(json=json_flag, limit=limit, lang=lang),
    )


def _wilaya_arg(arg: str | None) -> Wilaya:
    """Parse a wilaya code, rejecting anything outside 1-69 readably.

    Validation is delegated to ``get_wilaya`` rather than done twice. Checking
    ``is_wilaya_code`` first and then re-checking the lookup leaves a branch
    that can never be taken - the guard has already proved the lookup
    succeeds - and two gates for one question is how the two get to disagree.
    """
    if arg is None:
        raise UsageError("this command needs a wilaya code (1-69)")
    number = _js_integer(arg)
    # Reject "abc" and "1.5" here, so the message names the real problem
    # instead of reporting a NaN lookup as a missing wilaya.
    if number is None:
        raise UsageError(f'"{arg}" is not a wilaya code (expected 1-69)')
    wilaya = get_wilaya(number)
    if wilaya is None:
        raise UsageError(f'"{arg}" is not a wilaya code (expected 1-69)')
    return wilaya


# --------------------------------------------------------------------------
# JSON, byte-for-byte
# --------------------------------------------------------------------------


def _wilaya_json(wilaya: Wilaya, pre_reform_count: int) -> dict[str, Any]:
    """One wilaya, keyed and ordered as ``JSON.stringify`` emits it.

    Two things here are not obvious and both are byte-visible.

    ``codeText`` comes LAST, after the two counts, because the JavaScript
    record is the generated literal spread into a new object with ``codeText``
    added (``indexes.ts``), and ``JSON.stringify`` follows insertion order. The
    Python dataclass declares ``code_text`` second. Serializing by field order
    would have produced valid, equivalent, non-identical JSON - which is the
    failure mode a ``diff`` exists to catch and a ``json.loads`` comparison
    does not.

    ``parentWilaya`` is present only above ``pre_reform_count``. On the
    JavaScript side the key is genuinely absent for codes 1..58 - they have no
    *wilaya mère* - and present-and-``null`` for 59..69 while the mapping stub
    is unfilled, and the difference is load-bearing: absent means the question
    does not apply, ``null`` means it applies and the answer is not published.
    A Python dataclass cannot omit a field, so ``parent_wilaya`` is ``None`` in
    both states and the serializer has to decide by code. The boundary is read
    off ``REFORM.previous_wilaya_count`` rather than hardcoded, so a 70th
    wilaya would not need this function edited.
    """
    payload: dict[str, Any] = {
        "code": wilaya.code,
        "name": _name_json(wilaya.name),
        "dairaCount": wilaya.daira_count,
        "communeCount": wilaya.commune_count,
        "codeText": wilaya.code_text,
    }
    if wilaya.code > pre_reform_count:
        payload["parentWilaya"] = wilaya.parent_wilaya
    return payload


def _name_json(name: Name) -> dict[str, Any]:
    return {"ar": name.ar, "fr": name.fr, "en": name.en}


def _daira_json(daira: Daira) -> dict[str, Any]:
    return {
        "id": daira.id,
        "wilaya": daira.wilaya,
        "name": _name_json(daira.name),
        "communeCount": daira.commune_count,
    }


def _commune_json(commune: Commune) -> dict[str, Any]:
    return {
        "id": commune.id,
        "wilaya": commune.wilaya,
        "daira": commune.daira,
        "name": _name_json(commune.name),
        "postalCode": commune.postal_code,
    }


def _reform_json(reform: Reform) -> dict[str, Any]:
    return {
        "law": reform.law,
        "journalOfficiel": reform.journal_officiel,
        "publishedOn": reform.published_on,
        "transitionDeadline": reform.transition_deadline,
        "operationalFrom": reform.operational_from,
        "previousWilayaCount": reform.previous_wilaya_count,
        "currentWilayaCount": reform.current_wilaya_count,
        "mappingComplete": reform.mapping_complete,
        "newWilayas": [
            {
                "code": entry.code,
                "parentCode": entry.parent_code,
                "source": entry.source,
                "confidence": entry.confidence,
            }
            for entry in reform.new_wilayas
        ],
    }


def _js_score(score: float) -> int | float:
    """A score as ``JSON.stringify`` would print it.

    The one number format the two languages do NOT agree on out of the box.
    Python's ``json`` renders a float through ``repr``, so an exact match
    scores ``1.0``; JavaScript prints an integral double as ``1``. Both use the
    shortest round-tripping representation for everything else, so
    ``0.41000000000000003`` is already identical on both sides and only the
    integral case needs converting.

    Example:
        >>> _js_score(1.0)
        1
        >>> _js_score(0.41000000000000003)
        0.41000000000000003
    """
    return int(score) if float(score).is_integer() else score


def _search_result_json(result: SearchResult, pre_reform_count: int) -> dict[str, Any]:
    # Dispatched on the record TYPE, not on `result.kind`. The two always agree
    # - `kind` is set from the type - but only `isinstance` narrows the union
    # for mypy, and narrowing it with an `assert` would put a statement that
    # `python -O` deletes in the middle of the serializer.
    item: dict[str, Any]
    if isinstance(result.item, Wilaya):
        item = _wilaya_json(result.item, pre_reform_count)
    elif isinstance(result.item, Daira):
        item = _daira_json(result.item)
    else:
        item = _commune_json(result.item)
    return {
        "kind": result.kind,
        "item": item,
        "wilaya": _wilaya_json(result.wilaya, pre_reform_count),
        "score": _js_score(result.score),
        "matched": result.matched,
    }


def dumps(value: Any) -> str:
    """``JSON.stringify(value, null, 2)``, byte for byte.

    Three settings carry the whole byte-identity claim, and all three are
    wrong by default:

    - ``indent=2`` matches the JavaScript call's third argument. It also
      switches Python's item separator from ``", "`` to ``","``, which is what
      removes the trailing spaces ``JSON.stringify`` never emits.
    - ``ensure_ascii=False`` keeps Arabic as Arabic. The default escapes every
      non-ASCII character to ``\\uXXXX``; ``JSON.stringify`` does not, and this
      dataset is more than half Arabic, so the default would make every
      record-returning command differ.
    - ``allow_nan=False`` refuses ``NaN`` and ``Infinity``, which Python would
      otherwise emit as bare tokens that are not JSON at all and that
      ``JSON.stringify`` renders as ``null``. Nothing in this dataset can
      produce one; the flag is here so that a future field which could fails
      loudly instead of emitting a file ``jq`` cannot read.

    Key ORDER is not a setting - ``sort_keys`` stays off and the dicts above
    are built in the order the JavaScript records carry. That order is not
    alphabetical (a wilaya is ``code, name, dairaCount, communeCount,
    codeText``), so sorting would have been a silent, total divergence.
    """
    return json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False)


# --------------------------------------------------------------------------
# Human-readable output
# --------------------------------------------------------------------------


def _widest(values: Sequence[str]) -> int:
    """Widest value in a column, so rows size themselves to the data."""
    return max((len(value) for value in values), default=0)


def _fixed2(value: float) -> str:
    """``value.toFixed(2)``.

    ``f"{value:.2f}"`` is ALMOST this and is not it: Python's format rounds
    half to even on the exact binary value, ``toFixed`` rounds half up. They
    differ on any double that sits exactly on a half-cent - ``0.125`` prints
    ``0.12`` in Python and ``0.13`` in JavaScript. No score in the current
    corpus lands there, which is exactly why this would have shipped and then
    broken on a data change rather than in review.

    Example:
        >>> _fixed2(0.125)
        '0.13'
        >>> _fixed2(1.0)
        '1.00'
    """
    return str(Decimal(value).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _print_communes(rows: Sequence[Commune], flags: _Flags, io: Io) -> int:
    if flags.json:
        io.out(dumps([_commune_json(row) for row in rows]))
        return 0 if rows else 1
    if not rows:
        io.out("no match")
        return 1
    # Size columns to the rows actually being printed, not to a guessed
    # constant, so nothing is ever cut. `ljust` NEVER truncates, which is the
    # point: the id is the lookup key for `commune`, and a cut id breaks the
    # obvious two-step workflow of listing and then looking one up.
    width_id = _widest([row.id for row in rows])
    width_fr = _widest([row.name.fr for row in rows])
    width_ar = _widest([row.name.ar for row in rows])
    for row in rows:
        # `is None`, not `or`: the JavaScript side uses `?? "—"`, which falls
        # through for null only. An empty-string code would print as empty
        # there and as an em dash here, and `is_postal_code` is the only thing
        # standing between the data and that divergence.
        code = row.postal_code if row.postal_code is not None else "—"
        io.out(
            f"{row.id.ljust(width_id)}  {row.name.fr.ljust(width_fr)}  "
            f"{row.name.ar.ljust(width_ar)}  {code}"
        )
    return 0


def reform_lines(reform: Reform) -> list[str]:
    """The human-readable ``reform`` output, as lines.

    Pure and public so BOTH arms of the ``mapping_complete`` branch are
    testable. Inline in the command one of them is unreachable: the mapping is
    unsourced today, so ``mapping_complete`` is always False and the warning
    could never be shown to be absent once it is filled. Taking the reform as a
    parameter turns a data-dependent branch into an ordinary one.

    The function names in the warning are Python's
    (``resolve_legacy_wilaya``, ``as_of="58"``) where the JavaScript CLI prints
    its own (``resolveLegacyWilaya``, ``asOf: "58"``). That is the second and
    last sanctioned divergence between the two CLIs - telling a Python user to
    call ``resolveLegacyWilaya`` would be a wrong answer. See
    ``shared/contract/cli.md``.
    """
    lines = [
        f"{reform.law} — {reform.journal_officiel}",
        # `published_on` is the JOURNAL OFFICIEL date, not the signing date.
        # The law is dated 4 April 2026 and the JO issue 5 April; reporting one
        # as the other is the specific mistake docs/DATA_PROVENANCE.md warns
        # about.
        f"published in the JO {reform.published_on}",
        f"transition ends {reform.transition_deadline}, operational from {reform.operational_from}",
        f"{reform.previous_wilaya_count} → {reform.current_wilaya_count} wilayas",
        # `String(false)` in JavaScript is "false"; `str(False)` in Python is
        # "False". Spelled out rather than lowercased, both because the package
        # allows exactly one implementation of case folding and because a
        # conditional says what the line is for.
        f"parent mapping complete: {'true' if reform.mapping_complete else 'false'}",
    ]
    if not reform.mapping_complete:
        # Say this plainly. Someone reaching for `reform` is exactly the person
        # about to call a resolver that raises.
        lines.append(
            "\nThe 58→69 parent mapping is unsourced, so resolve_legacy_wilaya,\n"
            'resolve_current_wilaya and as_of="58" raise. It is not guessed.'
        )
    return lines


def _print_search(rows: Sequence[SearchResult], flags: _Flags, io: Io) -> int:
    if flags.json:
        pre_reform = get_reform().previous_wilaya_count
        io.out(dumps([_search_result_json(row, pre_reform) for row in rows]))
        return 0 if rows else 1
    if not rows:
        io.out("no match")
        return 1
    for row in rows:
        # Only a commune has a postal code to show; a wilaya or daira hit
        # leaves the column blank rather than printing an em dash, which would
        # claim the record has no code when it cannot have one.
        code = ""
        if isinstance(row.item, Commune):
            code = row.item.postal_code if row.item.postal_code is not None else "—"
        io.out(
            f"{row.kind.ljust(8)} {row.item.name.fr.ljust(26)} "
            f"{row.item.name.ar.ljust(22)} {row.wilaya.name.fr.ljust(18)} "
            f"{code.ljust(6)} {_fixed2(row.score)}"
        )
    return 0


# --------------------------------------------------------------------------
# The commands
# --------------------------------------------------------------------------


def _mistyped_flag_guard(cmd: str, flags: _Flags) -> None:
    """Reject ``--limit`` and ``--lang`` on the eight commands that ignore them.

    Accepting them elsewhere and ignoring them is the one case that returns a
    WRONG ANSWER instead of an error: ``communes 19 --limit 2`` printed all 60
    rows and exited 0. The contract is that a flag you typed is either honoured
    or rejected - "a typo in a flag is not a miss" cuts both ways.
    """
    if cmd == "search":
        return
    for name, value in (("--limit", flags.limit), ("--lang", flags.lang)):
        if value is not None:
            raise UsageError(f"{name} only applies to `search`")


def run(argv: Sequence[str], io: Io) -> int:
    """Run one command. Returns the exit code; raises ``UsageError`` for 2.

    Example:
        >>> lines: list[str] = []
        >>> io = Io(out=lines.append, err=lines.append)
        >>> run(["postal", "19018", "--json"], io)
        0
        >>> json.loads(lines[0])[0]["name"]["fr"]
        'Ain Lahdjar'
        >>> run(["commune", "no-such-commune"], io)
        1
    """
    parsed = parse_args(argv)
    cmd, arg, flags = parsed.cmd, parsed.arg, parsed.flags

    if cmd is None or cmd == "help":
        io.out(USAGE)
        return 2 if cmd is None else 0

    _mistyped_flag_guard(cmd, flags)

    if cmd == "search":
        if arg is None:
            raise UsageError("search needs a query")
        return _print_search(
            search(
                arg,
                lang=flags.lang,
                limit=DEFAULT_LIMIT if flags.limit is None else flags.limit,
            ),
            flags,
            io,
        )

    if cmd == "postal":
        if arg is None:
            raise UsageError("postal needs a 5-digit code")
        # Codes are strings and may start with 0; reject a bad shape loudly
        # rather than reporting "not found" for "1908".
        if not is_postal_code(arg):
            raise UsageError(f'"{arg}" is not a 5-digit postal code')
        return _print_communes(find_by_postal_code(arg), flags, io)

    if cmd == "wilaya":
        wilaya = _wilaya_arg(arg)
        if flags.json:
            io.out(dumps(_wilaya_json(wilaya, get_reform().previous_wilaya_count)))
        else:
            io.out(f"{wilaya.code_text}  {wilaya.name.fr} / {wilaya.name.ar} / {wilaya.name.en}")
            io.out(f"{wilaya.daira_count} daïras, {wilaya.commune_count} communes")
        return 0

    if cmd == "communes":
        return _print_communes(get_communes_of_wilaya(_wilaya_arg(arg).code), flags, io)

    if cmd == "dairas":
        dairas = get_dairas_of_wilaya(_wilaya_arg(arg).code)
        if flags.json:
            io.out(dumps([_daira_json(daira) for daira in dairas]))
        else:
            width_id = _widest([daira.id for daira in dairas])
            width_fr = _widest([daira.name.fr for daira in dairas])
            width_ar = _widest([daira.name.ar for daira in dairas])
            for daira in dairas:
                io.out(
                    f"{daira.id.ljust(width_id)}  {daira.name.fr.ljust(width_fr)}  "
                    f"{daira.name.ar.ljust(width_ar)}  {daira.commune_count}"
                )
        return 0

    if cmd == "commune":
        if arg is None:
            raise UsageError("commune needs an id, e.g. 19-ain-azel-ain-lahdjar")
        commune = get_commune(arg)
        if commune is None:
            io.out("null" if flags.json else f'no commune with id "{arg}"')
            return 1
        return _print_communes([commune], flags, io)

    if cmd == "wilayas":
        wilayas = get_wilayas()
        if flags.json:
            pre_reform = get_reform().previous_wilaya_count
            io.out(dumps([_wilaya_json(row, pre_reform) for row in wilayas]))
        else:
            for row in wilayas:
                io.out(
                    f"{row.code_text}  {row.name.fr.ljust(24)} {row.name.ar.ljust(20)} "
                    f"{str(row.daira_count).rjust(3)} daïras "
                    f"{str(row.commune_count).rjust(4)} communes"
                )
        return 0

    if cmd == "reform":
        reform = get_reform()
        if flags.json:
            io.out(dumps(_reform_json(reform)))
            return 0
        for line in reform_lines(reform):
            io.out(line)
        return 0

    if cmd == "version":
        if flags.json:
            io.out(
                dumps(
                    {
                        "dataVersion": DATA_VERSION,
                        "sourceLaw": SOURCE_LAW,
                        "lastVerified": LAST_VERIFIED,
                        "wilayas": WILAYA_COUNT,
                        "dairas": DAIRA_COUNT,
                        "communes": COMMUNE_COUNT,
                    }
                )
            )
        else:
            io.out(f"data {DATA_VERSION}, verified {LAST_VERIFIED}")
            io.out(SOURCE_LAW)
            io.out(f"{WILAYA_COUNT} wilayas, {DAIRA_COUNT} daïras, {COMMUNE_COUNT} communes")
        return 0

    raise UsageError(f'unknown command "{cmd}"')
