"""``fields``, ``boost`` and ``threshold`` (ADR-028).

The mirror of ``tests/search.options.test.ts`` in the JavaScript package, case
for case. Two of those cases are the reason the file exists separately from
``test_search.py``:

1. **``threshold`` is a candidate reduction, not a filter.** A tier the floor
   proves cannot produce a qualifying result must not be *scanned and
   discarded*, it must not be entered at all. Python has no key-comparison
   counter to assert that with -- its ``__search_state__`` hook reports which
   caches exist, not how many keys were looked at -- so the claim is made in
   :class:`TestThresholdSkipsTiersStructurally` against the structure a skipped
   tier would otherwise build, and the finer counter-based proof lives on the
   JavaScript side. That asymmetry is recorded in ADR-028 rather than papered
   over. A structural assertion is coarser but not weaker where it applies: a
   tier that was entered and filtered would have built its index.
2. **``boost`` suspends the cross-tier guarantee and nothing else.** The tuple it
   returns is still correctly ordered; what it gives up is the promise that the
   scan saw everything that could have ranked.

The defaults are pinned first: every assertion in ``test_search.py`` and every
row of ``shared/fixtures/search.json`` is a statement about a call that passes
none of these three.
"""

from __future__ import annotations

from algeria_wilayas_communes import search
from algeria_wilayas_communes._search import __reset_search__, __search_state__


class TestTheDefaultsAreUnchanged:
    """The precondition for every other search assertion in the suite."""

    def test_an_unoptioned_call_equals_one_passing_the_inert_values(self) -> None:
        # `boost={}` and `threshold=0` must be exactly "unset", because the view
        # in create_dataset fills them in from its own defaults and an inert
        # value that is not inert would change every search made through a view.
        assert search("setif", boost={}, threshold=0) == search("setif")
        assert search("ain", threshold=0) == search("ain")

    def test_scores_still_land_in_the_published_bands(self) -> None:
        assert search("setif")[0].score == 1.0
        assert round(search("ain")[0].score, 5) == 0.775


class TestFields:
    """The set-valued ``lang``."""

    def test_asks_for_one_layer_exactly_like_lang(self) -> None:
        assert search("سطيف", fields=["ar"])[0].matched == "ar"
        assert search("سطيف", fields=["ar"]) == search("سطيف", lang="ar")
        assert search("setif", fields=["fr"]) == search("setif", lang="fr")

    def test_asks_for_a_pair_which_lang_cannot_express(self) -> None:
        # The capability gap that justifies the option: "French and English but
        # not Arabic" is not a value `lang` has.
        assert search("سطيف", fields=["fr", "en"]) == ()
        assert len(search("setif", fields=["fr", "en"])) > 0
        assert search("سطيف", fields=["ar", "fr"])[0].matched == "ar"

    def test_en_carries_the_override_table_and_the_french_keys_with_it(self) -> None:
        # There is no English-only key set to ask for: `en` IS the French keys
        # plus a one-entry exonym table.
        assert search("algiers", fields=["en"])[0].matched == "en"
        assert search("alger", fields=["en"])[0].matched == "fr"
        assert search("algiers", fields=["ar", "en"])[0].matched == "en"

    def test_wins_over_lang_when_both_are_given(self) -> None:
        # Intersecting them would turn a typo in one into an empty dataset.
        assert search("سطيف", lang="fr", fields=["ar"])[0].matched == "ar"
        assert search("setif", lang="ar", fields=["fr"])[0].item.name.fr == "Setif"

    def test_an_empty_or_unrecognised_set_returns_nothing(self) -> None:
        # Same convention as `kinds=[]`, and deliberately not "fall back to all
        # layers" -- that would make an empty list mean its opposite.
        assert search("setif", fields=[]) == ()
        assert search("setif", fields=["de"]) == ()


