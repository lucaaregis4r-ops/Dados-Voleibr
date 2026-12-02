from scripts.daily_chronos import _deduplicate_finished_matches


def test_duplicate_match_ids_do_not_enter_chronos_history_twice():
    base = {
        "date": "2026-10-20", "competition": "SUPERLIGA", "category": "A",
        "gender": "feminino", "season": "2026-2027",
        "home_team": "FLUMINENSE", "away_team": "SANCOR SEGUROS VÔLEI",
        "home_sets": 3, "away_sets": 2,
    }
    matches = [dict(base, match_id=2609562), dict(base, match_id=2585000)]
    records = [{"match_id": match_id, "team": "FLUMINENSE"} for match_id in (2609562, 2585000)]

    unique, filtered_records = _deduplicate_finished_matches(matches, records)

    assert [match["match_id"] for match in unique] == [2585000]
    assert [record["match_id"] for record in filtered_records] == [2585000]
