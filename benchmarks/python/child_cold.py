"""One cold sample: package import plus the first call, in a fresh interpreter.

Usage: ``python child_cold.py <op>`` -> ``{"importMs", "firstCallMs", "result"}``
on stdout, one JSON object, nothing else.

── Why a fresh interpreter per sample ───────────────────────────────────────

Every accessor in this package is memoized behind a module-level
``_x is None`` guard (``_indexes.py``) or ``functools.cache``
(``_loader.load``). The second call in a process reads a cache, so a loop
inside one process would measure the cold path once and the warm path fourteen
times. ``child-cold.mjs`` makes the same choice for the same reason.

── Why the cost is split in two ─────────────────────────────────────────────

Identical reasoning to the JavaScript side, with the roles reversed. There,
``v1`` pays on first call and ``v2`` pays during module evaluation, so a
harness reporting only one number could flatter either. Here there is one
implementation, but the split still decides what an optimization may claim:
the project's hard rule (``tests/test_hard_rules.py``) is that ``importMs``
must never contain a byte of data, so a change that shifted work into import
would look like a first-call win under a single total.

``importMs`` is the cost of this package's 13 modules **and the stdlib modules
they pull in** - not the cost of starting Python, which the orchestrator
reports separately because it is of the same order and a reader who is not
told will attribute it here.

── Why this file imports almost nothing before the timer ────────────────────

This is the trap this harness fell into on its first run, and the reason for
``_FORBIDDEN_PREWARM`` below. The preamble used ``pathlib``, ``json`` and a
``typing``-annotated helper module, and ``typing`` alone is 8.5 ms of the
package's own import cost. Pre-importing it moved 8.5 ms out of the measured
region and understated the import column by a third - while still printing a
perfectly plausible table.

So: ``os`` only (the interpreter has already imported it by the time user code
runs), ``os.path`` instead of ``pathlib``, the builtin ``__import__`` instead
of ``importlib``, and ``json`` imported *after* the measurement. Then the
forbidden-prewarm check asserts the discipline actually held, because the next
person to add a convenience import here will not remember this paragraph.
"""

from __future__ import annotations

import os
import sys
from time import perf_counter

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(os.path.dirname(HERE))

sys.path.insert(0, HERE)

from _ops import EXPECTED, OPS  # noqa: E402  (after the sys.path insert, by necessity)

#: Modules the package imports, directly or transitively, that the interpreter
#: has NOT already imported by the time user code runs. If any of these is in
#: ``sys.modules`` before the timed region, something in this harness imported
#: it and the import column is understating the real cost by that module's
#: weight. Measured, not assumed: ``os`` is preloaded and deliberately absent
#: from this list, every name here was verified to be absent at startup.
_FORBIDDEN_PREWARM = (
    "algeria_wilayas_communes",
    "dataclasses",
    "importlib.resources",
    "inspect",
    "json",
    "re",
    "shutil",
    "tempfile",
    "typing",
)


def _check_not_prewarmed() -> None:
    already = [name for name in _FORBIDDEN_PREWARM if name in sys.modules]
    if already:
        print(
            "This harness imported "
            + ", ".join(already)
            + " before the timed region. The package pays for those on import, so the\n"
            "import column would be understated by their cost. Keep the preamble to\n"
            "`os`, `sys` and `time` - see the module docstring.",
            file=sys.stderr,
        )
        raise SystemExit(4)


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: child_cold.py <op>", file=sys.stderr)
        return 2
    op = sys.argv[1]
    if op not in OPS:
        print('Unknown op "' + op + '". Expected one of: ' + ", ".join(OPS), file=sys.stderr)
        return 2

    # Appended, not inserted: an installed copy in site-packages must keep
    # winning, and this is only a fallback for a checkout that never ran
    # `pip install -e`. Done before timing - a sys.path mutation is not part of
    # what is being measured - and with os.path rather than pathlib, which
    # would cost 2.9 ms of prewarmed stdlib.
    sys.path.append(os.path.join(REPO_ROOT, "packages", "python", "src"))

    _check_not_prewarmed()

    t0 = perf_counter()
    module = __import__("algeria_wilayas_communes")
    t1 = perf_counter()

    t2 = perf_counter()
    result = OPS[op](module)
    t3 = perf_counter()

    if result != EXPECTED[op]:
        print(
            'Op "' + op + '" returned ' + repr(result) + ", expected " + repr(EXPECTED[op]) + ". "
            "The timing would be for the wrong question.",
            file=sys.stderr,
        )
        return 3

    # After the measurement on purpose: `json` is one of the modules the package
    # imports, and importing it up here would hide that cost.
    import json

    json.dump(
        {
            "importMs": (t1 - t0) * 1000.0,
            "firstCallMs": (t3 - t2) * 1000.0,
            "result": result,
            # Reported so results.json can say whether these numbers are the
            # steady state of an installed package or the once-per-install cost
            # of byte-compiling it. They differ by enough to matter and nothing
            # else in the output would reveal which one ran.
            "pycachePrefix": os.environ.get("PYTHONPYCACHEPREFIX"),
        },
        sys.stdout,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
