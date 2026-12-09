"""Per-match athlete profiles built from Match Report and reliable lineups.

On-court values are descriptive scoreboard deltas during rallies whose lineup
has six reconstructed jerseys and six uniquely resolved athlete identities.
"""
from collections import defaultdict
from datetime import date, datetime
import math


MINIMUM_SAMPLES = {
    'points_per_game': ('games', 3),
    'kill': ('attack_attempts', 20),
    'eff': ('attack_attempts', 20),
    'plus_minus_per_100': ('eligible_rallies', 100),
}


def _jersey(value):
    if value is None:
        return None
    try:
        number = float(value)
        if not math.isfinite(number):
            return None
        return str(int(number)) if number.is_integer() else str(number)
    except (TypeError, ValueError):
        return str(value).strip() or None


def _date_text(value):
    if value is None:
        return None
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    return str(value)[:10]


def _sum_known(rows, field):
    values = [row.get(field) for row in rows if row.get(field) is not None]
    return sum(values) if values else None


def _score_deltas(row):
    fields = ('score_home_before', 'score_away_before', 'score_home_after', 'score_away_after')
    if any(row.get(field) is None for field in fields):
        return None
    home = row['score_home_after'] - row['score_home_before']
    away = row['score_away_after'] - row['score_away_before']
    if home < 0 or away < 0 or home + away <= 0:
        return None
    return home, away


def _resolved_lineup(row, side, roster_names):
    """Return (jerseys, names) only for a unique, fully resolved lineup."""
    if row.get(f'{side}_lineup_confidence') != 'RECONSTRUCTED_HIGH':
        return None
    jerseys = row.get(f'{side}_lineup')
    names = row.get(f'{side}_lineup_names')
    if not isinstance(jerseys, (list, tuple)) or not isinstance(names, (list, tuple)):
        return None
    if len(jerseys) != 6 or len(names) != 6:
        return None
    normalized = [_jersey(value) for value in jerseys]
    resolved = [str(value).strip() if value is not None else '' for value in names]
    if not all(normalized) or len(set(normalized)) != 6:
        return None
    if not all(resolved) or len(set(resolved)) != 6:
        return None
    for jersey, name in zip(normalized, resolved):
        if roster_names.get(jersey) != {name}:
            return None
    return normalized, resolved


def _metric_value(athlete, key):
    metric = (athlete.get('metrics') or {}).get(key) or {}
    value = metric.get('value')
    if isinstance(value, (int, float)) and math.isfinite(value):
        return float(value)
    return None


def _place(value, peers):
    if value is None:
        return None
    return 1 + sum(peer_value > value for peer_value in peers)


def _rank_record(value, sample_size, metric_key, team_peers, cohort_peers):
    sample_name, minimum = MINIMUM_SAMPLES[metric_key]
    sample = {sample_name: sample_size}
    eligible = sample_size >= minimum and value is not None

    def scope_record(peers):
        values = [peer['values'][metric_key] for peer in peers
                  if peer['samples'][metric_key] >= minimum
                  and peer['values'][metric_key] is not None]
        return {
            'rank': _place(value, values) if eligible else None,
            'eligible': len(values),
            'status': 'RANKED' if eligible else 'INSUFFICIENT_SAMPLE' if value is not None else 'NO_DATA',
        }

    return {
        'value': round(value, 3) if value is not None else None,
        'sample': sample,
        'minimum': {sample_name: minimum},
        'team': scope_record(team_peers),
        'cohort': scope_record(cohort_peers),
    }


