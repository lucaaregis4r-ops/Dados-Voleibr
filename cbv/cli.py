"""Command-line interface for CBV Volley Data."""

from typing import Optional, List
import typer
from rich.console import Console

app = typer.Typer(
    name="cbv",
    help="CBV Volley Data — Coleta, processamento e análise de dados de voleibol da CBV.",
    add_completion=False,
)
console = Console()


@app.callback(invoke_without_command=True)
def main(
    ctx: typer.Context,
    menu: bool = typer.Option(False, "--menu", "-m", help="Abre o menu interativo no terminal em vez da aplicação web"),
):
    """CBV Volley Data CLI — Inicia a aplicação web unificada por padrão."""
    if ctx.invoked_subcommand is None:
        if menu:
            from cbv.menu import run_interactive_menu
            run_interactive_menu()
        else:
            from cbv.server import start_app
            start_app()


@app.command("app")
def app_cmd(
    host: str = typer.Option("127.0.0.1", "--host", "-h", help="Host do servidor web"),
    port: int = typer.Option(8000, "--port", "-p", help="Porta HTTP inicial"),
    open_browser: bool = typer.Option(True, "--open/--no-open", help="Abre automaticamente no navegador padrão"),
):
    """Inicia a aplicação web unificada da Comissão Técnica (painel + sincronizador + previsões)."""
    from cbv.server import start_app
    start_app(host=host, port=port, open_browser=open_browser)


@app.command("menu")
def menu_cmd():
    """Abre o menu interativo no terminal para execução das rotinas da CT."""
    from cbv.menu import run_interactive_menu
    run_interactive_menu()


@app.command("scrape-game")
def scrape_game_cmd(
    game_id: int = typer.Argument(..., help="ID numérico da partida na CBV (ex: 2590834)"),
    force: bool = typer.Option(False, "--force", "-f", help="Força novo download mesmo se já existir em cache"),
):
    """Raspa e baixa relatório da partida."""
    from cbv.scraper.downloader import process_single_game

    process_single_game(game_id, force=force)


@app.command("scrape-competition")
def scrape_competition_cmd(
    competition: str = typer.Option("cbs", "--competition", help="Código da competição (ex: cbs)"),
    category: str = typer.Option("sub18", "--category", help="Categoria (ex: sub18)"),
    gender: str = typer.Option("masculino", "--gender", help="Gênero (masculino/feminino)"),
    division: str = typer.Option("especial", "--division", help="Divisão (ex: especial)"),
    season: int = typer.Option(2026, "--season", help="Ano da temporada"),
    limit: Optional[int] = typer.Option(None, "--limit", "-l", help="Limite máximo de partidas para processar"),
    force: bool = typer.Option(False, "--force", "-f", help="Força reprocessamento"),
    url: Optional[str] = typer.Option(None, "--url", "-u", help="URL direta da competição na CBV (ex: https://cbv.com.br/volei-de-quadra/cbs/2026/feminino/sub-18-especial)"),
):
    """Raspa todos os jogos de uma competição (via filtros ou URL direta)."""
    from cbv.scraper.competition import scrape_competition

    scrape_competition(
        competition=competition,
        category=category,
        gender=gender,
        division=division,
        season=season,
        force=force,
        limit=limit,
        url=url,
    )


@app.command("scrape-url")
def scrape_url_cmd(
    url: str = typer.Argument(..., help="URL completa da página da competição na CBV (ex: https://cbv.com.br/volei-de-quadra/cbs/2026/feminino/sub-18-especial)"),
    force: bool = typer.Option(False, "--force", "-f", help="Força novo download mesmo se já existir no banco"),
    limit: Optional[int] = typer.Option(None, "--limit", "-l", help="Limite máximo de partidas para processar"),
):
    """Raspa e processa uma competição diretamente a partir de sua URL pública na CBV."""
    from cbv.scraper.competition import scrape_competition

    scrape_competition(url=url, force=force, limit=limit)


@app.command("scrape-superliga")
def scrape_superliga_cmd(
    editions: Optional[List[str]] = typer.Option(
        None,
        "--edition",
        "-e",
        help="Edições a raspar (ex: 2025-2026_masculina, 2025-2026_feminina, 2024-2025_masculina, 2024-2025_feminina, atual_feminina)",
    ),
    limit: Optional[int] = typer.Option(None, "--limit", "-l", help="Limite máximo de partidas por edição"),
    workers: int = typer.Option(6, "--workers", "-w", help="Threads de download/processamento simultâneo"),
    force: bool = typer.Option(False, "--force", "-f", help="Força novo download mesmo se já existir no banco"),
):
    """Raspa todas as edições oficiais da Superliga Masculina e Feminina (Súmulas e Relatórios VolleyStation)."""
    from cbv.scraper.superliga import scrape_all_superliga_editions

    scrape_all_superliga_editions(editions=editions, limit=limit, workers=workers, force=force)


