"""Tests for local Chronos-2 forecasting module (causality, clamping, API shape)."""

from __future__ import annotations

import numpy as np
import pytest

from cbv.analysis.chronos_forecast import (
    build_team_series,
    evaluate_chronos_walk_forward,
    forecast_team_series,
    predict_matchup_chronos,
)


class _StubChronosPipeline:
    """Deterministic stub mimicking Chronos2Pipeline.predict_quantiles."""

    def predict_quantiles(self, tensors, prediction_length=1, quantile_levels=None):
        out = []
        medians = []
        for t in tensors:
            last = float(t[-1].item()) if len(t) else 50.0
            arr = np.zeros((1, prediction_length, 3), dtype=np.float32)
            for h in range(prediction_length):
                arr[0, h, 0] = last - 5.0
                arr[0, h, 1] = last
                arr[0, h, 2] = last + 5.0
            out.append(arr)
            medians.append(arr[:, :, 1])
        return out, medians


def _sample_matches_and_records():
    matches = []
    records = []
    teams = ("EQUIPE A", "EQUIPE B")
    for idx in range(1, 7):
        mid = 100 + idx
        day = f"2026-10-{10 + idx:02d}"
        matches.append(
            {
                "match_id": mid,
                "date": day,
                "competition": "SUPERLIGA",
                "category": "A",
                "gender": "masculino",
                "season": "2025-2026",
                "home_team": teams[idx % 2],
                "away_team": teams[(idx + 1) % 2],
                "home_sets": 3,
                "away_sets": 1,
                "validation_status": "VALID",
            }
        )
        for team, so_pts, bp_pts, att_pts in (
            ("EQUIPE A", 25 + idx, 12 + idx, 35 + idx),
            ("EQUIPE B", 20 + idx, 10 + idx, 30 + idx),
        ):
            records.append(
                {
                    "match_id": mid,
                    "team": team,
                    "date": day,
                    "sideout_points": so_pts,
                    "sideout_receptions": 50,
                    "breakpoint_points": bp_pts,
                    "breakpoint_serves": 50,
                    "attack_attempts": 70,
                    "attack_points": att_pts,
                    "attack_errors": 6,
                    "attack_blocked": 4,
                    "reception_attempts": 50,
                    "reception_positive_pct": 55.0,
                    "reception_excellent_pct": 30.0,
                }
            )
    return matches, records


def test_build_team_series_orders_chronologically():
    matches, records = _sample_matches_and_records()
    series = build_team_series(matches, records, "EQUIPE A")
    assert len(series) == 6
    assert [s["date"] for s in series] == sorted(s["date"] for s in series)
    assert all(s["metrics"]["so"] is not None for s in series)
    assert all(s["metrics"]["bp"] is not None for s in series)
    assert all(s["metrics"]["eff"] is not None for s in series)


def test_walk_forward_causality_future_cannot_alter_past():
    matches, records = _sample_matches_and_records()
    stub = _StubChronosPipeline()
    baseline = evaluate_chronos_walk_forward(
        matches=matches,
        records=records,
        min_context=3,
        pipeline=stub,
    )
    assert baseline["kpi_evaluation"]["so"]["n_forecasts"] == 6
    assert baseline["matchup_evaluation"]["total_matches"] == 3
    assert all(p["trained_through"] < p["date"] for p in baseline["predictions"])

    cutoff = baseline["predictions"][1]["date"]
    mutated = [
        dict(m, home_sets=0, away_sets=3) if m["date"] > cutoff else dict(m)
        for m in matches
    ]
    after = evaluate_chronos_walk_forward(
        matches=mutated,
        records=records,
        min_context=3,
        pipeline=stub,
    )
    assert [p for p in baseline["predictions"] if p["date"] <= cutoff] == [
        p for p in after["predictions"] if p["date"] <= cutoff
    ]


def test_forecast_and_matchup_with_stub(monkeypatch):
    matches, records = _sample_matches_and_records()
    monkeypatch.setattr(
        "cbv.analysis.chronos_forecast._load_matches_and_records",
        lambda **kwargs: (matches, records),
    )
    stub = _StubChronosPipeline()

    team_fc = forecast_team_series("EQUIPE A", horizon=2, min_context=3, pipeline=stub)
    assert team_fc is not None
    assert team_fc["model_version"] == "chronos-2-local-v1"
    assert team_fc["local"] is True
    assert len(team_fc["forecasts"]["so"]) == 2
    for step in team_fc["forecasts"]["so"]:
        assert 0.0 <= step["q10"] <= step["q50"] <= step["q90"] <= 100.0

    matchup = predict_matchup_chronos("EQUIPE A", "EQUIPE B", min_context=3, pipeline=stub)
    assert matchup is not None
    assert matchup["metric_class"] == "EXPERIMENTAL"
    assert sum(matchup["probabilities"].values()) == pytest.approx(100.0)
    assert matchup["favorite"] == "EQUIPE A"
