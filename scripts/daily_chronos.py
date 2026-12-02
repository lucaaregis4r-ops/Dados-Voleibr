#!/usr/bin/env python3
"""Daily local Chronos-2 forecast exporter for CBV Volley Data."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import sys
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from cbv.analysis.chronos_forecast import (
    DEFAULT_MODEL_ID,
    EXPORT_METRICS,
    METRIC_LABELS,
    _clamp,
    _load_matches_and_records,
    _matchup_probability_from_forecasts,
    _run_batch_quantiles,
    build_team_series,
    get_chronos_pipeline,
)
from cbv.database.repository import default_repo
from cbv.parser.match_report import normalize_team_name

DEFAULT_HORIZON = 5
DEFAULT_MIN_TEAM_MATCHES = 3
DEFAULT_MIN_METRIC_CONTEXT = 2
BRT = ZoneInfo("America/Sao_Paulo")


def _tokenize_team(name: str) -> set[str]:
    norm = normalize_team_name(name or "").upper()
    return {tok for tok in re.split(r"[^A-Z0-9À-Ÿ]+", norm) if len(tok) >= 3}


def _resolve_cohort_team(raw_name: str, cohort_teams: List[str]) -> Optional[str]:
    """Match an upcoming schedule team name to a forecasted team in the same cohort."""
    if not raw_name or not cohort_teams:
        return None
    if raw_name in cohort_teams:
        return raw_name
    norm_raw = normalize_team_name(raw_name).casefold()
    for t in cohort_teams:
        if normalize_team_name(t).casefold() == norm_raw or t.casefold() == raw_name.strip().casefold():
            return t
    raw_tokens = _tokenize_team(raw_name)
    if not raw_tokens:
        return None
    best_team = None
    best_score = 0.0
    for t in cohort_teams:
        t_tokens = _tokenize_team(t)
        if not t_tokens:
            continue
        overlap = len(raw_tokens & t_tokens)
        score = overlap / max(len(raw_tokens), len(t_tokens))
        if overlap >= 2 and score > best_score:
            best_score = score
            best_team = t
    return best_team if best_score >= 0.45 else None


def _deduplicate_finished_matches(
    matches: List[Dict[str, Any]], records: List[Dict[str, Any]]
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Discard duplicate CBV match IDs for the same result before model training."""
    seen: set[tuple] = set()
    unique: List[Dict[str, Any]] = []
    for match in sorted(matches, key=lambda row: (str(row.get("date") or ""), int(row.get("match_id") or 0))):
        key = (
            match.get("competition"), match.get("category"), match.get("gender"), match.get("season"),
            str(match.get("date") or "")[:10],
            normalize_team_name(str(match.get("home_team") or "")).casefold(),
            normalize_team_name(str(match.get("away_team") or "")).casefold(),
            match.get("home_sets"), match.get("away_sets"),
        )
        if key in seen:
            continue
        seen.add(key)
        unique.append(match)
    ids = {match.get("match_id") for match in unique}
    return unique, [record for record in records if record.get("match_id") in ids]