class TestBoost:
    """Per-kind score multipliers."""

    def test_reorders_kinds_that_tied(self) -> None:
        # `Setif` is a wilaya, a daira and a commune, all exact at 1.0, so the
        # unboosted order is the kind tie-break. Halving the wilaya moves it last
        # without touching the other two.
        assert [r.kind for r in search("setif")] == ["wilaya", "daira", "commune"]
        boosted = search("setif", boost={"wilaya": 0.5})
        assert [r.kind for r in boosted] == ["daira", "commune", "wilaya"]
        assert [r.score for r in boosted] == [1.0, 1.0, 0.5]

    def test_clamps_at_one_so_a_boost_cannot_pass_the_band_ceiling(self) -> None:
        # "Boost the kind I want" is the first thing a reader tries, and it does
        # nothing for an exact hit.
        assert search("setif", boost={"wilaya": 4})[0].score == 1.0
        assert [r.kind for r in search("setif", boost={"wilaya": 4})] == [
            "wilaya",
            "daira",
            "commune",
        ]
        # Mid-band it does move, because there is room below the ceiling.
        plain = search("ain", kinds=["commune"], limit=1)[0].score
        lifted = search("ain", kinds=["commune"], limit=1, boost={"commune": 1.1})[0].score
        assert round(lifted, 10) == round(min(1.0, plain * 1.1), 10)

    def test_a_factor_of_zero_keeps_the_record_and_zeroes_its_score(self) -> None:
        # 0 is a real factor, not "unset": the result is still returned, last.
        out = search("setif", boost={"wilaya": 0, "daira": 0})
        assert [r.kind for r in out] == ["commune", "wilaya", "daira"]
        assert out[1].score == 0.0

    def test_ignores_a_factor_that_is_not_a_finite_number(self) -> None:
        # `float(request.args["boost"])` is NaN for `?boost=nan`, and a NaN
        # factor multiplies every score into NaN -- which compares False against
        # any threshold, so every result would vanish with no error anywhere.
        assert search("setif", boost={"wilaya": float("nan")}) == search("setif")
        assert search("setif", boost={"wilaya": float("inf")}) == search("setif")
        assert search("setif", boost={"wilaya": -2}) == search("setif")
        # `bool` is an int subclass: without the explicit check, `False` would
        # silently zero every score of its kind.
        assert search("setif", boost={"wilaya": False}) == search("setif")

    def test_suspends_the_cross_tier_guarantee_and_says_so_honestly(self) -> None:
        out = search("setif", boost={"wilaya": 0.4, "daira": 0.4, "commune": 0.4})
        scores = [r.score for r in out]
        assert sorted(scores, reverse=True) == scores
        assert round(scores[0], 10) == 0.4


class TestThreshold:
    """A floor that prunes the scan."""

    def test_drops_everything_below_it_on_the_boosted_score(self) -> None:
        assert all(r.score >= 0.7 for r in search("ain", threshold=0.7))
        # Boost first, floor second: a de-boosted exact hit falls through.
        assert [r.kind for r in search("setif", boost={"wilaya": 0.5}, threshold=0.9)] == [
            "daira",
            "commune",
        ]

    def test_counts_only_qualifying_results_against_limit(self) -> None:
        # The reason it is applied at collection time rather than to the
        # finished tuple: a trailing filter would truncate to 20 and hand back 3.
        out = search("ain", limit=20, threshold=0.7)
        assert len(out) == 20
        assert all(r.score >= 0.7 for r in out)

    def test_a_floor_above_one_answers_nothing(self) -> None:
        assert search("setif", threshold=1.5) == ()

    def test_does_not_let_a_boost_smuggle_a_result_past_a_skipped_tier(self) -> None:
        # The prune is computed against the LARGEST boost in play. With
        # `commune: 2` a 0.6 substring hit can reach 1.0, so a 0.7 floor must NOT
        # skip the substring tier -- and the proof is that the result exists.
        out = search("lahdjar", kinds=["commune"], threshold=0.7, boost={"commune": 2})
        assert len(out) > 0
        assert all(r.score >= 0.7 for r in out)
        # Without the boost the same query and floor find nothing: `lahdjar` is a
        # substring hit, never a prefix one.
        assert search("lahdjar", kinds=["commune"], threshold=0.7) == ()

    def test_gates_the_fuzzy_tier_on_its_own_ceiling(self) -> None:
        assert [r.item.name.fr for r in search("algier", fuzzy=True)] == ["Alger"]
        # The fuzzy band tops out at 0.35, so any floor above it removes the tier.
        assert search("algier", fuzzy=True, threshold=0.4) == ()
        assert [r.item.name.fr for r in search("algier", fuzzy=True, threshold=0.35)] == ["Alger"]

    def test_ignores_a_non_finite_floor_rather_than_rejecting_everything(self) -> None:
        # `float(request.args["min"])` on `?min=nan` is NaN, and NaN compares
        # False against every score: an unguarded NaN returns () with no error.
        assert search("setif", threshold=float("nan")) == search("setif")
        assert search("setif", threshold=-1) == search("setif")


