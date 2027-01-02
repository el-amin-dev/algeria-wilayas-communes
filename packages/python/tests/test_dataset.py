"""``create_dataset``, ``format_name``, and the three new ``search`` options.

The Python half of ADR-028. It is deliberately a near-line-for-line mirror of
``tests/api.dataset.test.ts`` and ``tests/search.options.test.ts`` in the
JavaScript package: the two implementations are one product, so the cheapest way
to keep them one product is for the two suites to be diffable by eye. Where a
case exists on one side and not the other, that is a divergence someone has to
defend, and the ones this wave kept are named in ADR-028.

What the JavaScript suite additionally asserts and this one cannot: that an
unused ``create_dataset`` costs zero bytes. There is no bundler here, so the byte
half of the contract has no Python counterpart at all - which is itself worth
stating, because it is the reason the feature could be designed once and ported
rather than the other way round.
"""

from __future__ import annotations

from dataclasses import FrozenInstanceError
from typing import ClassVar

import pytest

from algeria_wilayas_communes import (
    _api,
    _indexes,
    create_dataset,
    format_name,
    get_commune,
    get_communes,
    get_daira,
    get_dairas,
    get_wilaya,
    get_wilaya_tree,
    get_wilayas,
    search,
)
from algeria_wilayas_communes._search import __reset_search__, __search_state__

#: ADR-006's canonical row.
SETIF = 19
COMMUNE = "19-ain-azel-ain-lahdjar"


class _Row:
    """A record-shaped object that did not come from this package.

    The population ``format_name``'s fallback exists for: a row reconstructed
    from a caller's own database, where a name column can be empty.
    """

    def __init__(self, ar: str, fr: str, en: str) -> None:
        self.name = _Name(ar, fr, en)


class _Name:
    def __init__(self, ar: str, fr: str, en: str) -> None:
        self.ar = ar
        self.fr = fr
        self.en = en