@app.command("rankings")
def rankings_cmd(
    competition: str = typer.Option("CBS SUB-18 MASCULINO", "--competition", "-c", help="Título da competição"),
    min_attack: int = typer.Option(10, "--min-attack", help="Mínimo de tentativas de ataque para ranking"),
    min_serve: int = typer.Option(10, "--min-serve", help="Mínimo de saques para ranking"),
):
    """Exibe rankings estatísticos consolidados."""
    from cbv.analysis.rankings import display_rankings

    display_rankings(
        competition_title=competition,
        min_attack_attempts=min_attack,
        min_serve_attempts=min_serve,
    )


@app.command("match-tactics")
def match_tactics_cmd(
    match_id: int = typer.Argument(..., help="ID numérico da partida (ex: 2590834)"),
):
    """Exibe relatório tático detalhado de uma partida (Side-out, Break point, K1/K2, Rotações P1-P6)."""
    from cbv.analysis.tactics import display_match_tactics

    display_match_tactics(match_id)


@app.command("competition-tactics")
def competition_tactics_cmd():
    """Exibe inteligência tática consolidada de toda a competição (SO/BP, K1/K2, Matriz P1-P6, Alvos de Saque, Carga Ofensiva)."""
    from cbv.analysis.tactics import display_competition_tactics

    display_competition_tactics()


@app.command("team-tactics")
def team_tactics_cmd(
    team: str = typer.Argument(..., help="Nome ou sigla da equipe (ex: 'SÃO PAULO', 'PARANÁ', 'MINAS')"),
):
    """Exibe dossiê tático e relatório de scouting completo de uma equipe."""
    from cbv.analysis.tactics import display_team_tactics

    display_team_tactics(team)


@app.command("compare")
def compare_cmd(
    team_a: str = typer.Argument(..., help="Primeira equipe do confronto"),
    team_b: str = typer.Argument(..., help="Segunda equipe do confronto"),
):
    """Gera relatório de confronto tático direto (Head-to-Head Matchup Scouting)."""
    from cbv.analysis.tactics import display_head_to_head_tactics

    display_head_to_head_tactics(team_a, team_b)


@app.command("predict")
def predict_cmd(
    team_a: str = typer.Argument(..., help="Primeira equipe do confronto"),
    team_b: str = typer.Argument(..., help="Segunda equipe do confronto"),
    model: str = typer.Option("logistic", "--model", "-m", help="Modelo: 'logistic' (baseline) ou 'chronos2' (local)"),
    season: Optional[str] = typer.Option(None, "--season", "-s", help="Temporada específica (ex: 2025-2026)"),
    cross_season: bool = typer.Option(False, "--cross-season", help="Usa histórico entre temporadas (apenas chronos2)"),
):
    """Gera previsão tática probabilística e diretrizes pré-jogo para a Comissão Técnica."""
    if model.casefold() in ("chronos2", "chronos-2", "chronos"):
        from cbv.analysis.chronos_forecast import display_chronos_matchup

        display_chronos_matchup(team_a, team_b, season=season, cross_season=cross_season)
        return

    from cbv.analysis.predictions import display_match_prediction

    display_match_prediction(team_a, team_b)


@app.command("chronos-forecast")
def chronos_forecast_cmd(
    team: str = typer.Argument(..., help="Nome ou sigla da equipe"),
    horizon: int = typer.Option(3, "--horizon", "-n", min=1, max=10, help="Número de próximos jogos a prever"),
    season: Optional[str] = typer.Option(None, "--season", "-s", help="Temporada específica (ex: 2025-2026)"),
    cross_season: bool = typer.Option(False, "--cross-season", help="Usa histórico completo entre temporadas"),
):
    """Prevê tendência dos próximos jogos de uma equipe (SO%, BP%, Eficiência) rodando Chronos-2 localmente."""
    from cbv.analysis.chronos_forecast import display_chronos_team_forecast

    display_chronos_team_forecast(team, horizon=horizon, season=season, cross_season=cross_season)


@app.command("chronos-eval")
def chronos_eval_cmd(
    season: Optional[str] = typer.Option(None, "--season", "-s", help="Filtrar por temporada"),
    competition: Optional[str] = typer.Option(None, "--competition", "-c", help="Filtrar por competição"),
    gender: Optional[str] = typer.Option(None, "--gender", "-g", help="Filtrar por gênero"),
    record: bool = typer.Option(False, "--record", help="Registrar execução na tabela model_runs do DuckDB"),
):
    """Executa backtest walk-forward do Chronos-2 local nos dados históricos do DuckDB."""
    from cbv.analysis.chronos_forecast import display_chronos_evaluation

    display_chronos_evaluation(season=season, competition=competition, gender=gender, record_to_db=record)


