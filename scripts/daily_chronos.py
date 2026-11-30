#!/usr/bin/env python3
"""Daily local Chronos-2 forecast exporter for CBV Volley Data."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from cbv.analysis.chronos_forecast import (
    DEFAULT_METRICS,
    DEFAULT_MODEL_ID,
    MIN_CONTEXT,
    _load_matches_and_records,
    _matchup_probability_from_forecasts,
    _run_batch_quantiles,
    _clamp,
    build_team_series,
    get_chronos_pipeline,
)
from cbv.database.repository import default_repo


def generate_chronos_export(horizon: int = 3, min_context: int = MIN_CONTEXT) -> Dict[str, Any]:
    """Run local Chronos-2 forecasts for all eligible teams and upcoming matches."""
    matches, records = _load_matches_and_records()
    with default_repo.get_connection() as conn:
        upcoming_df = conn.execute(
            """
            SELECT match_id, competition, category, gender, season,
                   match_date, match_time, home_team, away_team
            FROM upcoming_matches
            ORDER BY match_date, match_id
            """
        ).fetchdf()
    upcoming = upcoming_df.to_dict(orient="records")

    # Group matches by cohort (competition, category, gender, season)
    cohorts: Dict[tuple, List[Dict[str, Any]]] = {}
    for m in matches:
        key = (m.get("competition"), m.get("category"), m.get("gender"), m.get("season"))
        cohorts.setdefault(key, []).append(m)

    # Keep only the latest season per (competition, category, gender)
    latest_season: Dict[tuple, str] = {}
    for comp, cat, gen, season in cohorts:
        k3 = (comp, cat, gen)
        latest_season[k3] = max(latest_season.get(k3, ""), str(season or ""))

    active_cohorts = {
        k: v
        for k, v in cohorts.items()
        if str(k[3] or "") == latest_season[(k[0], k[1], k[2])]
    }

    contexts: List[List[float]] = []
    meta: List[tuple] = []
    team_series_meta: Dict[tuple, Dict[str, Any]] = {}

    for cohort_key, cohort_matches in sorted(active_cohorts.items()):
        teams = sorted(
            {
                t
                for m in cohort_matches
                for t in (m.get("home_team"), m.get("away_team"))
                if t
            }
        )
        for team in teams:
            series = build_team_series(cohort_matches, records, team, metrics=DEFAULT_METRICS)
            if len(series) < min_context:
                continue
            team_series_meta[(cohort_key, team)] = {
                "context_matches": len(series),
                "last_match_date": series[-1]["date"],
            }
            for metric in DEFAULT_METRICS:
                vals = [r["metrics"][metric] for r in series if r["metrics"].get(metric) is not None]
                if len(vals) >= min_context:
                    contexts.append(vals)
                    meta.append((cohort_key, team, metric))

    team_forecasts: Dict[tuple, Dict[str, Any]] = {}
    if contexts:
        pipe = get_chronos_pipeline()
        batch_out = _run_batch_quantiles(pipe, contexts, prediction_length=horizon)
        for (cohort_key, team, metric), steps in zip(meta, batch_out):
            entry = team_forecasts.setdefault(
                (cohort_key, team),
                {
                    "team": team,
                    "cohort": {
                        "competition": cohort_key[0],
                        "category": cohort_key[1],
                        "gender": cohort_key[2],
                        "season": cohort_key[3],
                    },
                    **team_series_meta[(cohort_key, team)],
                    "forecasts": {},
                },
            )
            entry["forecasts"][metric] = [
                {
                    "step": idx + 1,
                    "q10": round(_clamp(metric, q10), 2),
                    "q50": round(_clamp(metric, q50), 2),
                    "q90": round(_clamp(metric, q90), 2),
                }
                for idx, (q10, q50, q90) in enumerate(steps)
            ]

    upcoming_forecasts: List[Dict[str, Any]] = []
    for u in upcoming:
        ckey = (u.get("competition"), u.get("category"), u.get("gender"), u.get("season"))
        ha, aa = u.get("home_team"), u.get("away_team")
        fa = team_forecasts.get((ckey, ha))
        fb = team_forecasts.get((ckey, aa))
        if not fa or not fb:
            continue
        next_a = {k: v[0] for k, v in fa["forecasts"].items() if v}
        next_b = {k: v[0] for k, v in fb["forecasts"].items() if v}
        p_home = _matchup_probability_from_forecasts(next_a, next_b)
        upcoming_forecasts.append(
            {
                "match_id": u.get("match_id"),
                "match_date": str(u.get("match_date") or ""),
                "home_team": ha,
                "away_team": aa,
                "cohort": fa["cohort"],
                "probabilities": {
                    ha: round(100.0 * p_home, 1),
                    aa: round(100.0 * (1.0 - p_home), 1),
                },
                "favorite": ha if p_home >= 0.5 else aa,
            }
        )

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model_version": "chronos-2-local-v1",
        "model_id": DEFAULT_MODEL_ID,
        "metric_class": "EXPERIMENTAL",
        "local": True,
        "horizon": horizon,
        "min_context": min_context,
        "teams_count": len(team_forecasts),
        "upcoming_count": len(upcoming_forecasts),
        "teams": sorted(team_forecasts.values(), key=lambda x: (str(x["cohort"]), x["team"])),
        "upcoming_matchups": upcoming_forecasts,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export daily local Chronos-2 forecasts.")
    parser.add_argument("--horizon", type=int, default=3, help="Number of upcoming matches to forecast.")
    parser.add_argument("--min-context", type=int, default=MIN_CONTEXT, help="Minimum prior matches required.")
    args = parser.parse_args()

    payload = generate_chronos_export(horizon=args.horizon, min_context=args.min_context)
    targets = [ROOT / "exports" / "chronos_forecasts.json"]
    docs_exports = ROOT / "docs" / "exports"
    if docs_exports.exists():
        targets.append(docs_exports / "chronos_forecasts.json")

    for target in targets:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Exported {payload['teams_count']} teams / {payload['upcoming_count']} upcoming -> {target}")


if __name__ == "__main__":
    main()
