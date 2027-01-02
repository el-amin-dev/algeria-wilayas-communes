"""The executable shim: ``python -m algeria_wilayas_communes``.

All the logic is in :mod:`._cli`. This file binds ``run`` to ``sys``, and it is
kept this small for the same reason ``packages/js/src/cli.ts`` is: everything
it does needs a real process to observe, and everything it does NOT do is
testable in-process against a captured :class:`._cli.Io`.

**The guard is not boilerplate.** ``pytest`` runs with ``--doctest-modules``
over ``src``, so every module in the package is imported by the test session -
this one included. Without ``if __name__ == "__main__"`` that import would
execute the CLI with pytest's own ``sys.argv``, print a usage error into the
test output and set an exit code. Run as ``python -m algeria_wilayas_communes``
the module's ``__name__`` IS ``"__main__"``; imported as
``algeria_wilayas_communes.__main__`` it is not, so one line separates the two.

``SystemExit`` carries the code rather than ``sys.exit`` being called at module
scope, so ``python -c "import algeria_wilayas_communes.__main__"`` stays inert.
"""

from __future__ import annotations

import io as _io
import sys

from ._cli import INVOCATION, Io, UsageError, run


def _force_utf8() -> None:
    """Make the output streams UTF-8 whatever the locale says.

    Not defensive boilerplate: this dataset is more than half Arabic, and
    Python picks its stdout encoding from the environment while Node always
    writes UTF-8. Under a legacy locale - ``cp1252`` on a Windows console, any
    8-bit locale that PEP 538's C coercion does not cover - ``print`` raises
    ``UnicodeEncodeError`` on ``wilayas``, and setting ``errors="replace"``
    instead would silently emit question marks that still parse as JSON. The
    contract is that the bytes do not depend on who is running the command, so
    the encoding is not left to the environment.

    ``isinstance`` rather than ``hasattr``: ``reconfigure`` lives on
    ``TextIOWrapper``, not on the ``TextIO`` protocol, and the check also makes
    this a no-op when the streams have been replaced - by ``pytest``'s capture,
    or by a caller importing :func:`main` - which must not be reconfigured out
    from under their owner.
    """
    for stream in (sys.stdout, sys.stderr):
        if isinstance(stream, _io.TextIOWrapper):
            stream.reconfigure(encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    """Run the CLI over ``argv`` (default ``sys.argv[1:]``) and return the code.

    Returns rather than exits, so a caller embedding the CLI - a test, or a
    ``[project.scripts]`` console entry point - decides what to do with the
    code. Writes with ``print(..., file=...)``: one trailing newline per line,
    which is what makes the byte stream match ``console.log``'s.
    """
    _force_utf8()
    io = Io(
        out=lambda line: print(line),
        err=lambda line: print(line, file=sys.stderr),
    )
    try:
        return run(sys.argv[1:] if argv is None else argv, io)
    except UsageError as error:
        # Mirrors cli.ts: the message, a blank line, then where to get help.
        # `print` already adds one newline, so the trailing "\n" in the message
        # is the blank line, exactly as `console.error(`error: ...\n`)` does.
        io.err(f"error: {error}\n")
        io.err(f"Run `{INVOCATION} --help` for usage.")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