def build_player_impact(matches, player_rows, rally_rows, teams):
    """Build cohort athlete match histories, on-court summaries, and rankings.

    The returned mapping is keyed by team and Match Report player name, matching
    the existing cohort athlete records. It does not mutate any input data.
    """
    matches_by_id = {match.get('match_id'): match for match in matches}
    rows_by_player_match = defaultdict(list)
    roster_names = defaultdict(lambda: defaultdict(set))
    jersey_by_player_match = defaultdict(set)

    for row in player_rows:
        match_id = row.get('match_id')
        team = row.get('team')
        name = str(row.get('player_name') or '').strip()
        if match_id not in matches_by_id or not team or not name:
            continue
        rows_by_player_match[(match_id, team, name)].append(row)
        jersey = _jersey(row.get('player_number'))
        if jersey:
            roster_names[(match_id, team)][jersey].add(name)
            jersey_by_player_match[(match_id, team, name)].add(jersey)

    rallies_by_match = defaultdict(list)
    for row in rally_rows:
        if row.get('match_id') in matches_by_id:
            rallies_by_match[row.get('match_id')].append(row)

    team_match_coverage = defaultdict(lambda: {'total': 0, 'reliable': 0})
    player_match_impact = defaultdict(lambda: {
        'eligible_rallies': 0,
        'points_for': 0,
        'points_against': 0,
    })

    for rally in rally_rows:
        match_id = rally.get('match_id')
        match = matches_by_id.get(match_id)
        if not match:
            continue
        deltas = _score_deltas(rally)
        for side, team_key, points_key, against_key in (
            ('home', 'home_team', 0, 1), ('away', 'away_team', 1, 0)
        ):
            team = rally.get(team_key) or match.get(team_key)
            if not team:
                continue
            state = team_match_coverage[(match_id, team)]
            state['total'] += 1
            if deltas is None:
                continue
            resolved = _resolved_lineup(
                rally, side, roster_names.get((match_id, team), {})
            )
            if resolved is None:
                continue
            state['reliable'] += 1
            jerseys, names = resolved
            for jersey, name in zip(jerseys, names):
                player_key = (match_id, team, name)
                if player_key not in rows_by_player_match:
                    continue
                if jersey not in jersey_by_player_match.get(player_key, set()):
                    continue
                # A jersey can identify this player only if the Match Report has
                # exactly one player identity for that match/team/jersey.
                candidates = roster_names[(match_id, team)].get(jersey, set())
                if candidates != {name}:
                    continue
                impact = player_match_impact[(match_id, team, name)]
                impact['eligible_rallies'] += 1
                impact['points_for'] += deltas[points_key]
                impact['points_against'] += deltas[against_key]

    profiles = defaultdict(dict)
    for (match_id, team, name), rows in rows_by_player_match.items():
        match = matches_by_id[match_id]
        home_team, away_team = match.get('home_team'), match.get('away_team')
        opponent = away_team if team == home_team else home_team if team == away_team else None
        stats = {field: _sum_known(rows, field) for field in (
            'points_total', 'attack_attempts', 'attack_points', 'attack_errors',
            'attack_blocked',
        )}
        attempts = stats['attack_attempts']
        kills = stats['attack_points']
        kill_pct = 100 * kills / attempts if attempts and kills is not None else None
        if (attempts and kills is not None and stats['attack_errors'] is not None
                and stats['attack_blocked'] is not None):
            eff_pct = 100 * (kills - stats['attack_errors'] - stats['attack_blocked']) / attempts
        else:
            eff_pct = None

        coverage = team_match_coverage.get((match_id, team), {'total': 0, 'reliable': 0})
        impact = player_match_impact.get((match_id, team, name))
        identity_jerseys = jersey_by_player_match.get((match_id, team, name), set())
        if not rallies_by_match.get(match_id):
            status, reason = 'UNAVAILABLE', 'SEM_RALLIES_RECONSTRUIDOS'
        elif not identity_jerseys:
            status, reason = 'UNAVAILABLE', 'NUMERO_DE_CAMISA_INDISPONIVEL'
        elif coverage['reliable'] == 0:
            status, reason = 'UNAVAILABLE', 'SEM_ESCALACAO_CONFIAVEL'
        elif not impact or impact['eligible_rallies'] == 0:
            status, reason = 'NO_ELIGIBLE_PRESENCE', 'SEM_RALLIES_ELEGIVEIS_COM_A_ATLETA'
        else:
            status = 'COMPLETE' if coverage['reliable'] == coverage['total'] else 'PARTIAL'
            reason = None

        if status in ('COMPLETE', 'PARTIAL'):
            rallies = impact['eligible_rallies']
            points_for = impact['points_for']
            points_against = impact['points_against']
            plus_minus = points_for - points_against
            per_100 = 100 * plus_minus / rallies if rallies else None
        else:
            rallies = 0 if status == 'NO_ELIGIBLE_PRESENCE' else None
            points_for = points_against = plus_minus = per_100 = None

        profile_match = {
            'match_id': match_id,
            'date': _date_text(match.get('date')),
            'opponent': opponent,
            'points': stats['points_total'],
            'attack_attempts': attempts,
            'attack_points': kills,
            'attack_errors': stats['attack_errors'],
            'attack_blocked': stats['attack_blocked'],
            'kill_pct': round(kill_pct, 1) if kill_pct is not None else None,
            'eff_pct': round(eff_pct, 1) if eff_pct is not None else None,
            'on_court': {
                'status': status,
                'reason': reason,
                'eligible_rallies': rallies,
                'team_rallies_reliable': coverage['reliable'],
                'team_rallies_total': coverage['total'],
                'points_for': points_for,
                'points_against': points_against,
                'plus_minus': plus_minus,
                'plus_minus_per_100': round(per_100, 2) if per_100 is not None else None,
            },
        }
        profiles[team].setdefault(name, {'match_history': [], 'on_court_summary': None, 'rankings': {}})
        profiles[team][name]['match_history'].append(profile_match)

    athletes_by_team = {}
    cohort_entries = []
    for team_data in teams:
        team = team_data.get('team')
        for athlete in team_data.get('athletes', []):
            name = athlete.get('name')
            profile = profiles[team].setdefault(name, {
                'match_history': [], 'on_court_summary': None, 'rankings': {}
            })
            profile['match_history'].sort(key=lambda item: (item.get('date') or '', item.get('match_id') or 0))
            covered = [item['on_court'] for item in profile['match_history']
                       if item['on_court']['status'] in ('COMPLETE', 'PARTIAL')
                       and item['on_court']['eligible_rallies']]
            if covered:
                total_rallies = sum(item['eligible_rallies'] for item in covered)
                total_for = sum(item['points_for'] for item in covered)
                total_against = sum(item['points_against'] for item in covered)
                total_plus_minus = total_for - total_against
                profile['on_court_summary'] = {
                    'eligible_rallies': total_rallies,
                    'matches_with_presence': len(covered),
                    'points_for': total_for,
                    'points_against': total_against,
                    'plus_minus': total_plus_minus,
                    'plus_minus_per_100': round(100 * total_plus_minus / total_rallies, 2),
                }
            else:
                profile['on_court_summary'] = {
                    'eligible_rallies': 0,
                    'matches_with_presence': 0,
                    'points_for': None,
                    'points_against': None,
                    'plus_minus': None,
                    'plus_minus_per_100': None,
                }

            observed = athlete.get('observed') or {}
            point_games = (athlete.get('observed_matches') or {}).get('points_total') or 0
            values = {
                'points_per_game': (observed.get('points_total') / point_games
                                    if point_games > 0 and observed.get('points_total') is not None else None),
                'kill': _metric_value(athlete, 'kill'),
                'eff': _metric_value(athlete, 'eff'),
                'plus_minus_per_100': profile['on_court_summary']['plus_minus_per_100'],
            }
            samples = {
                'points_per_game': point_games,
                'kill': (athlete.get('metrics') or {}).get('kill', {}).get('n') or 0,
                'eff': (athlete.get('metrics') or {}).get('eff', {}).get('n') or 0,
                'plus_minus_per_100': profile['on_court_summary']['eligible_rallies'],
            }
            entry = {'team': team, 'name': name, 'athlete': athlete,
                     'profile': profile, 'values': values, 'samples': samples}
            athletes_by_team.setdefault(team, []).append(entry)
            cohort_entries.append(entry)

    metric_keys = tuple(MINIMUM_SAMPLES)
    for entry in cohort_entries:
        team_peers = athletes_by_team.get(entry['team'], [])
        for metric_key in metric_keys:
            value = entry['values'][metric_key]
            sample_size = entry['samples'][metric_key]
            entry['profile']['rankings'][metric_key] = _rank_record(
                value, sample_size, metric_key,
                [peer for peer in team_peers if peer['values'][metric_key] is not None],
                [peer for peer in cohort_entries if peer['values'][metric_key] is not None],
            )

    return {team: dict(players) for team, players in profiles.items()}