class TestThresholdSkipsTiersStructurally:
    """The candidate reduction, asserted against the indexes a tier builds.

    Not a rewording of the filtering tests above: those would all still pass if
    ``threshold`` were a trailing ``filter``, which is the regression that would
    quietly undo the headline claim of the option. The three caches
    ``__search_state__`` reports are built lazily by the tiers that need them,
    so "this cache does not exist after the call" is a proof the tier never ran.

    Each case carries its own control - the same query and options WITHOUT the
    floor, which must build the structure - because "cache absent" is also what
    a ``search`` that did nothing at all would report.
    """

    def test_a_floor_above_the_fuzzy_ceiling_does_not_build_the_buckets(self) -> None:
        # The first-character buckets exist for the fuzzy tier and nothing else.
        # 0.7 is above the 0.35 fuzzy ceiling and above the 0.6 substring one.
        __reset_search__()
        search("setif", fuzzy=True, threshold=0.7)
        assert __search_state__()["buckets"] is False
        __reset_search__()
        search("setif", fuzzy=True)
        assert __search_state__()["buckets"] is True

    def test_a_floor_above_the_substring_ceiling_does_not_build_the_positions(self) -> None:
        # The per-wilaya position lists are built by the scoped scan. At 0.95
        # only the exact tier can qualify, and that one answers from the key map.
        __reset_search__()
        search("setif", wilaya=19, fuzzy=True, threshold=0.95)
        assert __search_state__()["wilaya_positions"] is False
        __reset_search__()
        search("setif", wilaya=19, fuzzy=True)
        assert __search_state__()["wilaya_positions"] is True

    def test_a_floor_above_one_builds_no_index_at_all(self) -> None:
        # Not even the key corpus: answered before the first tier, the way an
        # empty query is. The JavaScript twin asserts 0 key comparisons here.
        __reset_search__()
        assert search("setif", threshold=1.5) == ()
        assert __search_state__()["keys"] is False
        __reset_search__()
        assert len(search("setif")) > 0
        assert __search_state__()["keys"] is True


