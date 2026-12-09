"""Opponent-contextual recent team form for descriptive forecast context."""
from collections import defaultdict
from datetime import date, datetime
import math


WINDOW_MATCHES = 5
MINIMUM_COVERED_MATCHES = 3
MINIMUM_PHASE_RALLIES = 50


def _day(value):
    if value is None:
        return None
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    return str(value)[:10]


def _finite(value):
    return isinstance(value, (int, float)) and math.isfinite(value)


def _phase_for_team(row, side, phase):
    if row.get('serving_side') not in ('home', 'away'):
        return False
    serving = row.get('serving_side') == side
    return (phase == 'bp' and serving) or (phase == 'so' and not serving)


def _phase_summary(team, phase, match_ids, matches_by_id, rally_rows):
    observed_wins = observed_n = 0
    matched_observed_wins = 0
    expected_sum = expected_n = 0
    expected_match_ids = set()

    for row in rally_rows:
        match_id = row.get('match_id')
        if match_id not in match_ids:
            continue
        side = 'home' if row.get('home_team') == team else 'away' if row.get('away_team') == team else None
        if not side or not _phase_for_team(row, side, phase):
            continue
        if row.get('winner_side') not in ('home', 'away'):
            continue
        won = row.get('winner_side') == side
        observed_n += 1
        observed_wins += int(won)

        expected_home = row.get('expected_home')
        match = matches_by_id.get(match_id) or {}
        match_day = _day(match.get('date'))
        trained_through = _day(row.get('trained_through'))
        if not _finite(expected_home) or not match_day or not trained_through or trained_through >= match_day:
            continue
        expected_own = expected_home if side == 'home' else 1 - expected_home
        if expected_own < 0 or expected_own > 1:
            continue
        expected_sum += expected_own
        expected_n += 1
        matched_observed_wins += int(won)
        expected_match_ids.add(match_id)

    observed = 100 * matched_observed_wins / expected_n if expected_n else None
    observed_raw = 100 * observed_wins / observed_n if observed_n else None
    expected = 100 * expected_sum / expected_n if expected_n else None
    delta = observed - expected if observed is not None and expected is not None else None
    eligible = (expected_n >= MINIMUM_PHASE_RALLIES
                and len(expected_match_ids) >= MINIMUM_COVERED_MATCHES
                and delta is not None)
    if not observed_n:
        status, reason = 'UNAVAILABLE', 'SEM_RALLIES_RECONSTRUIDOS_NA_FASE'
    elif not expected_n:
        status, reason = 'NO_EXPECTATION', 'SEM_HISTORICO_PREVIO_SUFICIENTE'
    elif eligible:
        status, reason = 'ELIGIBLE', None
    else:
        status, reason = 'INSUFFICIENT_SAMPLE', 'AMOSTRA_AJUSTADA_INSUFICIENTE'

    return {
        'phase': phase,
        'observed': round(observed, 2) if observed is not None else None,
        'observed_raw': round(observed_raw, 2) if observed_raw is not None else None,
        'expected': round(expected, 2) if expected is not None else None,
        'delta_pp': round(delta, 2) if eligible else None,
        'n': expected_n if expected_n else observed_n,
        'reconstructed_n': observed_n,
        'expected_n': expected_n,
        'covered_matches': len(expected_match_ids),
        'minimum': {
            'covered_matches': MINIMUM_COVERED_MATCHES,
            'rallies': MINIMUM_PHASE_RALLIES,
        },
        'status': status,
        'reason': reason,
        'metric_class': 'EXPERIMENTAL',
        'source': 'RALLIES_RECONSTRUCTED + PRIOR_ONLY_RALLY_MODEL',
    }


def _attack_efficiency(team, match_ids, team_rows, matches_by_id):
    by_match = {}
    for row in team_rows:
        if row.get('team') == team and row.get('match_id') in match_ids:
            by_match[row['match_id']] = row

    valid = []
    for match_id in match_ids:
        row = by_match.get(match_id)
        if not row:
            continue
        attempts = row.get('attack_attempts')
        points = row.get('attack_points')
        errors = row.get('attack_errors')
        blocked = row.get('attack_blocked')
        if not (_finite(attempts) and attempts > 0 and _finite(points)
                and _finite(errors) and _finite(blocked)):
            continue
        valid.append((match_id, attempts, points - errors - blocked))

    attempts = sum(item[1] for item in valid)
    numerator = sum(item[2] for item in valid)
    value = 100 * numerator / attempts if attempts else None
    games = []
    for match_id, n, points in valid:
        match = matches_by_id.get(match_id) or {}
        games.append({
            'match_id': match_id,
            'date': _day(match.get('date')),
            'attempts': n,
            'value': round(100 * points / n, 2),
        })
    return {
        'observed': round(value, 2) if value is not None else None,
        'numerator': numerator if attempts else None,
        'attempts': attempts if attempts else None,
        'covered_matches': len(valid),
        'games': games,
        'status': 'OBSERVED' if attempts else 'UNAVAILABLE',
        'source': 'MATCH_REPORT',
        'adjusted_for_opponent': False,
    }


def build_team_momentum(matches, team_rows, rally_rows):
    """Return latest-five opponent-context summaries keyed by team name.

    The `expected_home` values must carry a `trained_through` day before the
    match date. A missing prior prediction remains missing; no composite score
    or win-probability adjustment is calculated here.
    """
    valid_matches = [match for match in matches if match.get('validation_status') == 'VALID']
    matches_by_id = {match.get('match_id'): match for match in valid_matches}
    match_ids_by_team = defaultdict(list)
    for match in valid_matches:
        if not match.get('date'):
            continue
        for team in (match.get('home_team'), match.get('away_team')):
            if team:
                match_ids_by_team[team].append(match['match_id'])

    summaries = {}
    for team, team_match_ids in match_ids_by_team.items():
        ordered = sorted(team_match_ids, key=lambda mid: (_day(matches_by_id[mid].get('date')) or '', mid))
        selected = ordered[-WINDOW_MATCHES:]
        selected_ids = set(selected)
        selected_matches = []
        for match_id in selected:
            match = matches_by_id[match_id]
            opponent = match.get('away_team') if match.get('home_team') == team else match.get('home_team')
            selected_matches.append({
                'match_id': match_id,
                'date': _day(match.get('date')),
                'opponent': opponent,
            })

        summaries[team] = {
            'team': team,
            'window_size': WINDOW_MATCHES,
            'matches_in_window': len(selected),
            'matches': selected_matches,
            'so': _phase_summary(team, 'so', selected_ids, matches_by_id, rally_rows),
            'bp': _phase_summary(team, 'bp', selected_ids, matches_by_id, rally_rows),
            'attack_efficiency': _attack_efficiency(team, selected_ids, team_rows, matches_by_id),
            'status': 'EXPERIMENTAL_CONTEXT',
            'affects_win_probability': False,
        }
    return summaries
