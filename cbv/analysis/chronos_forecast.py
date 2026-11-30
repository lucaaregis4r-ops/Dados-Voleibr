"""Local Chronos-2 time-series forecasting for volleyball team KPIs and matchups."""

from __future__ import annotations

from collections import defaultdict
from itertools import groupby
import math
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from rich.console import Console
from rich.panel import Panel
from rich.table import Table

from cbv.analysis.scouting import enrich_record, metric_values
from cbv.analysis.temporal import evaluation as evaluate_match_predictions
from cbv.database.repository import default_repo

DEFAULT_MODEL_ID = "amazon/chronos-2"
DEFAULT_METRICS: Tuple[str, ...] = ("so", "bp", "eff")
EXPORT_METRICS: Tuple[str, ...] = (
    "so",
    "bp",
    "eff",
    "kill",
    "positive",
    "excellent",
    "pos_rec",
    "neg_rec",
    "trans",
    "ace",
    "error",
    "rec_error",
)
METRIC_LABELS: Dict[str, str] = {
    "so": "Side-Out (SO%)",
    "bp": "Break-Point (BP%)",
    "eff": "Eficiência Ataque (EFF%)",
    "kill": "Attack Kill%",
    "positive": "Recepção Positiva (%)",
    "excellent": "Recepção Excelente (%)",
    "pos_rec": "K1 / Passe + (Kill%)",
    "neg_rec": "K1 / Passe − (Kill%)",
    "trans": "K2 / Transição (Kill%)",
    "ace": "Ace (%)",
    "error": "Erro de Saque (%)",
    "rec_error": "Erro de Recepção (%)",
}
QUANTILE_LEVELS: List[float] = [0.1, 0.5, 0.9]
MIN_CONTEXT = 4

# Bounds for clamping forecasted volleyball percentages.
METRIC_BOUNDS: Dict[str, Tuple[float, float]] = {
    "so": (0.0, 100.0),
    "bp": (0.0, 100.0),
    "eff": (-100.0, 100.0),
    "pos_rec": (0.0, 100.0),
    "neg_rec": (0.0, 100.0),
    "trans": (0.0, 100.0),
    "kill": (0.0, 100.0),
    "positive": (0.0, 100.0),
    "excellent": (0.0, 100.0),
    "ace": (0.0, 100.0),
    "error": (0.0, 100.0),
    "rec_error": (0.0, 100.0),
}

# Weights for converting forecasted KPI edges (so, bp, eff) into matchup win log-odds.
# Scaled by 1/20 to match the feature scaling convention in cbv.analysis.temporal.
MATCHUP_FEATURE_WEIGHTS: Dict[str, float] = {
    "so": 1.2,
    "bp": 1.2,
    "eff": 0.8,
}

_PIPELINE_CACHE: Dict[Tuple[str, str], Any] = {}
console = Console()


def get_chronos_pipeline(
    model_id: str = DEFAULT_MODEL_ID,
    device_map: str = "cpu",
    local_files_only: bool = False,
) -> Any:
    """Load and cache the local Chronos-2 pipeline."""
    key = (model_id, device_map)
    if key in _PIPELINE_CACHE:
        return _PIPELINE_CACHE[key]
    try:
        from chronos import Chronos2Pipeline
    except ImportError as exc:
        raise RuntimeError(
            "Pacote 'chronos-forecasting' não está instalado. "
            "Instale com: uv pip install --python .venv/bin/python 'chronos-forecasting>=2.0.0'"
        ) from exc

    pipeline = Chronos2Pipeline.from_pretrained(
        model_id,
        device_map=device_map,
        local_files_only=local_files_only,
    )
    _PIPELINE_CACHE[key] = pipeline
    return pipeline


