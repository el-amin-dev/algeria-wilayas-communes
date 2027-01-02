"""Steady-state per-call timings, all ops in one interpreter.

Usage: ``python child_warm.py`` -> ``{"<op>": {"us", "minUs", "p90Us", …}, …}``
on stdout.

One process for every op, unlike the cold child: once the caches are filled
there is nothing left that a shared heap could leak between ops, and the cold
column already owns the cost of filling them.

Every op is called once before measuring. The lazy ``_indexes`` builders and
``_loader``'s ``functools.cache`` are one-off costs that belong to the cold
column, and letting either land in the first timed iteration would report a
once-per-process cost as a per-call one - the exact mistake ``child-warm.mjs``
documents on the JavaScript side.

── Why batches, and why the median ──────────────────────────────────────────

``get_wilayas()`` returns a cached tuple without copying it (ADR: bulk
accessors do not defend by copying), so it costs tens of nanoseconds.
``perf_counter_ns`` itself costs a comparable amount, which means timing one
call measures mostly the clock. So each sample times a *batch* sized by
calibration to run for at least ``MIN_BATCH_NS``, and the per-call figure is
the batch divided by its size. ``tinybench`` does the same thing for the same
reason.

The median over batches, not the mean: one GC pause during a run moves a mean
on a sub-microsecond operation by more than the signal. The output carries
min / p50 / p90 so a reader can see the spread rather than trust a single
number - and ``none``, the control, shows what share of the cheapest rows is
loop overhead rather than work.
"""

from __future__ import annotations

import importlib
import importlib.util
import json
import sys
from pathlib import Path
from time import perf_counter_ns
from typing import Any, Callable

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent

sys.path.insert(0, str(HERE))

from _ops import EXPECTED, OPS, ORDER  # noqa: E402  (after the sys.path insert)

#: A batch must run long enough that clock resolution and call overhead are
#: noise rather than signal. 200 us against a ~20 ns clock is a 10000:1 margin.
MIN_BATCH_NS = 200_000
#: Never let calibration run away on a genuinely expensive op.
MAX_BATCH = 1 << 20
#: Batches per op. 25 medians cleanly (odd count) and keeps the whole suite
#: under a few seconds even for `search`.
SAMPLES = 25


def _percentile(sorted_values: list[float], fraction: float) -> float:
    """Nearest-rank percentile of an already-sorted list."""
    if not sorted_values:
        raise ValueError("no samples")
    rank = max(1, min(len(sorted_values), round(fraction * len(sorted_values))))
    return sorted_values[rank - 1]


def _calibrate(call: Callable[[], int | None]) -> int:
    """Smallest power-of-two batch whose run time clears ``MIN_BATCH_NS``."""
    batch = 1
    while batch < MAX_BATCH:
        start = perf_counter_ns()
        for _ in range(batch):
            call()
        if perf_counter_ns() - start >= MIN_BATCH_NS:
            return batch
        batch *= 2
    return MAX_BATCH


def _measure(call: Callable[[], int | None]) -> dict[str, Any]:
    batch = _calibrate(call)
    per_call_us: list[float] = []
    for _ in range(SAMPLES):
        start = perf_counter_ns()
        for _ in range(batch):
            call()
        per_call_us.append((perf_counter_ns() - start) / batch / 1000.0)
    per_call_us.sort()
    return {
        "us": _percentile(per_call_us, 0.50),
        "minUs": per_call_us[0],
        "p90Us": _percentile(per_call_us, 0.90),
        "maxUs": per_call_us[-1],
        "batch": batch,
        "samples": SAMPLES,
    }


def main() -> int:
    src = REPO_ROOT / "packages" / "python" / "src"
    if importlib.util.find_spec("algeria_wilayas_communes") is None:
        sys.path.insert(0, str(src))
    module = importlib.import_module("algeria_wilayas_communes")

    calls = {op: (lambda fn=OPS[op]: fn(module)) for op in ORDER}

    # Warm every path before measuring anything, not just before measuring its
    # own op: `search` builds an index over all three record types, so timing it
    # first would charge `get_communes` for work `search` had already done.
    for op, call in calls.items():
        if call() != EXPECTED[op]:
            print(f'Op "{op}" returned the wrong answer; not timing it.', file=sys.stderr)
            return 3

    out = {op: _measure(call) for op, call in calls.items()}
    json.dump(out, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
