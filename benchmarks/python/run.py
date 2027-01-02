"""The Python benchmark orchestrator. Writes ``benchmarks/python/results.json``.

Run it with ``make bench-python`` (or ``python benchmarks/python/run.py``).

**Reporting only - never a CI gate**, for the same reason as ``run.mjs``:
timings on a shared runner are too noisy to fail a build on. What this harness
*does* fail on is a wrong answer or a failed control, because those make every
number beside them meaningless.

── What this measures, and the three controls that keep it honest ───────────

Columns, per operation:

* ``import`` - importing the package's 13 modules, interpreter already up.
* ``first call`` - the cold path: read JSON, project records, build indexes.
* ``total`` - what a one-shot script actually waits for, minus Python's own
  startup, which is reported separately below the table.

Three things stop a vacuous pass:

1. **The ``none`` control row.** It imports and calls nothing. Its first-call
   cell is pure clock overhead, so it is the floor every real row must clear;
   ``CONTROL_CEILING_MS`` enforces that the control itself stays near zero. If
   a future refactor moved the data load into import, ``none``'s import cell
   would jump and its first-call cell would stay flat - which is precisely the
   regression ``tests/test_hard_rules.py`` gates and this table would show.
2. **Result checking on every sample.** Each child asserts its op's answer
   against ``_ops.EXPECTED`` before printing a timing, and three of those
   expectations are the package's own published constants. A benchmark of a
   call that returned ``()`` exits non-zero instead of printing a fast row.
3. **The interpreter-startup baseline.** ``python -c pass`` is measured and
   printed. Without it a reader attributes Python's ~20 ms boot to this
   package, and an "optimization" that shaved 1 ms off import could be sold as
   meaningful. Against the baseline it visibly is not.

── Bytecode cache ───────────────────────────────────────────────────────────

Import cost is reported twice: with the ``__pycache__`` that any installed
package has after its first run, and with ``PYTHONPYCACHEPREFIX`` pointed at a
fresh empty directory, which forces the interpreter to compile all 13 modules
from source. The second is what the very first import after ``pip install``
costs if the installer skipped byte-compilation. Only the ``import`` column can
move; the data path does not care. Reporting only the warm-bytecode figure
would understate a real first-run cost, and reporting only the cold one would
overstate every run after it.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from statistics import median
from time import perf_counter
from typing import Any

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent

sys.path.insert(0, str(HERE))

from _ops import ORDER  # noqa: E402  (after the sys.path insert, by necessity)

#: Fresh processes per cell. Matches ``run.mjs``'s COLD_SAMPLES so the two
#: languages' cold columns carry the same statistical weight.
COLD_SAMPLES = 15
#: Samples for the interpreter-startup baseline and the whole-process figures.
#: These include process spawn, which is far noisier than anything in-process,
#: so they get more samples.
PROCESS_SAMPLES = 25

#: The control's first-call cell is two ``perf_counter`` reads and a lambda that
#: returns ``None``. If it ever exceeds this, the clock on this machine is too
#: coarse for the cheap rows to mean anything and the table should not print.
CONTROL_CEILING_MS = 0.05

#: The warm control is one lambda returning ``None``, called in a tight loop.
#: On an idle machine it lands near 0.06 us and barely moves. It is the canary
#: for the whole warm column: a busy machine pushes it to 0.2 us, and when it
#: has tripled, so has everything measured through it - no code change can do
#: that to a `return None`. Earned the hard way: a run that overlapped a
#: concurrent test suite printed a warm column that looked like a 50% regression.
WARM_CONTROL_CEILING_US = 0.12


def _fail(message: str) -> None:
    print(message, file=sys.stderr)
    raise SystemExit(1)


def _check_dataset() -> None:
    """Name the one failure every fresh checkout hits, instead of timing it."""
    data = REPO_ROOT / "packages" / "python" / "src" / "algeria_wilayas_communes" / "data"
    if not (data / "algeria.json").exists():
        _fail(
            "The dataset is not linked into the Python package, so every first\n"
            "call would be a FileNotFoundError rather than a measurement.\n"
            "Run:  make dev"
        )


def _child(script: str, args: list[str], env_extra: dict[str, str] | None = None) -> Any:
    env = dict(os.environ)
    if env_extra:
        env.update(env_extra)
    proc = subprocess.run(
        [sys.executable, str(HERE / script), *args],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    if proc.returncode != 0:
        _fail(
            f"{script} {' '.join(args)} exited {proc.returncode}.\n"
            f"{proc.stderr.strip()}\n"
            "Refusing to report timings around a failed sample."
        )
    return json.loads(proc.stdout)


def _process_wall_ms(code: str) -> list[float]:
    """Wall time of a whole ``python -c <code>`` run, spawn included."""
    out: list[float] = []
    for _ in range(PROCESS_SAMPLES):
        start = perf_counter()
        proc = subprocess.run(
            [sys.executable, "-c", code], capture_output=True, text=True, check=False
        )
        elapsed = (perf_counter() - start) * 1000.0
        if proc.returncode != 0:
            _fail(f"`python -c {code!r}` exited {proc.returncode}: {proc.stderr.strip()}")
        out.append(elapsed)
    return out


def _spread(values: list[float]) -> dict[str, float]:
    ordered = sorted(values)
    return {
        "min": ordered[0],
        "p50": median(ordered),
        "max": ordered[-1],
    }


def main() -> int:
    _check_dataset()

    # --- Cold: one fresh process per sample ----------------------------------

    print(f"Cold path - {COLD_SAMPLES} fresh interpreters per cell\n")

    cold: dict[str, dict[str, Any]] = {}
    for op in ORDER:
        imports: list[float] = []
        firsts: list[float] = []
        result = None
        for _ in range(COLD_SAMPLES):
            sample = _child("child_cold.py", [op])
            imports.append(sample["importMs"])
            firsts.append(sample["firstCallMs"])
            result = sample["result"]
        cold[op] = {
            "import": _spread(imports),
            "first": _spread(firsts),
            "result": result,
        }

    print("  op                      import    first    total |  first min    first max")
    for op in ORDER:
        row = cold[op]
        total = row["import"]["p50"] + row["first"]["p50"]
        print(
            f"  {op:<20}"
            f"{row['import']['p50']:>10.3f}"
            f"{row['first']['p50']:>9.3f}"
            f"{total:>9.3f} |"
            f"{row['first']['min']:>11.3f}"
            f"{row['first']['max']:>13.3f}"
        )
    print("  (milliseconds, median of the samples; interpreter startup excluded)")

    # --- Control 1: the control row must be a floor, not a row ---------------

    control_first = cold["none"]["first"]["p50"]
    if control_first > CONTROL_CEILING_MS:
        _fail(
            f"\n! The `none` control's first-call cell is {control_first:.4f} ms, over the "
            f"{CONTROL_CEILING_MS} ms ceiling.\n"
            "  It calls nothing, so this is clock overhead or machine noise, and the "
            "cheap rows\n  below it cannot be distinguished from it. The table is not "
            "trustworthy; rerun on\n  an idle machine."
        )
    too_cheap = [
        op
        for op in ORDER
        if op != "none" and cold[op]["first"]["p50"] <= cold["none"]["first"]["p50"]
    ]
    if too_cheap:
        _fail(
            f"\n! These ops are no slower than the do-nothing control: {', '.join(too_cheap)}.\n"
            "  Either they are not being called or the measurement is not measuring them."
        )

    # --- Bytecode cache: the same import, compiled from source ----------------

    print("\nImport with no bytecode cache - a fresh __pycache__ per sample\n")
    cold_bytecode: list[float] = []
    for _ in range(COLD_SAMPLES):
        with tempfile.TemporaryDirectory(prefix="awc-pycache-") as prefix:
            sample = _child("child_cold.py", ["none"], {"PYTHONPYCACHEPREFIX": prefix})
            cold_bytecode.append(sample["importMs"])
    bc = _spread(cold_bytecode)
    warm_bc = cold["none"]["import"]
    print(f"  with __pycache__      {warm_bc['p50']:>10.3f} ms   (min {warm_bc['min']:.3f})")
    print(f"  compiled from source  {bc['p50']:>10.3f} ms   (min {bc['min']:.3f})")
    print(f"  once-per-install cost {bc['p50'] - warm_bc['p50']:>10.3f} ms")

    # --- Control 2: Python's own startup, so import is read in proportion -----

    print("\nWhole-process wall time - spawn included, 25 samples\n")
    baseline = _spread(_process_wall_ms("pass"))
    imported = _spread(_process_wall_ms("import algeria_wilayas_communes"))
    first_call = _spread(
        _process_wall_ms("import algeria_wilayas_communes as m; m.find_by_postal_code('19018')")
    )
    print(f"  python -c pass                      {baseline['p50']:>9.2f} ms")
    print(f"  + import the package                {imported['p50']:>9.2f} ms")
    print(f"  + one find_by_postal_code           {first_call['p50']:>9.2f} ms")
    print(
        f"  -> the package's share of a one-shot script: "
        f"{first_call['p50'] - baseline['p50']:.2f} ms of {first_call['p50']:.2f} ms "
        f"({100.0 * (first_call['p50'] - baseline['p50']) / first_call['p50']:.0f}%)"
    )

    # --- Warm: one process, every op ------------------------------------------

    print("\nWarm path - calibrated batches, median of 25, one interpreter\n")
    warm = _child("child_warm.py", [])
    print("  op                        p50 us     min us     p90 us    batch")
    for op in ORDER:
        row = warm[op]
        print(
            f"  {op:<20}"
            f"{row['us']:>12.4f}"
            f"{row['minUs']:>11.4f}"
            f"{row['p90Us']:>11.4f}"
            f"{row['batch']:>9}"
        )
    print("  (`none` is the loop overhead these are measured through, not a result)")

    warm_control = warm["none"]["us"]
    contended = warm_control > WARM_CONTROL_CEILING_US
    if contended:
        print(
            f"\n! The warm control is {warm_control:.4f} us, over the "
            f"{WARM_CONTROL_CEILING_US} us ceiling.\n"
            "  It returns None. Nothing in this package can make that slower, so this "
            "machine was\n  busy and EVERY warm figure above is inflated by an unknown "
            "factor. Treat the run as\n  void and repeat it idle. results.json records "
            "this as contended: true.",
            file=sys.stderr,
        )

    # --- Emit ------------------------------------------------------------------

    out = {
        "measuredAt": datetime.now(timezone.utc).isoformat(),
        "python": sys.version.split()[0],
        "implementation": sys.implementation.name,
        "platform": sys.platform,
        "coldSamples": COLD_SAMPLES,
        "processSamples": PROCESS_SAMPLES,
        # Recorded rather than inferred, so a committed table can never cite a
        # run whose own control said it was unreadable.
        "contended": contended,
        "warmControlUs": warm_control,
        "note": (
            "Cold is import + first call, reported separately because only the first-call "
            "column may ever contain data: importing this package must read zero bytes "
            "(tests/test_hard_rules.py). `none` is a do-nothing control, and the rows are "
            "checked against the published counts before any timing is printed. Python's "
            "own startup is reported separately and is larger than everything this package "
            "does. Rows that are flat are published flat."
        ),
        "interpreterStartupMs": baseline,
        "wholeProcessMs": {
            "bare": baseline,
            "import": imported,
            "importAndFirstCall": first_call,
        },
        "importBytecodeMs": {"cached": warm_bc, "compiledFromSource": bc},
        "rows": [
            {
                "op": op,
                "import_ms": cold[op]["import"],
                "first_call_ms": cold[op]["first"],
                "cold_total_ms": cold[op]["import"]["p50"] + cold[op]["first"]["p50"],
                "warm_us": warm[op]["us"],
                "warm_min_us": warm[op]["minUs"],
                "warm_p90_us": warm[op]["p90Us"],
                "warm_batch": warm[op]["batch"],
                "result": cold[op]["result"],
            }
            for op in ORDER
        ],
    }

    dest = HERE / "results.json"
    dest.write_text(f"{json.dumps(out, indent=2)}\n", encoding="utf-8")
    print(f"\nwrote {dest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