def _load_matches_and_records(
    season: Optional[str] = None,
    competition: Optional[str] = None,
    gender: Optional[str] = None,
    category: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Fetch valid matches and team match/tactical records from DuckDB."""
    with default_repo.get_connection() as conn:
        match_df = conn.execute(
            """
            SELECT match_id, date, competition, category, gender, season,
                   home_team, away_team, home_sets, away_sets, validation_status
            FROM matches
            WHERE validation_status = 'VALID'
              AND date IS NOT NULL
              AND home_sets IS NOT NULL
              AND away_sets IS NOT NULL
              AND home_sets != away_sets
            ORDER BY date, match_id
            """
        ).fetchdf()
        rec_df = conn.execute(
            """
            SELECT t.*, s.* EXCLUDE(match_id, team), m.date,
                   m.competition, m.category, m.gender, m.season
            FROM team_match_stats t
            JOIN matches m USING(match_id)
            LEFT JOIN team_tactical_stats s USING(match_id, team)
            WHERE m.validation_status = 'VALID'
              AND m.date IS NOT NULL
            ORDER BY m.date, t.match_id, t.team
            """
        ).fetchdf()

    matches = match_df.to_dict(orient="records")
    records = rec_df.to_dict(orient="records")

    def _keep(row: Dict[str, Any]) -> bool:
        if season and str(row.get("season") or "") != str(season):
            return False
        if competition and str(row.get("competition") or "").casefold() != competition.casefold():
            return False
        if gender and str(row.get("gender") or "").casefold() != gender.casefold():
            return False
        if category and str(row.get("category") or "").casefold() != category.casefold():
            return False
        return True

    matches = [m for m in matches if _keep(m)]
    match_ids = {m["match_id"] for m in matches}
    records = [r for r in records if r["match_id"] in match_ids]
    return matches, records


def _resolve_team_name(query: str, available_teams: Iterable[str]) -> Optional[str]:
    names = sorted(set(available_teams))
    q = query.strip().casefold()
    exact = [n for n in names if n.casefold() == q]
    if exact:
        return exact[0]
    partial = [n for n in names if q in n.casefold()]
    return partial[0] if len(partial) == 1 else None


def _select_latest_cohort(
    matches: List[Dict[str, Any]],
    team: str,
) -> List[Dict[str, Any]]:
    """Scope matches to the team's most recent cohort (competition, category, gender, season)."""
    team_matches = [m for m in matches if team in (m["home_team"], m["away_team"])]
    if not team_matches:
        return []
    latest_match = max(team_matches, key=lambda m: (str(m.get("date") or ""), m["match_id"]))
    cohort_key = (
        latest_match.get("competition"),
        latest_match.get("category"),
        latest_match.get("gender"),
        latest_match.get("season"),
    )
    return [
        m
        for m in matches
        if (m.get("competition"), m.get("category"), m.get("gender"), m.get("season")) == cohort_key
    ]


def build_team_series(
    matches: List[Dict[str, Any]],
    records: List[Dict[str, Any]],
    team: str,
    metrics: Sequence[str] = DEFAULT_METRICS,
) -> List[Dict[str, Any]]:
    """Build chronological per-match KPI series for a single team."""
    lookup = {(r["match_id"], r["team"]): r for r in records}
    ordered = sorted(
        [
            m
            for m in matches
            if team in (m.get("home_team"), m.get("away_team"))
            and m.get("date")
            and m.get("validation_status") == "VALID"
            and m.get("home_sets") is not None
            and m.get("away_sets") is not None
            and m["home_sets"] != m["away_sets"]
        ],
        key=lambda m: (str(m["date"])[:10], m["match_id"]),
    )
    series: List[Dict[str, Any]] = []
    for m in ordered:
        rec = lookup.get((m["match_id"], team))
        if not rec:
            continue
        enriched = enrich_record(dict(rec))
        mv = metric_values([enriched])
        is_home = m["home_team"] == team
        sets_for = m["home_sets"] if is_home else m["away_sets"]
        sets_against = m["away_sets"] if is_home else m["home_sets"]
        row: Dict[str, Any] = {
            "match_id": m["match_id"],
            "date": str(m["date"])[:10],
            "opponent": m["away_team"] if is_home else m["home_team"],
            "is_home": is_home,
            "sets_for": sets_for,
            "sets_against": sets_against,
            "win": 1 if sets_for > sets_against else 0,
            "metrics": {},
        }
        for k in metrics:
            row["metrics"][k] = mv[k]["value"] if k in mv else None
        series.append(row)
    return series


def _clamp(metric: str, value: float) -> float:
    lo, hi = METRIC_BOUNDS.get(metric, (-1e9, 1e9))
    return float(max(lo, min(hi, value)))


def _run_batch_quantiles(
    pipeline: Any,
    contexts: List[List[float]],
    prediction_length: int,
) -> List[List[Tuple[float, float, float]]]:
    """Run Chronos-2 predict_quantiles on a batch of 1D float series."""
    if not contexts:
        return []
    import torch

    tensors = [torch.tensor(seq, dtype=torch.float32) for seq in contexts]
    quantiles, _ = pipeline.predict_quantiles(
        tensors,
        prediction_length=prediction_length,
        quantile_levels=QUANTILE_LEVELS,
    )
    results: List[List[Tuple[float, float, float]]] = []
    for item in quantiles:
        arr = item.detach().cpu().numpy() if hasattr(item, "detach") else item
        if getattr(arr, "ndim", 0) == 3:
            arr = arr[0]
        steps: List[Tuple[float, float, float]] = []
        for h in range(prediction_length):
            q10, q50, q90 = float(arr[h, 0]), float(arr[h, 1]), float(arr[h, 2])
            steps.append((q10, q50, q90))
        results.append(steps)
    return results


def forecast_team_series(
    team_query: str,
    horizon: int = 3,
    metrics: Sequence[str] = DEFAULT_METRICS,
    season: Optional[str] = None,
    competition: Optional[str] = None,
    gender: Optional[str] = None,
    cross_season: bool = False,
    min_context: int = MIN_CONTEXT,
    pipeline: Any = None,
) -> Optional[Dict[str, Any]]:
    """Forecast the next `horizon` matches for a team's KPIs using local Chronos-2."""
    matches, records = _load_matches_and_records(
        season=season,
        competition=competition,
        gender=gender,
    )
    teams = {r["team"] for r in records}
    team = _resolve_team_name(team_query, teams)
    if not team:
        return None

    scoped_matches = matches if (season or cross_season) else _select_latest_cohort(matches, team)
    series = build_team_series(scoped_matches, records, team, metrics=metrics)
    if len(series) < min_context:
        return None

    contexts: List[List[float]] = []
    active_metrics: List[str] = []
    for k in metrics:
        vals = [row["metrics"][k] for row in series if row["metrics"].get(k) is not None]
        if len(vals) >= min_context:
            contexts.append(vals)
            active_metrics.append(k)

    if not contexts:
        return None

    pipe = pipeline if pipeline is not None else get_chronos_pipeline()
    batch_out = _run_batch_quantiles(pipe, contexts, prediction_length=horizon)

    forecasts: Dict[str, List[Dict[str, float]]] = {}
    recent_observed: Dict[str, List[Dict[str, Any]]] = {}
    for metric, steps in zip(active_metrics, batch_out):
        forecasts[metric] = [
            {
                "step": idx + 1,
                "q10": round(_clamp(metric, q10), 2),
                "q50": round(_clamp(metric, q50), 2),
                "q90": round(_clamp(metric, q90), 2),
            }
            for idx, (q10, q50, q90) in enumerate(steps)
        ]
        recent_observed[metric] = [
            {"date": r["date"], "opponent": r["opponent"], "value": round(r["metrics"][metric], 2)}
            for r in series[-5:]
            if r["metrics"].get(metric) is not None
        ]

    cohort_sample = scoped_matches[-1]
    return {
        "team": team,
        "cohort": {
            "competition": cohort_sample.get("competition"),
            "category": cohort_sample.get("category"),
            "gender": cohort_sample.get("gender"),
            "season": "cross-season" if cross_season else cohort_sample.get("season"),
        },
        "metric_class": "EXPERIMENTAL",
        "model_version": "chronos-2-local-v1",
        "model_id": DEFAULT_MODEL_ID,
        "local": True,
        "context_matches": len(series),
        "last_match_date": series[-1]["date"],
        "horizon": horizon,
        "forecasts": forecasts,
        "recent_observed": recent_observed,
    }


def _matchup_probability_from_forecasts(
    pred_a: Dict[str, Dict[str, float]],
    pred_b: Dict[str, Dict[str, float]],
) -> float:
    """Convert next-match KPI quantile medians into a win probability for team A."""
    logit = 0.0
    used = 0
    for k, w in MATCHUP_FEATURE_WEIGHTS.items():
        if k in pred_a and k in pred_b:
            diff = (pred_a[k]["q50"] - pred_b[k]["q50"]) / 20.0
            logit += w * diff
            used += 1
    if used == 0:
        return 0.5
    logit = max(-30.0, min(30.0, logit))
    return float(1.0 / (1.0 + math.exp(-logit)))


def predict_matchup_chronos(
    team_a_query: str,
    team_b_query: str,
    season: Optional[str] = None,
    cross_season: bool = False,
    min_context: int = MIN_CONTEXT,
    pipeline: Any = None,
) -> Optional[Dict[str, Any]]:
    """Pre-match probabilistic forecast powered by local Chronos-2 next-match KPI predictions."""
    matches, records = _load_matches_and_records(season=season)
    teams = {r["team"] for r in records}
    team_a = _resolve_team_name(team_a_query, teams)
    team_b = _resolve_team_name(team_b_query, teams)
    if not team_a or not team_b or team_a == team_b:
        return None

    if not season and not cross_season:
        matches_a = _select_latest_cohort(matches, team_a)
        if not any(team_b in (m["home_team"], m["away_team"]) for m in matches_a):
            return None
        scoped = matches_a
    else:
        scoped = matches

    series_a = build_team_series(scoped, records, team_a, metrics=DEFAULT_METRICS)
    series_b = build_team_series(scoped, records, team_b, metrics=DEFAULT_METRICS)
    if len(series_a) < min_context or len(series_b) < min_context:
        return None

    contexts: List[List[float]] = []
    tags: List[Tuple[str, str]] = []
    for side, series in (("a", series_a), ("b", series_b)):
        for k in DEFAULT_METRICS:
            vals = [r["metrics"][k] for r in series if r["metrics"].get(k) is not None]
            if len(vals) >= min_context:
                contexts.append(vals)
                tags.append((side, k))

    if not contexts:
        return None

    pipe = pipeline if pipeline is not None else get_chronos_pipeline()
    batch_out = _run_batch_quantiles(pipe, contexts, prediction_length=1)

    projected: Dict[str, Dict[str, Dict[str, float]]] = {"a": {}, "b": {}}
    for (side, k), steps in zip(tags, batch_out):
        q10, q50, q90 = steps[0]
        projected[side][k] = {
            "q10": round(_clamp(k, q10), 2),
            "q50": round(_clamp(k, q50), 2),
            "q90": round(_clamp(k, q90), 2),
        }

    p_a = _matchup_probability_from_forecasts(projected["a"], projected["b"])
    sample_match = scoped[-1]
    return {
        "team_a": team_a,
        "team_b": team_b,
        "cohort": {
            "competition": sample_match.get("competition"),
            "category": sample_match.get("category"),
            "gender": sample_match.get("gender"),
            "season": "cross-season" if cross_season else sample_match.get("season"),
        },
        "metric_class": "EXPERIMENTAL",
        "model_version": "chronos-2-matchup-v1",
        "model_id": DEFAULT_MODEL_ID,
        "local": True,
        "probabilities": {team_a: round(100.0 * p_a, 1), team_b: round(100.0 * (1.0 - p_a), 1)},
        "favorite": team_a if p_a >= 0.5 else team_b,
        "projected_kpis": {team_a: projected["a"], team_b: projected["b"]},
        "context_matches": {team_a: len(series_a), team_b: len(series_b)},
    }


def evaluate_chronos_walk_forward(
    matches: Optional[List[Dict[str, Any]]] = None,
    records: Optional[List[Dict[str, Any]]] = None,
    season: Optional[str] = None,
    competition: Optional[str] = None,
    gender: Optional[str] = None,
    metrics: Sequence[str] = DEFAULT_METRICS,
    min_context: int = MIN_CONTEXT,
    pipeline: Any = None,
    record_to_db: bool = False,
) -> Dict[str, Any]:
    """Strict causal walk-forward evaluation of Chronos-2 on stored CBV matches."""
    if matches is None or records is None:
        matches, records = _load_matches_and_records(
            season=season,
            competition=competition,
            gender=gender,
        )

    lookup = {(r["match_id"], r["team"]): r for r in records}
    dated = sorted(
        [
            m
            for m in matches
            if m.get("date")
            and m.get("validation_status") == "VALID"
            and m.get("home_sets") is not None
            and m.get("away_sets") is not None
            and m["home_sets"] != m["away_sets"]
        ],
        key=lambda m: (str(m["date"])[:10], m["match_id"]),
    )

    history: Dict[str, Dict[str, List[float]]] = defaultdict(lambda: defaultdict(list))
    kpi_errors: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    match_predictions: List[Dict[str, Any]] = []
    last_seen_date: Optional[str] = None
    pipe = pipeline

    for day_raw, batch_iter in groupby(dated, key=lambda m: str(m["date"])[:10]):
        batch = list(batch_iter)
        pending_forecasts: List[Tuple[str, str, int, float]] = []
        contexts: List[List[float]] = []

        # Collect all causal 1-step contexts for this match-day before updating history.
        day_match_tags: Dict[int, Dict[str, Dict[str, int]]] = defaultdict(lambda: defaultdict(dict))
        for m in batch:
            mid = m["match_id"]
            for side_key, team in (("home", m["home_team"]), ("away", m["away_team"])):
                rec = lookup.get((mid, team))
                if not rec:
                    continue
                enriched = enrich_record(dict(rec))
                mv = metric_values([enriched])
                for k in metrics:
                    actual = mv[k]["value"] if k in mv else None
                    hist = history[team][k]
                    if actual is not None and len(hist) >= min_context:
                        idx = len(contexts)
                        contexts.append(list(hist))
                        pending_forecasts.append((team, k, mid, float(actual)))
                        day_match_tags[mid][side_key][k] = idx

        if contexts:
            if pipe is None:
                pipe = get_chronos_pipeline()
            batch_out = _run_batch_quantiles(pipe, contexts, prediction_length=1)

            for idx, (team, k, mid, actual) in enumerate(pending_forecasts):
                q10, q50, q90 = batch_out[idx][0]
                q10_c, q50_c, q90_c = _clamp(k, q10), _clamp(k, q50), _clamp(k, q90)
                err = q50_c - actual
                kpi_errors[k].append(
                    {
                        "match_id": mid,
                        "date": day_raw,
                        "team": team,
                        "actual": actual,
                        "q10": q10_c,
                        "q50": q50_c,
                        "q90": q90_c,
                        "abs_error": abs(err),
                        "sq_error": err * err,
                        "in_interval_80": q10_c <= actual <= q90_c,
                    }
                )

            for m in batch:
                mid = m["match_id"]
                tags = day_match_tags.get(mid)
                if not tags or "home" not in tags or "away" not in tags:
                    continue
                pred_h = {
                    k: {"q50": _clamp(k, batch_out[idx][0][1])}
                    for k, idx in tags["home"].items()
                }
                pred_a = {
                    k: {"q50": _clamp(k, batch_out[idx][0][1])}
                    for k, idx in tags["away"].items()
                }
                if pred_h and pred_a:
                    p_home = _matchup_probability_from_forecasts(pred_h, pred_a)
                    match_predictions.append(
                        {
                            "match_id": mid,
                            "date": day_raw,
                            "trained_through": last_seen_date or day_raw,
                            "home_team": m["home_team"],
                            "away_team": m["away_team"],
                            "probability_home": p_home,
                            "actual_home_win": int(m["home_sets"] > m["away_sets"]),
                        }
                    )

        # Update team histories only after all same-day matches are forecasted.
        for m in batch:
            mid = m["match_id"]
            for team in (m["home_team"], m["away_team"]):
                rec = lookup.get((mid, team))
                if not rec:
                    continue
                enriched = enrich_record(dict(rec))
                mv = metric_values([enriched])
                for k in metrics:
                    val = mv[k]["value"] if k in mv else None
                    if val is not None:
                        history[team][k].append(float(val))
        last_seen_date = day_raw

    kpi_summary: Dict[str, Dict[str, Any]] = {}
    for k in metrics:
        rows = kpi_errors.get(k, [])
        n = len(rows)
        kpi_summary[k] = {
            "n_forecasts": n,
            "mae": round(sum(r["abs_error"] for r in rows) / n, 3) if n else None,
            "rmse": round(math.sqrt(sum(r["sq_error"] for r in rows) / n), 3) if n else None,
            "coverage_80_pct": round(100.0 * sum(r["in_interval_80"] for r in rows) / n, 1) if n else None,
        }

    matchup_eval = evaluate_match_predictions(match_predictions)
    matchup_eval["model_version"] = "chronos-2-matchup-v1"
    matchup_eval["method"] = "walk-forward zero-shot; datas estritamente anteriores; mesmo dia em bloco"

    result = {
        "model_version": "chronos-2-local-v1",
        "model_id": DEFAULT_MODEL_ID,
        "metric_class": "EXPERIMENTAL",
        "local": True,
        "min_context": min_context,
        "kpi_evaluation": kpi_summary,
        "matchup_evaluation": {k: v for k, v in matchup_eval.items() if k != "predictions"},
        "predictions": match_predictions,
    }

    if record_to_db and match_predictions:
        from cbv.analysis.model_registry import record_run

        dates = sorted({str(m["date"])[:10] for m in dated if m.get("date")})
        window = [dates[0], dates[-1]] if dates else None
        scope = "|".join(
            str(x or "*") for x in (competition, gender, season)
        )
        with default_repo.get_connection() as conn:
            result["run_id"] = record_run(
                conn,
                "chronos-2-matchup-v1",
                scope,
                window,
                list(metrics),
                {"model_id": DEFAULT_MODEL_ID, "min_context": min_context, "weights": MATCHUP_FEATURE_WEIGHTS},
                len(dated) - len(match_predictions),
                len(match_predictions),
                matchup_eval,
                "EXPERIMENTAL",
            )
    return result


def display_chronos_team_forecast(
    team_query: str,
    horizon: int = 3,
    season: Optional[str] = None,
    cross_season: bool = False,
) -> None:
    """Render a Rich table with Chronos-2 forecasts for a team."""
    res = forecast_team_series(
        team_query,
        horizon=horizon,
        season=season,
        cross_season=cross_season,
    )
    if not res:
        console.print("[red]Histórico insuficiente ou equipe não encontrada para previsão Chronos-2.[/red]")
        return

    c = res["cohort"]
    console.print(
        Panel(
            f"[bold cyan]{res['team']}[/bold cyan] · Chronos-2 Local ({res['model_id']})\n"
            f"Coorte: {c.get('competition')} {c.get('category')} {c.get('gender')} ({c.get('season')}) | "
            f"Contexto: {res['context_matches']} jogos (até {res['last_match_date']})"
        )
    )
    table = Table(title=f"Previsão para os próximos {res['horizon']} jogos (Intervalo 80%: q10–q90)")
    table.add_column("Métrica", style="bold")
    for step in range(1, res["horizon"] + 1):
        table.add_column(f"Jogo +{step}", justify="right")
    for metric, steps in res["forecasts"].items():
        cells = [f"{s['q50']:.1f}% [{s['q10']:.1f}–{s['q90']:.1f}]" for s in steps]
        table.add_row(metric.upper(), *cells)
    console.print(table)


def display_chronos_matchup(
    team_a_query: str,
    team_b_query: str,
    season: Optional[str] = None,
    cross_season: bool = False,
) -> None:
    """Render a Rich summary for a Chronos-2 pre-match matchup forecast."""
    res = predict_matchup_chronos(
        team_a_query,
        team_b_query,
        season=season,
        cross_season=cross_season,
    )
    if not res:
        console.print("[red]Histórico insuficiente ou equipes de coortes diferentes para Chronos-2.[/red]")
        return
    console.print(
        Panel(
            f"[bold]{res['team_a']} × {res['team_b']}[/bold] · Chronos-2 Local ({res['metric_class']})\n"
            f"Probabilidades: {res['probabilities']} | Favorito: [green]{res['favorite']}[/green]"
        )
    )
    table = Table(title="KPIs projetados para o próximo jogo (q50 [q10–q90])")
    table.add_column("KPI", style="bold")
    table.add_column(res["team_a"], justify="right")
    table.add_column(res["team_b"], justify="right")
    for k in DEFAULT_METRICS:
        pa = res["projected_kpis"][res["team_a"]].get(k)
        pb = res["projected_kpis"][res["team_b"]].get(k)
        ca = f"{pa['q50']:.1f}% [{pa['q10']:.1f}–{pa['q90']:.1f}]" if pa else "—"
        cb = f"{pb['q50']:.1f}% [{pb['q10']:.1f}–{pb['q90']:.1f}]" if pb else "—"
        table.add_row(k.upper(), ca, cb)
    console.print(table)


def display_chronos_evaluation(
    season: Optional[str] = None,
    competition: Optional[str] = None,
    gender: Optional[str] = None,
    record_to_db: bool = False,
) -> None:
    """Run and display walk-forward Chronos-2 evaluation."""
    res = evaluate_chronos_walk_forward(
        season=season,
        competition=competition,
        gender=gender,
        record_to_db=record_to_db,
    )
    console.print(Panel(f"Avaliação Walk-Forward · Chronos-2 Local ({res['model_id']})"))
    table = Table(title="Acurácia por KPI (1 passo à frente)")
    table.add_column("KPI", style="bold")
    table.add_column("Amostras", justify="right")
    table.add_column("MAE", justify="right")
    table.add_column("RMSE", justify="right")
    table.add_column("Cobertura 80%", justify="right")
    for k, stats in res["kpi_evaluation"].items():
        table.add_row(
            k.upper(),
            str(stats["n_forecasts"]),
            f"{stats['mae']:.2f}" if stats["mae"] is not None else "—",
            f"{stats['rmse']:.2f}" if stats["rmse"] is not None else "—",
            f"{stats['coverage_80_pct']:.1f}%" if stats["coverage_80_pct"] is not None else "—",
        )
    console.print(table)
    me = res["matchup_evaluation"]
    console.print(
        f"Confrontos ({me['total_matches']} jogos): Acurácia={me['accuracy_pct']} | "
        f"Brier={me['brier_score']} | Log-Loss={me['log_loss']} | ECE={me['calibration_error']}"
    )
