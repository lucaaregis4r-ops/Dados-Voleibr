"""FastAPI backend server for the CBV Volley Data web application."""

import sys
import webbrowser
import threading
import time
from pathlib import Path
from typing import Optional, Dict, Any
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel
import uvicorn

from cbv.config import BASE_DIR, logger
from cbv.database.repository import default_repo
from cbv.export.html_dashboard import generate_dashboard_data, build_dashboard_html
from cbv.scraper.sync import run_daily_sync
from cbv.analysis.predictions import predict_matchup, evaluate_prediction_model
from cbv.analysis.presumed_activation_query import compute_presumed_activation
from cbv.export.csv_export import export_all_to_csv
from cbv.export.json_export import export_all_to_json
from cbv.export.html_dashboard import export_dashboard_html

app = FastAPI(
    title="Vôlei BR — Dados & scouting",
    description="Projeto independente • dados públicos disponibilizados pela CBV",
    version="2.0.0",
)

EXPORTS_DIR = BASE_DIR / "exports"


class SyncPayload(BaseModel):
    url: Optional[str] = None
    force: bool = False


@app.get("/api/competitions")
def api_competitions():
    """Returns available competitions, categories, genders and match counts."""
    try:
        with default_repo.get_connection() as conn:
            comps = conn.execute("""
                SELECT 
                    competition, 
                    category, 
                    gender, 
                    COUNT(*) as match_count,
                    MIN(date) as start_date, 
                    MAX(date) as end_date
                FROM matches
                GROUP BY 1, 2, 3
                ORDER BY match_count DESC
            """).fetchdf().to_dict(orient="records")
            for c in comps:
                if hasattr(c.get("start_date"), "isoformat"):
                    c["start_date"] = c["start_date"].isoformat()
                if hasattr(c.get("end_date"), "isoformat"):
                    c["end_date"] = c["end_date"].isoformat()
                gen = c.get("gender")
                c_name = c.get("competition")
                key = f"{c_name}_{gen}".upper() if gen else str(c_name).upper()
                c["key"] = key
                c["label"] = f"{c_name} {c.get('category') or ''} ({gen or ''})".strip().upper()
        return {"competitions": comps}
    except Exception as e:
        logger.error(f"Error fetching competitions: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/data")
def get_all_data(competition: Optional[str] = None):
    """Returns the consolidated competition, tactical and predictive dataset."""
    try:
        data = generate_dashboard_data(competition=competition)
        return JSONResponse(content=data)
    except Exception as e:
        logger.error(f"Error fetching dashboard data: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/sync")
def trigger_sync(payload: SyncPayload):
    """Executes daily sync pipeline by URL or competition filters, updating DuckDB and bulletin."""
    try:
        res = run_daily_sync(url=payload.url, open_browser=False)
        txt_path = EXPORTS_DIR / "boletim_ct_diario.txt"
        bulletin_txt = txt_path.read_text(encoding="utf-8") if txt_path.exists() else ""
        return {
            "status": "success",
            "competition": res.get("competition"),
            "new_matches": res.get("new_matches", 0),
            "total_matches": res.get("total_matches", 0),
            "bulletin_txt": bulletin_txt,
            "message": f"Sincronização concluída com sucesso! {res.get('new_matches', 0)} novos jogos ingeridos.",
        }
    except Exception as e:
        logger.error(f"Sync error: {e}")
        raise HTTPException(status_code=500, detail=f"Erro ao sincronizar: {e}")


@app.get("/api/predict")
def api_predict(
    team_a: str = Query(...),
    team_b: str = Query(...),
    model: str = Query("logistic"),
    season: Optional[str] = Query(None),
    cross_season: bool = Query(False),
):
    """Computes match prediction and precision metrics between two teams."""
    if model.casefold() in ("chronos2", "chronos-2", "chronos"):
        from cbv.analysis.chronos_forecast import predict_matchup_chronos

        pred = predict_matchup_chronos(team_a, team_b, season=season, cross_season=cross_season)
    else:
        pred = predict_matchup(team_a, team_b, season=season)
    if not pred:
        raise HTTPException(status_code=404, detail="Não foi possível calcular previsão para as equipes informadas.")
    return pred


@app.get("/api/chronos/forecast")
def api_chronos_forecast(
    team: str = Query(...),
    horizon: int = Query(3, ge=1, le=10),
    season: Optional[str] = Query(None),
    cross_season: bool = Query(False),
):
    """Forecasts next-match KPIs (so, bp, eff) for a team using local Chronos-2."""
    from cbv.analysis.chronos_forecast import forecast_team_series

    res = forecast_team_series(team, horizon=horizon, season=season, cross_season=cross_season)
    if not res:
        raise HTTPException(status_code=404, detail=f"Histórico insuficiente ou equipe '{team}' não encontrada.")
    return res