@app.command("sync")
def sync_cmd(
    competition: str = typer.Option("cbs", "--competition", "-c", help="Nome da competição (cbs)"),
    category: str = typer.Option("sub18", "--category", help="Categoria (sub18, sub16, sub19, etc.)"),
    gender: str = typer.Option("feminino", "--gender", "-g", help="Gênero (feminino ou masculino)"),
    division: str = typer.Option("especial", "--division", "-d", help="Divisão (especial, primeira-divisao)"),
    season: int = typer.Option(2026, "--season", "-s", help="Ano da temporada"),
    url: Optional[str] = typer.Option(None, "--url", "-u", help="URL direta da competição no portal da CBV"),
    open_browser: bool = typer.Option(True, "--open/--no-open", help="Abre o dashboard atualizado no navegador"),
):
    """Sincroniza os jogos do dia da CBV, atualiza o DuckDB, regenera o dashboard e exporta o Boletim para a CT."""
    from cbv.scraper.sync import run_daily_sync

    run_daily_sync(
        competition=competition,
        category=category,
        gender=gender,
        division=division,
        season=season,
        open_browser=open_browser,
        url=url,
    )


@app.command("setter-distribution")
def setter_distribution_cmd(
    team: str = typer.Argument(..., help="Nome ou sigla da equipe (ex: 'SÃO PAULO', 'PARANÁ', 'MINAS')"),
    rotation: Optional[str] = typer.Option(None, "--rotation", "-r", help="Rotação específica da levantadora (P1, P2, P3, P4, P5, P6)"),
    pass_quality: Optional[str] = typer.Option(None, "--pass", "-p", help="Qualidade do passe: 'positive' (+#), 'negative' (-!) ou 'transition' (K2)"),
):
    """Prevê acionamento probabilístico de atletas por qualidade de passe e rotação P1-P6."""
    from cbv.analysis.setter_distribution import display_setter_distribution

    display_setter_distribution(team, rotation=rotation, pass_quality=pass_quality)


@app.command("model-accuracy")
def model_accuracy_cmd():
    """Exibe avaliação empírica de acurácia, Brier score e calibração das previsões."""
    from cbv.analysis.predictions import display_model_evaluation

    display_model_evaluation()


@app.command("dashboard")
def dashboard_cmd(
    open_browser: bool = typer.Option(True, "--open/--no-open", help="Abre o dashboard automaticamente no navegador"),
):
    """Compila dados e gera o Dashboard HTML interativo com visão de scouting completa."""
    import webbrowser
    from cbv.export.html_dashboard import export_dashboard_html

    html_path = export_dashboard_html()
    if open_browser:
        console.print(f"[dim]Abrindo no navegador: {html_path.resolve()}[/dim]")
        webbrowser.open(html_path.resolve().as_uri())


export_app = typer.Typer(help="Exporta dados do banco e rankings para arquivos externos.")
app.add_typer(export_app, name="export")


@export_app.command("html")
def export_html_cmd():
    """Exporta o Dashboard HTML interativo e independente."""
    from cbv.export.html_dashboard import export_dashboard_html

    export_dashboard_html()


@export_app.command("csv")
def export_csv_cmd():
    """Exporta todas as tabelas e rankings para arquivos CSV."""
    from cbv.export.csv_export import export_all_to_csv

    export_all_to_csv()


@export_app.command("json")
def export_json_cmd():
    """Exporta dados e rankings consolidados para arquivos JSON."""
    from cbv.export.json_export import export_all_to_json

    export_all_to_json()


@app.command("retry-failed")
def retry_failed_cmd():
    """Tenta novamente partidas registradas no data/failed_games.json."""
    from cbv.scraper.competition import load_failed_games, save_failed_games
    from cbv.scraper.downloader import process_single_game

    failed = load_failed_games()
    if not failed:
        console.print("[green]Nenhuma partida com falha pendente no histórico.[/green]")
        return

    console.print(f"[bold]Reprocessando {len(failed)} partida(s) com falha prévia...[/bold]\n")
    still_failed = []
    for item in failed:
        mid = item["match_id"]
        try:
            process_single_game(mid, force=True)
            console.print(f"[green]✓ Partida {mid} reprocessada com sucesso![/green]\n")
        except Exception as e:
            console.print(f"[red]✗ Partida {mid} continuou falhando: {e}[/red]\n")
            still_failed.append({"match_id": mid, "reason": str(e)})

    save_failed_games(still_failed)
    console.print(f"[dim]Concluído: {len(failed) - len(still_failed)} recuperadas, {len(still_failed)} pendentes.[/dim]")




if __name__ == "__main__":
    app()
