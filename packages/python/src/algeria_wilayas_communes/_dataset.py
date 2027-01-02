"""``create_dataset`` and ``format_name`` - configuration, without a second copy.

The port of ``packages/js/src/dataset.ts``; ADR-028 is the decision record for
both. Two properties are load-bearing here and are the same two as on the
JavaScript side:

1. **A view holds no data and builds no index.** It carries its resolved options
   and nothing else, and every read goes through the same lazy caches in
   :mod:`._indexes` that the module-level accessors use. Two views, or a view and
   the module, share one commune tuple rather than keeping one each - which is
   also why a view cannot be a cache: there is deliberately nothing here to cache
   *in*. ``tests/test_hard_rules.py`` gates that creating one parses no file.
2. **The accessors are the module functions themselves**, attached as
   ``staticmethod`` rather than wrapped. A wrapper would be a second code path
   free to drift from the one ``tests/test_lookups.py`` covers. Only
   :meth:`Dataset.search` and :meth:`Dataset.format_name` are real methods,
   because only those two take configuration.

The byte argument that dominates the JavaScript module has no Python
counterpart - there is no bundler and no tree-shaking here, so
``import algeria_wilayas_communes`` costs what it costs either way. What carries
across is the *behaviour*: the same options, the same defaults, the same
precedence, the same refusals.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from types import MappingProxyType
from typing import Protocol

from . import _api, _search

__all__ = ["Dataset", "create_dataset", "format_name"]


class _NameLike(Protocol):
    """The three-language name object, structurally."""

    ar: str
    fr: str
    en: str


class NamedRecord(Protocol):
    """Anything carrying the dataset's three-language ``name``.

    Structural on purpose, and the counterpart of the ``NamedRecord`` interface
    in ``packages/js/src/dataset.ts``. A union of the five record types would
    have to be widened every time a shape is added, and it would reject a row a
    caller reconstructed from their own database - which is the population
    :func:`format_name`'s fallback exists for in the first place.
    """

    @property
    def name(self) -> _NameLike: ...


def format_name(
    record: NamedRecord,
    *,
    lang: str = "fr",
    fallback: str = "fr",
) -> str:
    """The display name of a record, in the requested language.

    A two-step chain - ``lang``, then ``fallback``, then ``""`` - and nothing
    cleverer. A longer chain would print a name in a language the caller neither
    asked for nor nominated, which in a trilingual UI is worse than printing
    nothing.

    **On the shipped dataset the fallback never fires.** All 2168 records carry
    all three names, non-empty. It exists for the records that did not come from
    here: a ``Commune``-shaped row read back out of a caller's own database,
    where ``name.ar`` is whatever their column held.

    It **raises** on a record with no ``name`` at all, which is the one place
    this package prefers an error to a miss. ``format_name(commune.name)``
    instead of ``format_name(commune)`` is an easy mistake, and answering it with
    ``""`` paints an empty label that no test and no reviewer will see.

    Args:
        record: Any record carrying a ``name``: a :class:`.Wilaya`,
            :class:`.Daira`, :class:`.Commune`, :class:`.WilayaTree` or
            :class:`.DairaSubtree`.
        lang: The name to print - ``"ar"``, ``"fr"`` or ``"en"``. Default
            ``"fr"``.
        fallback: The name to print when ``lang``'s is absent or empty. Default
            ``"fr"``.

    Returns:
        The name, or ``""`` when neither the requested language nor the fallback
        has one.

    Raises:
        TypeError: When ``record`` carries no ``name`` at all.

    Example:
        >>> from algeria_wilayas_communes import get_wilaya
        >>> format_name(get_wilaya(19))
        'Setif'
        >>> format_name(get_wilaya(19), lang="ar")
        'سطيف'
        >>> format_name(get_wilaya(16), lang="en")
        'Algiers'
        >>> format_name(get_wilaya(16))
        'Alger'
    """
    name = getattr(record, "name", None)
    # `None` or a primitive, which is the Python reading of JavaScript's
    # `typeof name !== "object"`. Without the primitive half the two languages
    # disagree on `record.name == "Setif"` -- a name column read back as a plain
    # string -- where JavaScript raises and this would have returned "", which is
    # precisely the silent blank label the raise exists to prevent.
    # `callable(name)` is part of the primitive half, not an extra: JavaScript's
    # `typeof name !== "object"` is true of a function too, so `formatName`
    # raises on one. Without this arm Python returned "" for it -- the silent
    # blank label this raise exists to prevent.
    if (
        name is None
        or callable(name)
        or isinstance(name, (str, bytes, bytearray, int, float, complex))
    ):
        raise TypeError(
            "format_name: expected a record carrying a `name`: a wilaya, daira, commune "
            "or subtree. Did you pass `record.name` instead of `record`?"
        )

    primary = _layer(name, lang)
    if isinstance(primary, str) and primary != "":
        return primary
    secondary = _layer(name, fallback)
    if isinstance(secondary, str) and secondary != "":
        return secondary
    return ""


def _layer(name: object, lang: object) -> object:
    """One language layer off a name, whatever shape the name arrived in.

    Two deliberate accommodations, both there to keep this function's behaviour
    identical to the TypeScript `formatName`:

    * **A ``None`` ``lang`` resolves to French** rather than raising. Bare
      ``getattr(name, None)`` raises ``TypeError: attribute name must be
      string``, which names neither this function nor the option -- and
      ``create_dataset(lang=request.args.get("lang"))`` passes ``None`` the
      moment the query parameter is absent. The TypeScript twin of that exact
      line renders French, and an unusable option value is ignored everywhere
      else in this library; ``normalizer`` is the single exception, because
      there a silent fallback would empty every result instead.
    * **A mapping is read by key.** ``{"fr": "Setif"}`` is the natural shape for
      a row that came back out of a consumer's own database, which is precisely
      the population the two-step fallback is documented for, and JavaScript
      reads its records and its plain objects with the same ``name[lang]``.
      Without this the Python side would hand back a blank label for them.
    """
    if lang is None:
        key = "fr"
    elif isinstance(lang, str):
        key = lang
    else:
        # Not "fr". JavaScript writes `name[opts?.lang ?? "fr"]`, so it
        # substitutes French for a NULLISH lang only; a `lang` of `5` indexes
        # with 5, misses, and falls through to `fallback`. Coercing every
        # non-string to "fr" here returned the French name and so short-circuited
        # the fallback chain, which diverged the two languages the moment
        # `fallback` was not itself "fr":
        #     format_name(w, lang=5, fallback="ar")  ->  'Setif'   (was)
        #     formatName(w, { lang: 5, fallback: "ar" })  ->  'سطيف'
        # A miss is what JavaScript produces, so a miss is what this returns.
        return None
    if isinstance(name, Mapping):
        return name.get(key)
    return getattr(name, key, None)


@dataclass(frozen=True, eq=False)
class Dataset:
    """The module API with this view's defaults applied to search and formatting.

    Built by :func:`create_dataset`, never directly - the constructor takes
    already-resolved values and does no validation, which is the factory's job.

    ``eq=False`` on purpose. A frozen dataclass generates ``__hash__`` from its
    fields, and ``search_weights`` is a mapping, so ``hash(view)`` would raise
    ``TypeError`` for some views and not others. Identity semantics are also the
    honest ones here: two views configured alike are two views.

    Attributes:
        lang: The name :meth:`format_name` prints. **Display only** - it is not
            the search layer. Those are different questions: a user of an Arabic
            UI still pastes a French name out of an address, and a view whose
            ``search("setif")`` returned nothing would be a wrong answer dressed
            as a configuration. Restrict the search layer per call with ``lang=``
            or ``fields=``.
        fallback: The name to print when ``lang``'s is absent.
        normalizer: A fold applied to the query **before** the package's own, on
            every search through this view. See :func:`create_dataset`.
        search_weights: The default ``boost`` for searches through this view.
        threshold: The default ``threshold`` for searches through this view.
        include: The default ``kinds`` for searches through this view. It governs
            search and nothing else - see :func:`create_dataset`.
    """

    lang: str = "fr"
    fallback: str = "fr"
    normalizer: Callable[[str], str] | None = None
    search_weights: Mapping[str, float] | None = None
    threshold: float | None = None
    include: tuple[str, ...] | None = None

    # The accessors are the module functions themselves, by reference. Wrapping
    # them would be a second code path free to drift, and would lose the `as_of`
    # keyword that five of them carry.
    get_wilayas = staticmethod(_api.get_wilayas)
    get_wilaya = staticmethod(_api.get_wilaya)
    get_dairas = staticmethod(_api.get_dairas)
    get_daira = staticmethod(_api.get_daira)
    get_dairas_of_wilaya = staticmethod(_api.get_dairas_of_wilaya)
    get_communes = staticmethod(_api.get_communes)
    get_commune = staticmethod(_api.get_commune)
    get_communes_of_wilaya = staticmethod(_api.get_communes_of_wilaya)
    find_by_postal_code = staticmethod(_api.find_by_postal_code)
    find_communes_by_name = staticmethod(_api.find_communes_by_name)
    get_wilaya_tree = staticmethod(_api.get_wilaya_tree)

    def format_name(self, record: NamedRecord) -> str:
        """:func:`format_name` bound to this view's ``lang`` and ``fallback``.

        Example:
            >>> from algeria_wilayas_communes import get_wilaya
            >>> create_dataset(lang="ar").format_name(get_wilaya(19))
            'سطيف'
        """
        return format_name(record, lang=self.lang, fallback=self.fallback)

    def search(
        self,
        query: str,
        *,
        lang: str | None = None,
        limit: int = _search.DEFAULT_LIMIT,
        wilaya: int | str | None = None,
        fuzzy: bool = False,
        kinds: Sequence[str] | None = None,
        fields: Sequence[str] | None = None,
        boost: Mapping[str, float] | None = None,
        threshold: float | None = None,
    ) -> tuple[_search.SearchResult, ...]:
        """:func:`~algeria_wilayas_communes.search` with this view's defaults.

        **A per-call option always wins**, including a per-call ``threshold=0``,
        which turns the view's floor off rather than reading as "unset". That is
        why every *view-overridable* argument - ``kinds``, ``boost``,
        ``threshold`` - defaults to ``None`` here and not to the module default.
        ``limit`` and ``fuzzy`` are not among them: a view configures no default
        for either, so they carry the module's own defaults unchanged.

        Example:
            >>> dz = create_dataset(include=["commune"], threshold=0.7)
            >>> dz.search("setif")[0].kind
            'commune'
            >>> dz.search("setif", kinds=["wilaya"])[0].kind
            'wilaya'
            >>> all(r.score >= 0.7 for r in dz.search("ain"))
            True
        """
        query = query if self.normalizer is None else self.normalizer(query)
        return _search.search(
            query,
            lang=lang,
            limit=limit,
            wilaya=wilaya,
            fuzzy=fuzzy,
            kinds=kinds if kinds is not None else self.include,
            fields=fields,
            boost=boost if boost is not None else self.search_weights,
            threshold=threshold if threshold is not None else self.threshold,
        )


def create_dataset(
    *,
    lang: str = "fr",
    fallback: str = "fr",
    normalizer: Callable[[str], str] | None = None,
    search_weights: Mapping[str, float] | None = None,
    threshold: float | None = None,
    include: Sequence[str] | None = None,
) -> Dataset:
    """A view over the dataset carrying your application's defaults.

    The problem it solves is repetition, not capability: every option it takes
    can be passed per call, and an application that searches in three places was
    passing the same ``threshold``, ``boost`` and ``kinds`` three times and
    drifting on the fourth. A view states them once.

    It is **not** a second dataset. No data is copied, no index is rebuilt, and
    the accessors on the returned object are the module functions themselves - so
    a view and the module share one commune tuple, and building ten views
    allocates ten small frozen objects and nothing else.

    Unknown and unusable values are ignored rather than raised on, following
    ``kinds`` and ``limit``: an unrecognised ``include`` entry is skipped, a
    non-finite ``threshold`` or weight reads as "unset". ``normalizer`` is the
    one exception, because it is the one option whose failure is *silent* - a
    normalizer that cannot be called turns every query into an empty result, and
    an empty result is a legitimate answer from this package.

    Args:
        lang: The name :meth:`Dataset.format_name` prints. Display only; see
            :class:`Dataset`.
        fallback: The name to print when ``lang``'s is absent.
        normalizer: A fold applied to the query **before** the package's own. It
            composes in front of ``normalize()``; it does not replace it, and
            that is structural rather than a policy: the corpus keys are folded
            with the same ``normalize()``, so honouring a different fold would
            mean re-keying all 4336 keys per configuration - the second cache
            this design refuses. Use it for what a pre-pass can do: strip a
            prefix users type and the dataset does not carry (``"commune de "``),
            map a local spelling onto the official one, transliterate. Whatever
            it emits is folded again afterwards, so it need not lowercase or
            strip accents itself.
        search_weights: The default ``boost`` for this view's searches.
        threshold: The default ``threshold`` for this view's searches.
        include: The default ``kinds`` for this view's searches. **It governs
            search and nothing else.** It does not gate the accessors:
            ``get_communes()`` on an ``include=["wilaya"]`` view still returns all
            1541, because an accessor answering ``()`` for data that demonstrably
            exists is a wrong answer, and removing the attribute instead would
            make the view's shape depend on its options.

    Returns:
        A frozen :class:`Dataset`.

    Raises:
        TypeError: When ``normalizer`` is given and is not callable.

    Example:
        >>> dz = create_dataset(lang="ar", normalizer=lambda q: q.removeprefix("commune de "))
        >>> dz.format_name(dz.get_wilaya(19))
        'سطيف'
        >>> dz.search("commune de setif")[0].item.name.fr
        'Setif'
        >>> from algeria_wilayas_communes import get_communes
        >>> dz.get_communes() is get_communes()
        True
        >>> create_dataset(normalizer="nfkd")  # doctest: +ELLIPSIS
        Traceback (most recent call last):
        TypeError: create_dataset: `normalizer` must be callable...
    """
    if normalizer is not None and not callable(normalizer):
        raise TypeError(
            "create_dataset: `normalizer` must be callable, taking and returning a str. "
            "Checked here so the error arrives at the line that built the view, naming "
            "the option: left to the first search it surfaces as a bare `object is not "
            "callable` from inside this library, in whatever module happened to call "
            "`search` first, which may be nowhere near the mistake."
        )
    return Dataset(
        lang=lang,
        fallback=fallback,
        normalizer=normalizer,
        # Snapshotted, not aliased: `include` is copied with `tuple(...)` for the
        # same reason. A `Dataset` is frozen so that a view cannot be reconfigured
        # after the fact, and a stored reference to the caller's own mutable
        # mapping would make that promise false -- `w["wilaya"] = 1.0` after the
        # fact would silently re-rank a view that is documented as fixed.
        search_weights=(None if search_weights is None else MappingProxyType(dict(search_weights))),
        threshold=threshold,
        include=None if include is None else tuple(include),
    )