@app.get("/api/chronos/evaluate")
def api_chronos_evaluate(
    season: Optional[str] = Query(None),
    competition: Optional[str] = Query(None),
    gender: Optional[str] = Query(None),
):
    """Runs walk-forward evaluation of local Chronos-2 on stored historical matches."""
    from cbv.analysis.chronos_forecast import evaluate_chronos_walk_forward

    res = evaluate_chronos_walk_forward(season=season, competition=competition, gender=gender)
    return {k: v for k, v in res.items() if k != "predictions"}


@app.get("/api/simulated-fixtures")
def api_simulated_fixtures(competition: Optional[str] = None):
    """Forecast actual stored fixtures, using only their exact cohort model."""
    data = generate_dashboard_data(competition=competition)
    simulations = []
    for cohort in data['cohorts']:
        for fixture in cohort['upcoming']:
            a, b = fixture['home_team'], fixture['away_team']
            matchup = next((m for m in cohort['model_matchups'] if {m['team_a'],m['team_b']} == {a,b}), None)
            if matchup:
                p = matchup['probability_a'] if matchup['team_a'] == a else 1-matchup['probability_a']
                simulations.append(dict(fixture=fixture, prediction=dict(metric_class='MODELADO', probabilities={a:round(100*p,1),b:round(100*(1-p),1)}, validation=cohort['evaluation'])))
    return dict(total_fixtures=len(simulations), simulations=simulations)


@app.get("/experimental", response_class=HTMLResponse)
def experimental():
    return """<!DOCTYPE html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vôlei BR · Experimental</title><body style="background:#F7F7F5;color:#171717;font:14px/1.5 Inter,Arial,sans-serif;max-width:800px;margin:48px auto;padding:18px"><a href="/">Voltar ao scouting</a><p>MODELO · EXPERIMENTAL</p><h1>Acionamento ofensivo presumido</h1><p>Estimativa baseada em ataques agregados, exposição por rotação e formações reconstruídas. Não representa frequência observada de levantamentos.</p><p>O efeito de K1+/K1−/K2 é aprendido por uma mistura ecológica regularizada por prior Bayesiano; quando a variação entre partidas é insuficiente, o modelo volta ao prior de rotação/formação em vez de inventar um efeito.</p><p>Para inspeção técnica, consulte <a href="/docs#/default/api_setter_distribution_api_setter_distribution_get">a API experimental</a>.</p></body></html>"""


@app.get("/api/setter-distribution")
def api_setter_distribution(
    team: str = Query(...),
    rotation: str = Query("P1"),
    pass_quality: str = Query("positive"),
    season: Optional[str] = Query(None),
    competition: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    gender: Optional[str] = Query(None),
):
    """Returns the experimental presumed activation for one rotation and pass phase."""
    try:
        dist = compute_presumed_activation(
            team,
            rotation=rotation,
            pass_quality=pass_quality,
            season=season,
            competition=competition,
            category=category,
            gender=gender,
        )
    except ValueError as e:
        raise HTTPException(status_code=422, detail=str(e))
    if not dist:
        raise HTTPException(status_code=404, detail=f"Equipe '{team}' não encontrada ou sem exposição reconciliada suficiente.")
    return dist


@app.get("/api/model-evaluation")
def api_model_evaluation():
    """Returns backtesting and calibration results for the match prediction model."""
    return evaluate_prediction_model()


@app.get("/api/bulletin")
def api_bulletin():
    """Returns the latest CT bulletin in text format for WhatsApp sharing."""
    txt_path = EXPORTS_DIR / "boletim_ct_diario.txt"
    if not txt_path.exists():
        return {"bulletin": "", "exists": False}
    return {"bulletin": txt_path.read_text(encoding="utf-8"), "exists": True}


@app.post("/api/export-all")
def api_export_all():
    """Exports all data to CSV, JSON, and standalone HTML files."""
    try:
        export_all_to_csv()
        export_all_to_json()
        html_p = export_dashboard_html()
        return {
            "status": "success",
            "message": "Arquivos CSV, JSON e Dashboard HTML exportados para a pasta exports/",
            "dashboard_path": str(html_p.resolve()),
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/", response_class=HTMLResponse)
def index_page():
    """Serves the unified modern web application interface."""
    data = generate_dashboard_data()
    return build_dashboard_html(data)


def start_app(host: str = "127.0.0.1", port: int = 8000, open_browser: bool = True):
    """Launches the unified web server and opens the browser."""
    import socket
    for p in range(port, port + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            if s.connect_ex((host, p)) != 0:
                port = p
                break

    url = f"http://{host}:{port}"
    print("\n" + "=" * 65)
    print(f"🏐 CBV VOLLEY DATA — APLICAÇÃO WEB DA COMISSÃO TÉCNICA")
    print(f"🚀 Servidor iniciado em: {url}")
    print(f"💡 Pressione CTRL+C no terminal para encerrar a aplicação")
    print("=" * 65 + "\n")

    if open_browser:
        def _open():
            time.sleep(1.0)
            webbrowser.open(url)
        threading.Thread(target=_open, daemon=True).start()

    uvicorn.run(app, host=host, port=port, log_level="warning")


if __name__ == "__main__":
    start_app()