class TestFormatName:
    """The display name, and the one place this package prefers an error."""

    def test_prints_the_requested_language(self) -> None:
        setif = get_wilaya(SETIF)
        assert format_name(setif) == "Setif"
        assert format_name(setif, lang="fr") == "Setif"
        assert format_name(setif, lang="ar") == "سطيف"
        assert format_name(setif, lang="en") == "Setif"

    def test_reaches_the_one_exonym(self) -> None:
        # Wilaya 16 is the only record in 2168 whose `en` differs from its `fr`.
        assert format_name(get_wilaya(16), lang="en") == "Algiers"
        assert format_name(get_wilaya(16)) == "Alger"

    def test_works_on_every_shape_that_carries_a_name(self) -> None:
        assert format_name(get_commune(COMMUNE)) == "Ain Lahdjar"
        assert format_name(get_daira("19-ain-azel")) == "Ain Azel"
        tree = get_wilaya_tree(SETIF)
        assert tree is not None
        assert format_name(tree) == "Setif"
        # The literal, not `dairas[0].name.fr`: asserting the subject against
        # itself would pass for any `format_name` returning `record.name.fr`.
        assert format_name(tree.dairas[0]) == "Salah Bey"

    def test_an_unusable_lang_is_ignored_in_both_languages(self) -> None:
        # `create_dataset(lang=request.args.get("lang"))` passes None the moment
        # the query parameter is absent, and the rule everywhere in this library
        # is that an unusable option value is ignored. Bare `getattr(name, None)`
        # raises `TypeError: attribute name must be string`, which names neither
        # this function nor the option -- so the JavaScript twin of that exact
        # line rendered French while this one threw. Pinned on both sides now.
        w = get_wilaya(SETIF)
        assert format_name(w, lang=None) == "Setif"  # type: ignore[arg-type]
        assert format_name(w, lang="zz") == "Setif"
        assert format_name(w, lang=5) == "Setif"  # type: ignore[arg-type]
        assert create_dataset(lang=None).format_name(w) == "Setif"  # type: ignore[arg-type]
        assert create_dataset(lang="ar", fallback=None).format_name(w) == "سطيف"  # type: ignore[arg-type]

    def test_an_unusable_lang_misses_rather_than_resolving_to_french(self) -> None:
        # The assertion above -- `format_name(w, lang=5) == "Setif"` -- passes
        # for two different reasons, and only one of them matches JavaScript:
        # a miss that the default `fallback="fr"` then catches, or a `lang`
        # coerced straight to "fr". This side did the second, so the divergence
        # was invisible until `fallback` was something other than French.
        #
        # JavaScript writes `name[opts?.lang ?? "fr"]`: nullish becomes French,
        # `5` indexes with 5 and misses. Pin the distinguishing case.
        w = get_wilaya(SETIF)
        assert format_name(w, lang=5, fallback="ar") == "سطيف"  # type: ignore[arg-type]
        assert format_name(w, lang=None, fallback="ar") == "Setif"  # type: ignore[arg-type]
        # And the control, so this cannot pass by `fallback` being ignored too.
        assert format_name(w, lang="en", fallback="ar") == "Setif"

    def test_a_callable_name_raises_as_it_does_in_javascript(self) -> None:
        # `typeof name !== "object"` is true of a function, so `formatName`
        # raises on one. Returning "" here was the silent blank label the raise
        # exists to prevent, reached by the one shape the guard did not name.
        class HasCallableName:
            name = staticmethod(lambda: 1)

        with pytest.raises(TypeError, match="expected a record carrying a `name`"):
            format_name(HasCallableName())

    def test_a_mapping_name_is_read_by_key(self) -> None:
        # The shape a row out of a consumer's own database arrives in, and the
        # population the two-step fallback is documented for. JavaScript reads
        # its records and plain objects alike with `name[lang]`; without the
        # Mapping arm Python handed back a blank label for them.
        class _Row:
            name: ClassVar[dict[str, str]] = {"fr": "Setif", "ar": "سطيف"}

        assert format_name(_Row()) == "Setif"  # type: ignore[arg-type]
        assert format_name(_Row(), lang="ar") == "سطيف"  # type: ignore[arg-type]
        # No `en` key, so the fallback carries it -- the two-step path this
        # shape exists to exercise.
        assert format_name(_Row(), lang="en") == "Setif"  # type: ignore[arg-type]
        assert format_name(_Row(), lang="en", fallback="ar") == "سطيف"  # type: ignore[arg-type]

    def test_the_fallback_never_fires_on_the_shipped_data(self) -> None:
        # 2168 records x 3 names, all non-empty, so the primary always wins.
        blank = []
        for lang in ("ar", "fr", "en"):
            for wilaya in get_wilayas():
                if format_name(wilaya, lang=lang) == "":
                    blank.append(wilaya.code_text)
            for daira in get_dairas():
                if format_name(daira, lang=lang) == "":
                    blank.append(daira.id)
            for commune in get_communes():
                if format_name(commune, lang=lang) == "":
                    blank.append(commune.id)
        assert blank == []

    def test_falls_back_once_then_returns_the_empty_string(self) -> None:
        # Two steps and no further: printing a third language nobody asked for
        # and nobody nominated is worse, in a trilingual UI, than printing
        # nothing.
        partial = _Row(ar="", fr="Setif", en="")
        assert format_name(partial, lang="ar") == "Setif"
        assert format_name(partial, lang="ar", fallback="fr") == "Setif"
        assert format_name(partial, lang="ar", fallback="en") == ""
        assert format_name(_Row(ar="", fr="", en="")) == ""

    def test_a_non_string_name_field_is_treated_as_absent(self) -> None:
        # `None` out of a JSON column must not be rendered as "None".
        from_json = _Row(ar="", fr="Setif", en="")
        from_json.name.ar = None  # type: ignore[assignment]
        assert format_name(from_json, lang="ar") == "Setif"

    def test_raises_on_a_record_with_no_name(self) -> None:
        # `format_name(commune.name)` instead of `format_name(commune)` is an
        # easy mistake, and answering it with "" paints an empty label that no
        # test and no reviewer sees.
        with pytest.raises(TypeError, match=r"Did you pass `record\.name` instead of `record`\?"):
            format_name(get_commune(COMMUNE).name)
        with pytest.raises(TypeError):
            format_name(None)
        with pytest.raises(TypeError):
            format_name("Setif")
        # A `name` that is a bare string rather than a name object. The check
        # that catches this is the Python reading of JavaScript's
        # `typeof name !== "object"`, and without it the two languages disagree:
        # JavaScript raises and Python would have returned "".

        class _StringName:
            name = "Setif"

        with pytest.raises(TypeError):
            format_name(_StringName())