def generate_chronos_export(
    horizon: int = DEFAULT_HORIZON,
    min_context: int = DEFAULT_MIN_TEAM_MATCHES,
    min_metric_context: int = DEFAULT_MIN_METRIC_CONTEXT,
    include_finished: bool = False,
) -> Dict[str, Any]:
    """Run local Chronos-2 forecasts for active Superliga teams and calendar matchups."""
    matches, records = _deduplicate_finished_matches(*_load_matches_and_records())
    with default_repo.get_connection() as conn:
        upcoming_df = conn.execute(
            """
            SELECT match_id, competition, category, gender, season,
                   match_date, match_time, home_team, away_team
            FROM upcoming_matches
            ORDER BY match_date, match_time, match_id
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

    upcoming_cohort_keys = {
        (u.get("competition"), u.get("category"), u.get("gender"), u.get("season"))
        for u in upcoming
    }

    active_cohorts = {
        k: v
        for k, v in cohorts.items()
        if str(k[3] or "") == latest_season[(k[0], k[1], k[2])]
        and (
            include_finished
            or str(k[0] or "").upper() == "SUPERLIGA"
            or k in upcoming_cohort_keys
        )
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
            series = build_team_series(cohort_matches, records, team, metrics=EXPORT_METRICS)
            if len(series) < min_context:
                continue
            team_series_meta[(cohort_key, team)] = {
                "context_matches": len(series),
                "last_match_date": series[-1]["date"],
            }
            for metric in EXPORT_METRICS:
                vals = [r["metrics"][metric] for r in series if r["metrics"].get(metric) is not None]
                if len(vals) >= min_metric_context:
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

    # Build lookup of already completed matches so past/played fixtures are excluded
    completed_ids = {m.get("match_id") for m in matches if m.get("match_id")}
    completed_sigs = {
        (
            str(m.get("competition") or ""),
            str(m.get("gender") or ""),
            str(m.get("season") or ""),
            str(m.get("date") or "")[:10],
            str(m.get("home_team") or ""),
            str(m.get("away_team") or ""),
        )
        for m in matches
    }
    today_brt = datetime.now(BRT).date().isoformat()

    cohort_team_names: Dict[tuple, List[str]] = {}
    for ck, team_name in team_forecasts:
        cohort_team_names.setdefault(ck, []).append(team_name)

    seen_upcoming: set[tuple] = set()
    team_schedule_idx: Dict[tuple, int] = {}
    upcoming_forecasts: List[Dict[str, Any]] = []

    for u in upcoming:
        ckey = (u.get("competition"), u.get("category"), u.get("gender"), u.get("season"))
        if ckey not in cohort_team_names:
            continue
        m_date = str(u.get("match_date") or "")[:10]
        if not m_date or m_date < today_brt:
            continue
        if u.get("match_id") in completed_ids:
            continue

        ha = _resolve_cohort_team(str(u.get("home_team") or ""), cohort_team_names[ckey])
        aa = _resolve_cohort_team(str(u.get("away_team") or ""), cohort_team_names[ckey])
        if not ha or not aa or ha == aa:
            continue

        sig = (str(ckey[0] or ""), str(ckey[2] or ""), str(ckey[3] or ""), m_date, ha, aa)
        if sig in completed_sigs or sig in seen_upcoming:
            continue
        seen_upcoming.add(sig)

        fa = team_forecasts.get((ckey, ha))
        fb = team_forecasts.get((ckey, aa))
        if not fa or not fb:
            continue

        home_idx = team_schedule_idx.get((ckey, ha), 0)
        away_idx = team_schedule_idx.get((ckey, aa), 0)
        team_schedule_idx[(ckey, ha)] = home_idx + 1
        team_schedule_idx[(ckey, aa)] = away_idx + 1

        step_a = min(home_idx, horizon - 1)
        step_b = min(away_idx, horizon - 1)
        next_a = {k: v[step_a] for k, v in fa["forecasts"].items() if len(v) > step_a}
        next_b = {k: v[step_b] for k, v in fb["forecasts"].items() if len(v) > step_b}

        p_home = _matchup_probability_from_forecasts(next_a, next_b)
        kpi_keys = ("so", "bp", "eff", "kill", "positive")
        expected_kpis = {
            k: {
                "home": next_a[k]["q50"] if k in next_a else None,
                "away": next_b[k]["q50"] if k in next_b else None,
            }
            for k in kpi_keys
            if k in next_a or k in next_b
        }

        upcoming_forecasts.append(
            {
                "match_id": u.get("match_id"),
                "match_date": m_date,
                "match_time": str(u.get("match_time") or ""),
                "home_team": ha,
                "away_team": aa,
                "home_step": home_idx + 1,
                "away_step": away_idx + 1,
                "cohort": fa["cohort"],
                "probabilities": {
                    ha: round(100.0 * p_home, 1),
                    aa: round(100.0 * (1.0 - p_home), 1),
                },
                "favorite": ha if p_home >= 0.5 else aa,
                "expected_kpis": expected_kpis,
            }
        )

    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "model_version": "chronos-2-local-v2",
        "model_id": DEFAULT_MODEL_ID,
        "metric_class": "EXPERIMENTAL",
        "local": True,
        "horizon": horizon,
        "min_context": min_context,
        "min_metric_context": min_metric_context,
        "available_metrics": [
            {"key": k, "label": METRIC_LABELS.get(k, k.upper())}
            for k in EXPORT_METRICS
        ],
        "teams_count": len(team_forecasts),
        "upcoming_count": len(upcoming_forecasts),
        "teams": sorted(team_forecasts.values(), key=lambda x: (str(x["cohort"]), x["team"])),
        "upcoming_matchups": upcoming_forecasts,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Export daily local Chronos-2 forecasts.")
    parser.add_argument("--horizon", type=int, default=DEFAULT_HORIZON, help="Number of upcoming matches to forecast.")
    parser.add_argument("--min-context", type=int, default=DEFAULT_MIN_TEAM_MATCHES, help="Minimum prior matches required.")
    parser.add_argument("--min-metric-context", type=int, default=DEFAULT_MIN_METRIC_CONTEXT, help="Minimum non-null points per metric.")
    parser.add_argument("--all-cohorts", action="store_true", help="Include finished cohorts without upcoming schedule.")
    args = parser.parse_args()

    payload = generate_chronos_export(
        horizon=args.horizon,
        min_context=args.min_context,
        min_metric_context=args.min_metric_context,
        include_finished=args.all_cohorts,
    )
    targets = [ROOT / "exports" / "chronos_forecasts.json"]
    docs_exports = ROOT / "docs" / "exports"
    if docs_exports.exists():
        targets.append(docs_exports / "chronos_forecasts.json")

    forecast_json = json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False)
    forecast_js = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    forecast_js = forecast_js.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    for target in targets:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(forecast_json, encoding="utf-8")
        js_target = target.with_suffix(".js")
        js_target.write_text(f"window.__ATLAS_CHRONOS_FORECASTS__={forecast_js};\n", encoding="utf-8")
        print(f"Exported {payload['teams_count']} teams / {payload['upcoming_count']} upcoming -> {target} and {js_target}")


if __name__ == "__main__":
    main()
