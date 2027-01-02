"""The Python half of the CLI contract.

``shared/fixtures/cli.json`` is generated from the JavaScript CLI by
``scripts/build-data.ts`` and read by BOTH suites - this file and
``tests/cli-contract.test.ts``. Together they are what makes the README's
one-line claim true in CI rather than true on the day it was written::

    diff <(npx algeria-wilayas-communes postal 19018 --json) \\
         <(python -m algeria_wilayas_communes postal 19018 --json)

Nothing here asserts an expected value that was typed by hand. The fixture is
the only source, exactly as for the other five contract fixtures: a number or a
string copied into this directory would be a second source of truth, free to
drift away from the generator and from the JavaScript suite that reads the same
file.

Every assertion compares BYTES, never parsed JSON. A ``json.loads`` comparison
passes for an implementation that emits the same records with different key
order, different indentation, or ``\\u0639`` where the data has ``ع``. ``diff``
passes for none of those, and ``diff`` is the claim.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from typing import Any

import pytest

from algeria_wilayas_communes._cli import INVOCATION, Io, UsageError, run
from conftest import load_fixture

CLI = load_fixture("cli")


def _invoke(argv: list[str]) -> tuple[int, str, str]:
    """Run one command line and return ``(exit code, stdout, stderr)``.

    The bytes, not the lines. ``Io`` is handed one line at a time and
    ``__main__`` passes ``print``, which appends exactly one ``\\n`` per call -
    so stdout is the lines each followed by a newline. ``console.log`` does the
    same thing on the JavaScript side, and that equivalence is what lets a
    line-based sink be compared byte-for-byte across the two languages.

    A ``UsageError`` is reported as exit 2 with the message as stderr, which is
    what the shim turns it into, so the tests assert the user-visible contract
    rather than the internal mechanism.
    """
    out: list[str] = []
    err: list[str] = []
    io = Io(out=out.append, err=err.append)

    def joined(lines: list[str]) -> str:
        return "".join(f"{line}\n" for line in lines)

    try:
        return run(argv, io), joined(out), joined(err)
    except UsageError as error:
        return 2, joined(out), str(error)


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _ids(cases: list[dict[str, Any]]) -> list[str]:
    """Readable pytest ids, so a failure names the command line."""
    return [" ".join(case["argv"]) or "<no arguments>" for case in cases]


# ---------------------------------------------------------------------------
# The usage text
# ---------------------------------------------------------------------------


def test_usage_text_is_the_shared_template_with_this_invocation() -> None:
    """One template serves both languages; only the invocation differs.

    Storing two copies of the text would let the wording drift on one side with
    nothing going red, and the wording is part of the surface - it is the only
    place a user is shown the nine commands and the three exit codes.
    """
    expected = CLI["usageTemplate"].replace("{invocation}", CLI["invocations"]["python"])
    assert _invoke([])[1] == expected


def test_the_recorded_python_invocation_is_the_one_this_package_uses() -> None:
    """The fixture's idea of how to run this CLI matches the module's.

    Without this the test above is circular in the one way that matters: it
    would pass for any invocation string as long as the fixture and the usage
    text agreed, including one that does not run anything.
    """
    assert CLI["invocations"]["python"] == INVOCATION
    assert INVOCATION == "python -m algeria_wilayas_communes"


@pytest.mark.parametrize("case", CLI["usage"], ids=_ids(CLI["usage"]))
def test_usage_exit_codes(case: dict[str, Any]) -> None:
    assert _invoke(case["argv"])[0] == case["exitCode"]


def test_help_exits_zero_and_no_command_exits_two_from_the_same_text() -> None:
    """The control for the loop above.

    If every usage case shared one exit code the parametrized test would still
    pass, and "I asked for help" and "I ran it wrong" are different outcomes
    that happen to print the same page.
    """
    assert {case["exitCode"] for case in CLI["usage"]} == {0, 2}
    assert len({_invoke(case["argv"])[1] for case in CLI["usage"]}) == 1


# ---------------------------------------------------------------------------
# Human-readable output, byte for byte
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("case", CLI["text"], ids=_ids(CLI["text"]))
def test_human_readable_output_is_byte_identical(case: dict[str, Any]) -> None:
    """The half of ``cli.md``'s promise that nothing used to check.

    ``json`` covers ``--json`` and ``errors`` covers stderr, so the rendering
    path itself -- the column widths over all 69 rows, the em dash, the
    null-postal placeholder, the ``no match`` line -- had no cross-language pin
    at all. It was verified by hand and then left to drift.
    """
    exit_code, stdout, _ = _invoke(case["argv"])
    assert exit_code == case["exitCode"]
    pinned = case["stdout"]
    assert len(stdout.encode("utf-8")) == pinned["bytes"]
    assert _sha256(stdout) == pinned["sha256"]
    if "text" in pinned:
        assert stdout == pinned["text"]


def test_text_cases_straddle_the_inline_limit_and_hold_no_json() -> None:
    """The control for the loop above.

    A ``--json`` case in this block would satisfy every assertion there while
    proving nothing about human rendering, and a fixture that inlined none of
    the cases would leave them pinned by digest alone -- still green, no longer
    readable when one breaks.
    """
    assert any("text" not in case["stdout"] for case in CLI["text"])
    assert any("text" in case["stdout"] for case in CLI["text"])
    for case in CLI["text"]:
        assert "--json" not in case["argv"]


def test_the_null_postal_row_renders_no_language_placeholder() -> None:
    """``None`` is the Python tell, ``undefined`` the JavaScript one.

    A commune with no postal code is the one record shape where each language's
    own empty value can leak into a rendered table and look deliberate.
    """
    holes = [case for case in CLI["text"] if case["argv"][0] == "commune"]
    assert len(holes) == 1
    rendered = holes[0]["stdout"].get("text")
    assert rendered is not None
    assert "None" not in rendered
    assert "undefined" not in rendered


# ---------------------------------------------------------------------------
# --json, byte for byte
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("case", CLI["json"], ids=_ids(CLI["json"]))
def test_json_output_is_byte_identical(case: dict[str, Any]) -> None:
    exit_code, stdout, _ = _invoke(case["argv"])
    assert exit_code == case["exitCode"]
    pinned = case["stdout"]
    # Byte length first: it is the assertion whose failure message is useful.
    # A digest mismatch says only "different", while "1501 != 1623 bytes" is
    # already a diagnosis.
    assert len(stdout.encode("utf-8")) == pinned["bytes"]
    assert _sha256(stdout) == pinned["sha256"]
    if "text" in pinned:
        assert stdout == pinned["text"]


def test_every_json_case_is_valid_json() -> None:
    """Parseable as well as identical.

    The digests above would be satisfied by two implementations that agree on
    the same malformed output, which is not as far-fetched as it sounds: both
    of these serializers are hand-written to control key order.
    """
    for case in CLI["json"]:
        stdout = _invoke(case["argv"])[1]
        json.loads(stdout)  # raises on anything that is not JSON


def test_the_fixture_covers_all_nine_commands() -> None:
    """The control that stops the contract being narrowed to what already agrees.

    A fixture covering six commands and a suite that loops over whatever it
    finds is green by omission, and the nine are the whole published surface.
    """
    covered = {
        next(token for token in case["argv"] if not token.startswith("-")) for case in CLI["json"]
    }
    assert covered == {
        "commune",
        "communes",
        "dairas",
        "postal",
        "reform",
        "search",
        "version",
        "wilaya",
        "wilayas",
    }


def test_empty_results_are_json_and_not_prose() -> None:
    """``[]``, ``[]`` and ``null`` - never "no match", which is the human form.

    Named rather than left to the digests because a port printing prose here
    still exits with the right code and still looks right in a terminal; only a
    caller piping into ``jq`` finds out.
    """
    by_argv = {" ".join(case["argv"]): case for case in CLI["json"]}
    assert by_argv["postal 00000 --json"]["stdout"]["text"] == "[]\n"
    assert by_argv["search zzzzzzzzzzzz --json"]["stdout"]["text"] == "[]\n"
    assert by_argv["commune no-such-commune --json"]["stdout"]["text"] == "null\n"
    # ...and all three still exit 1, because an empty answer is a miss.
    for argv in (
        "postal 00000 --json",
        "search zzzzzzzzzzzz --json",
        "commune no-such-commune --json",
    ):
        assert by_argv[argv]["exitCode"] == CLI["exitCodes"]["notFound"]


def test_a_score_of_one_is_not_serialized_as_one_point_zero() -> None:
    """The one number format the two languages do not agree on by default.

    Python's ``json`` renders a float through ``repr``, so an exact match scores
    ``1.0`` where ``JSON.stringify`` prints ``1``. The digests above catch it,
    but only in whichever search case happens to contain an exact match - this
    names the rule so the failure is readable.
    """
    stdout = _invoke(["search", "setif", "--json"])[1]
    assert '"score": 1,' in stdout
    assert '"score": 1.0' not in stdout


def test_arabic_survives_as_arabic() -> None:
    """``ensure_ascii=False``, stated as a behaviour rather than as a setting.

    The default would escape every Arabic character to ``\\uXXXX``: still valid
    JSON, still the same data, and a different byte on more than half the
    records in the dataset.
    """
    stdout = _invoke(["postal", "19018", "--json"])[1]
    assert "عين الحجر" in stdout
    assert "\\u0639" not in stdout


# ---------------------------------------------------------------------------
# Usage errors
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("case", CLI["errors"], ids=_ids(CLI["errors"]))
def test_usage_errors_match_message_for_message(case: dict[str, Any]) -> None:
    exit_code, stdout, stderr = _invoke(case["argv"])
    assert exit_code == case["exitCode"] == CLI["exitCodes"]["usageError"]
    assert stderr == case["stderr"]
    # Nothing on stdout. A usage error that also printed a record would make
    # `cmd | jq` succeed on garbage.
    assert stdout == ""


def test_hex_and_exponent_codes_are_accepted_exactly_as_javascript_accepts_them() -> None:
    """``Number()``, not ``int()``.

    ``int("0x13")`` raises where ``Number("0x13")`` is 19, so a port reaching
    for the obvious builtin exits 2 where JavaScript returns wilaya 19: the
    same input, a different exit code, and no ``--json`` fixture would notice
    because the command never gets far enough to print one.
    """
    assert _invoke(["wilaya", "0x13", "--json"])[1] == _invoke(["wilaya", "19", "--json"])[1]
    assert _invoke(["wilaya", "1e1", "--json"])[1] == _invoke(["wilaya", "10", "--json"])[1]
    # And the inputs that must still be refused, so the above is not just
    # "accepts everything".
    assert _invoke(["wilaya", "0xZZ"])[0] == CLI["exitCodes"]["usageError"]
    assert _invoke(["wilaya", "1_9"])[0] == CLI["exitCodes"]["usageError"]
    assert _invoke(["wilaya", "Infinity"])[0] == CLI["exitCodes"]["usageError"]


# ---------------------------------------------------------------------------
# The real process
# ---------------------------------------------------------------------------


def test_the_module_entry_point_emits_the_pinned_bytes() -> None:
    """``python -m algeria_wilayas_communes`` for real, on the headline command.

    Everything above drives ``run()`` in-process, which is what lets the exit
    codes be asserted without spawning. It cannot prove that the thing a user
    types emits those bytes: ``__main__.py``'s wiring, the ``SystemExit`` code
    and the stdout encoding are all outside it. The README quotes exactly one
    command, so exactly that command is run as a subprocess.
    """
    pinned = next(case for case in CLI["json"] if case["argv"] == ["postal", "19018", "--json"])
    completed = subprocess.run(
        [sys.executable, "-m", "algeria_wilayas_communes", *pinned["argv"]],
        capture_output=True,
        check=False,
    )
    assert completed.returncode == pinned["exitCode"]
    # Decoded from bytes rather than captured as text, so a stdout encoding
    # that mangles Arabic fails here instead of being silently repaired.
    assert completed.stdout.decode("utf-8") == pinned["stdout"]["text"]
    assert len(completed.stdout) == pinned["stdout"]["bytes"]


def test_the_module_entry_point_exits_two_with_the_pinned_hint() -> None:
    """The shim's own two lines, which ``run()`` never produces.

    ``errorHint`` is in the fixture because it carries the invocation, the one
    token the two CLIs do not share.
    """
    completed = subprocess.run(
        [sys.executable, "-m", "algeria_wilayas_communes", "bogus"],
        capture_output=True,
        check=False,
    )
    assert completed.returncode == CLI["exitCodes"]["usageError"]
    stderr = completed.stderr.decode("utf-8")
    assert stderr.startswith('error: unknown command "bogus"\n')
    assert CLI["errorHint"].replace("{invocation}", INVOCATION) in stderr
    assert completed.stdout == b""


def test_the_module_entry_point_exits_one_on_a_miss() -> None:
    """A lookup that misses is not a crash, through a real process boundary.

    Asserted on the spawned binary specifically: ``SystemExit(1)`` and an
    uncaught exception both leave a non-zero code, and only the shell sees the
    difference between 1 and 1-because-it-traced-back.
    """
    completed = subprocess.run(
        [sys.executable, "-m", "algeria_wilayas_communes", "commune", "no-such-commune"],
        capture_output=True,
        check=False,
    )
    assert completed.returncode == CLI["exitCodes"]["notFound"]
    assert completed.stderr == b""