class TestTheViewIsTheModuleApi:
    """A view is not a second dataset, and the accessors prove it."""

    def test_hands_back_the_module_accessors_themselves(self) -> None:
        # `is`, not `==`: a wrapper would be a second code path free to drift
        # from the one tests/test_lookups.py covers, and would lose the `as_of`
        # keyword five of them carry.
        dz = create_dataset()
        assert dz.get_wilayas is _api.get_wilayas
        assert dz.get_wilaya is _api.get_wilaya
        assert dz.get_dairas is _api.get_dairas
        assert dz.get_daira is _api.get_daira
        assert dz.get_dairas_of_wilaya is _api.get_dairas_of_wilaya
        assert dz.get_communes is _api.get_communes
        assert dz.get_commune is _api.get_commune
        assert dz.get_communes_of_wilaya is _api.get_communes_of_wilaya
        assert dz.find_by_postal_code is _api.find_by_postal_code
        assert dz.find_communes_by_name is _api.find_communes_by_name
        assert dz.get_wilaya_tree is _api.get_wilaya_tree

    def test_as_of_survives_the_handover(self) -> None:
        # The reason the accessors are handed over rather than wrapped: a
        # wrapper would have had to re-declare `as_of` on five of them, and a
        # re-declaration is where a keyword goes missing.
        dz = create_dataset()
        assert dz.get_wilayas(as_of="69") is get_wilayas()

    def test_an_unconfigured_view_answers_like_the_module(self) -> None:
        dz = create_dataset()
        assert dz.search("setif") == search("setif")
        assert dz.get_communes() is get_communes()
        assert dz.format_name(get_wilaya(SETIF)) == "Setif"

    def test_two_views_and_the_module_share_one_set_of_caches(self) -> None:
        # The cheapest possible evidence that a view is not a cache -- if it
        # were, these would be different tuples.
        first = create_dataset(lang="ar")
        second = create_dataset(lang="fr", threshold=0.9)
        assert first.get_communes() is second.get_communes()
        assert first.get_communes() is get_communes()

    def test_it_snapshots_the_mapping_it_was_handed(self) -> None:
        # The half this test used to be missing. Its JS twin mutates BOTH
        # `include` and `searchWeights`; this side mutated only `include`, and
        # the old name -- "sequences" -- was exactly the blind spot, because a
        # mapping is not a sequence. `search_weights` was stored by reference
        # while `include` was copied, so a frozen view could be re-ranked after
        # the fact by writing to the caller's own dict.
        weights = {"wilaya": 0.5}
        dz = create_dataset(search_weights=weights)
        before = dz.search("setif")[0].kind

        weights["wilaya"] = 1.0

        assert dz.search("setif")[0].kind == before
        assert before == "daira"
        # The control: a view built from the mutated mapping does see the change.
        assert create_dataset(search_weights=weights).search("setif")[0].kind == "wilaya"

    def test_it_snapshots_the_sequences_it_was_handed(self) -> None:
        # The twin of `copies the option objects it was handed` in
        # tests/api.dataset.test.ts. A frozen view whose behaviour a later
        # `append` can change is not frozen in any sense a caller cares about.
        include = ["commune"]
        dz = create_dataset(include=include, threshold=0.7)
        before = [r.kind for r in dz.search("setif")]

        include.append("wilaya")

        assert [r.kind for r in dz.search("setif")] == before
        assert before == ["commune"]
        # The control: a view built from the mutated list does see the change.
        assert len(create_dataset(include=include, threshold=0.7).search("setif")) > len(before)

    def test_the_view_is_frozen(self) -> None:
        # The specific exception, not `Exception`: a bare `raises(Exception)`
        # passes on an `AttributeError` from `__slots__` or a typo in the
        # attribute name, neither of which is the claim.
        dz = create_dataset(lang="ar")
        with pytest.raises(FrozenInstanceError):
            dz.lang = "fr"  # type: ignore[misc]