class TestThresholdingEqualsFiltering:
    """Why skipping a tier is sound, asserted rather than argued."""

    QUERIES = (
        "setif",
        "alger",
        "adrar",
        "ain",
        "bejaia",
        "سطيف",
        "msila",
        "algiers",
        "lahdjar",
        "a",
        "ain lahdjar",
    )
    THRESHOLDS = (0, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7, 0.775, 0.9, 1)

    @staticmethod
    def _shape(results: tuple) -> str:  # type: ignore[type-arg]
        return "|".join(f"{r.kind}:{r.wilaya.code}:{r.item.name.fr}:{r.score}" for r in results)

    def test_a_floor_returns_what_filtering_by_hand_would(self) -> None:
        # The argument is that the four bands do not overlap, so a floor above a
        # tier's ceiling proves the tier can emit nothing qualifying - and a
        # second argument, less obvious, that a record the floor rejected in one
        # tier cannot come back in a later one: rejection deliberately does not
        # mark it seen, so the later tiers DO re-test it. Rejecting at prefix
        # needs a floor above 0.7; reaching substring needs one at or below 0.6;
        # the two cannot both hold. Same for fuzzy.
        #
        # A proof by reading is only as good as the reader, so this is the proof
        # by exhaustion: every band edge, both sides of every ceiling, fuzzy on
        # and off, and a one-character query that forces the full 4336-key scan.
        mismatches = []
        for query in self.QUERIES:
            for threshold in self.THRESHOLDS:
                for fuzzy in (False, True):
                    # A large limit on both sides: `limit` truncates the SCAN,
                    # and this case is about the floor, not about the cap.
                    floored = search(query, threshold=threshold, fuzzy=fuzzy, limit=5000)
                    by_hand = tuple(
                        r for r in search(query, fuzzy=fuzzy, limit=5000) if r.score >= threshold
                    )
                    if self._shape(floored) != self._shape(by_hand):
                        mismatches.append(f"{query} @ {threshold} fuzzy={fuzzy}")
        assert mismatches == []
        # The control: without it, a search returning () for everything would
        # satisfy the equality above perfectly.
        assert len(search("ain", limit=5000)) > 100
        assert len(search("ain", threshold=0.7, limit=5000)) > 10


class TestABoostNeverLeavesTheBand:
    """The region the equivalence sweep does not reach: it passes no boost."""

    def test_holds_across_query_floor_factor_and_kind(self) -> None:
        # Two invariants the clamp and `_published_score` are responsible for: a
        # published score is in [0, 1], and none is below the floor asked for.
        # The second is what catches a boost applied after the floor instead of
        # before it. It also reaches the one place the fuzzy tier can compute
        # 0.4 - a de-boosted kind under a floor, where a rejected exact hit is
        # re-tested at distance 0; see `_fuzzy_at`. The monotonicity argument
        # says that 0.4 is never published, and this is where it would surface.
        queries = ("setif", "alger", "adrar", "ain", "bejaia", "سطيف", "msila", "algiers")
        floors = (0, 0.1, 0.2, 0.3, 0.34, 0.35, 0.4, 0.6, 0.7, 0.9, 1)
        factors = (0, 0.2, 0.5, 1, 2, 5)
        offenders = []
        seen = 0
        for query in queries:
            for floor in floors:
                for factor in factors:
                    for kind in ("wilaya", "daira", "commune"):
                        for r in search(
                            query, fuzzy=True, threshold=floor, boost={kind: factor}, limit=5000
                        ):
                            seen += 1
                            if not 0 <= r.score <= 1:
                                offenders.append(f"{query}/{floor}/{factor}/{kind}: {r.score}")
                            if r.score < floor:
                                offenders.append(
                                    f"{query}/{floor}/{factor}/{kind}: {r.score} under its floor"
                                )
        assert offenders == []
        # The control: 0 results would satisfy both invariants vacuously.
        assert seen > 1000


class TestCompositionWithTheOlderOptions:
    """The three new options do not stand apart from the five that came first."""

    def test_works_with_wilaya_scoping_and_kinds_together(self) -> None:
        out = search(
            "ain",
            wilaya=19,
            kinds=["commune"],
            threshold=0.7,
            # 0.95 and not 0.9: the prefix hits for `ain` inside Setif score
            # 0.7545 to 0.775, and a 0.9 factor puts every one of them *under*
            # the floor. That is the option behaving correctly, and it is how the
            # first draft of the JavaScript twin of this test failed.
            boost={"commune": 0.95},
        )
        assert len(out) > 0
        for result in out:
            assert result.kind == "commune"
            assert result.wilaya.code == 19
            assert result.score >= 0.7

    def test_an_empty_query_still_short_circuits_ahead_of_all_of_them(self) -> None:
        assert search("", threshold=0.9, boost={"wilaya": 2}, fields=["ar"]) == ()
        assert search("   ", threshold=0.9) == ()