class TestWhatTheViewConfigures:
    """Display defaults, search defaults, and nothing else."""

    def test_lang_and_fallback_reach_format_name_only(self) -> None:
        arabic = create_dataset(lang="ar")
        assert arabic.format_name(get_wilaya(SETIF)) == "سطيف"
        # Display language is NOT the search layer: an Arabic UI still has users
        # who paste a French name out of an address.
        assert arabic.search("setif") == search("setif")
        chained = create_dataset(lang="en", fallback="ar")
        assert chained.format_name(_Row(ar="سطيف", fr="Setif", en="")) == "سطيف"

    def test_normalizer_folds_the_query_before_the_packages_own(self) -> None:
        dz = create_dataset(normalizer=lambda q: q.removeprefix("commune de "))
        assert dz.search("commune de setif")[0].item.name.fr == "Setif"
        # It composes IN FRONT of normalize(), which still runs afterwards: this
        # normalizer does not lowercase or strip accents and does not have to.
        assert dz.search("commune de Béjaïa")[0].item.name.fr == "Bejaia"
        # And the module-level search is untouched by it.
        assert search("commune de setif") == ()

    def test_search_weights_and_threshold_are_defaults(self) -> None:
        dz = create_dataset(search_weights={"wilaya": 0.5}, threshold=0.6)
        assert [r.kind for r in dz.search("setif")] == ["daira", "commune"]
        assert dz.search("setif") == search("setif", boost={"wilaya": 0.5}, threshold=0.6)

    def test_include_is_the_default_kinds_and_governs_search_only(self) -> None:
        dz = create_dataset(include=["commune"])
        assert [r.kind for r in dz.search("setif")] == ["commune"]
        # It is not an accessor gate: answering () for 1541 records that exist
        # would be a wrong answer, and removing the attribute would make the
        # view's shape depend on its options.
        assert len(dz.get_communes()) == 1541
        assert len(dz.get_dairas()) == 558
        assert len(dz.get_wilayas()) == 69

    def test_a_per_call_option_always_wins_including_an_inert_one(self) -> None:
        dz = create_dataset(include=["commune"], threshold=0.9, search_weights={"daira": 0})
        assert [r.kind for r in dz.search("setif", kinds=["wilaya"])] == ["wilaya"]
        # `threshold=0` per call must mean "no floor", not "unset" -- otherwise a
        # view's floor can never be turned off.
        assert len(dz.search("ain", threshold=0)) > len(dz.search("ain"))
        assert [r.kind for r in dz.search("setif", boost={})] == ["commune"]

    def test_rejects_a_normalizer_that_cannot_be_called(self) -> None:
        # The one option whose failure is SILENT: a non-callable normalizer
        # turns every query into an empty result, and an empty result is a
        # legitimate answer from this package.
        with pytest.raises(TypeError, match=r"`normalizer` must be callable"):
            create_dataset(normalizer="nfkd")  # type: ignore[arg-type]
        create_dataset()  # absent is fine; that is the default

    def test_ignores_an_unusable_weight_or_floor(self) -> None:
        dz = create_dataset(threshold=float("nan"), search_weights={"wilaya": float("nan")})
        assert dz.search("setif") == search("setif")


class TestTheViewBuildsNothing:
    """Configuring must cost as little as importing."""

    def test_creating_a_view_parses_no_file(self) -> None:
        # The same discipline as test_hard_rules.py, one level up: not only must
        # importing read no data, CONFIGURING must read none either. A view that
        # warmed a cache on construction would make "pay for what you use" false
        # for every caller who builds one at module scope.
        _indexes.__reset_indexes__()
        __reset_search__()

        create_dataset(
            lang="ar",
            include=["commune"],
            threshold=0.7,
            normalizer=lambda q: q,
        )

        assert [key for key, built in _indexes.__index_state__().items() if built] == []
        assert [key for key, built in __search_state__().items() if built] == []
