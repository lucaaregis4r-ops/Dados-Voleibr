// Official 2026/27 club names and badge IDs from the CBV classification pages.
// The badge files are local copies of assets.volleystation.com/website/teams/{id}/badge.png.
const SuperligaStandings = (() => {
  const clubs = {
    feminino: [
      ['2253032', 'SESC RJ Flamengo', 'SESC'],
      ['2253036', 'Dentil Praia Clube', 'DENTIL'],
      ['2253037', 'Sesi Vôlei Bauru', 'SESI'],
      ['2253028', 'Gerdau Minas', 'GERDAU'],
      ['2253029', 'Osasco São Cristóvão Saúde', 'OSASCO'],
      ['2253030', 'Brusque Vôlei', 'BRUSQUE'],
      ['2253034', 'E.C. Pinheiros', 'PINHEIROS'],
      ['2253035', 'Batavo Mackenzie', 'MACKENZIE'],
      ['2258076', 'Fluminense F.C.', 'FLUMINENSE'],
      ['2253026', 'Paulistano Barueri', 'BARUERI'],
      ['2253033', 'Sancor Seguros Vôlei', 'SANCOR'],
      ['2253027', 'Brasília Vôlei / BRB', 'BRASILIA'],
    ],
    masculino: [
      ['2253014', 'Vôlei Renata', 'RENATA'],
      ['2253015', 'Sada Cruzeiro Vôlei', 'SADA'],
      ['2253017', 'Itambé Minas', 'ITAMBE'],
      ['2253022', 'Sesi Bauru', 'SESI'],
      ['2253016', 'Praia Clube Uberlândia Vôlei', 'PRAIA CLUBE'],
      ['2253020', 'Suzano Vôlei', 'SUZANO'],
      ['2253023', 'Viapol Vôlei São José', 'VIAPOL'],
      ['2253705', 'Montes Claros Vôlei', 'MONTES CLAROS'],
      ['2253018', 'Azulim / Sicoob Monte Carmelo', 'AZULIM'],
      ['2253025', 'Norde Vôlei', 'NORDE'],
      ['2253021', 'SIL Vôlei Guarulhos', 'GUARULHOS'],
      ['2253024', 'Saneago Goiás Vôlei', 'SANEAGO'],
    ],
  };

  function normalize(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  }

  function clubId(name, gender) {
    const value = normalize(name);
    const row = (clubs[gender] || []).find(club => value.includes(club[2]));
    return row ? row[0] : null;
  }

  function dateBrt(iso) {
    const date = new Date(iso || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('sv-SE', {timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit'}).format(date);
  }

  function rank(rows, pointsKey, winsKey, rankKey) {
    rows.sort((a, b) => b[pointsKey] - a[pointsKey] || b[winsKey] - a[winsKey] || b.setAverage - a.setAverage || b.setDiff - a.setDiff || a.name.localeCompare(b.name, 'pt-BR'));
    rows.forEach((row, index) => { row[rankKey] = index + 1; });
  }

  function build(cohort, forecasts, options = {}) {
    if (!cohort || cohort.competition !== 'SUPERLIGA' || cohort.category !== 'A' || cohort.season !== '2026-2027') return null;
    const roster = clubs[cohort.gender];
    if (!roster) return null;
    const horizon = Math.max(1, Math.min(5, Number(forecasts?.horizon) || 5));
    const rows = roster.map(([id, name]) => ({id, name, currentPoints: 0, currentWins: 0, setsFor: 0, setsAgainst: 0, setDiff: 0, played: 0, schedule: [], positions: [], modelGames: 0}));
    const byId = new Map(rows.map(row => [row.id, row]));
    const seenResults = new Set();
    const completedIds = new Set();
    const completedFixtures = new Set();
    let completed = 0;
    let fiveSet = 0;

    for (const match of cohort.matches || []) {
      if (match.validation_status !== 'VALID' || match.home_sets == null || match.away_sets == null || match.home_sets === match.away_sets) continue;
      const homeId = clubId(match.home_team, cohort.gender);
      const awayId = clubId(match.away_team, cohort.gender);
      if (!homeId || !awayId || homeId === awayId) continue;
      const date = String(match.date || '').slice(0, 10);
      const fixtureKey = `${date}|${homeId}|${awayId}`;
      const resultKey = `${fixtureKey}|${match.home_sets}|${match.away_sets}`;
      completedIds.add(String(match.match_id));
      completedFixtures.add(fixtureKey);
      if (seenResults.has(resultKey)) continue;
      seenResults.add(resultKey);
      const home = byId.get(homeId), away = byId.get(awayId);
      const homeWin = match.home_sets > match.away_sets;
      const close = Math.min(match.home_sets, match.away_sets) === 2;
      home.currentPoints += homeWin ? (close ? 2 : 3) : (close ? 1 : 0);
      away.currentPoints += homeWin ? (close ? 1 : 0) : (close ? 2 : 3);
      home.currentWins += Number(homeWin);
      away.currentWins += Number(!homeWin);
      home.setDiff += match.home_sets - match.away_sets;
      away.setDiff += match.away_sets - match.home_sets;
      home.setsFor += match.home_sets;
      home.setsAgainst += match.away_sets;
      away.setsFor += match.away_sets;
      away.setsAgainst += match.home_sets;
      home.played += 1;
      away.played += 1;
      completed += 1;
      fiveSet += Number(close);
    }

    const fiveSetRate = completed ? fiveSet / completed : 0.25;
    const forecastById = new Map();
    const forecastByFixture = new Map();
    for (const match of forecasts?.upcoming_matchups || []) {
      const scope = match.cohort || {};
      if (scope.competition !== cohort.competition || scope.category !== cohort.category || scope.gender !== cohort.gender || scope.season !== cohort.season) continue;
      const homeId = clubId(match.home_team, cohort.gender), awayId = clubId(match.away_team, cohort.gender);
      if (!homeId || !awayId) continue;
      const p = Number(match.probabilities?.[match.home_team]);
      if (!Number.isFinite(p) || p < 0 || p > 100) continue;
      const item = {p: p / 100, homeStep: Number(match.home_step), awayStep: Number(match.away_step)};
      forecastById.set(String(match.match_id), item);
      forecastByFixture.set(`${match.match_date}|${homeId}|${awayId}`, item);
    }

    const asOf = options.asOf || dateBrt(forecasts?.generated_at);
    const seenFixtures = new Set();
    for (const match of cohort.upcoming || []) {
      const date = String(match.match_date || '').slice(0, 10);
      const homeId = clubId(match.home_team, cohort.gender), awayId = clubId(match.away_team, cohort.gender);
      if (!date || date < asOf || !homeId || !awayId || homeId === awayId) continue;
      const fixtureKey = `${date}|${homeId}|${awayId}`;
      if (completedIds.has(String(match.match_id)) || completedFixtures.has(fixtureKey) || seenFixtures.has(fixtureKey)) continue;
      seenFixtures.add(fixtureKey);
      const forecast = forecastById.get(String(match.match_id)) || forecastByFixture.get(fixtureKey);
      const p = forecast ? forecast.p : 0.5;
      const sortKey = `${date}|${String(match.match_time || '')}|${String(match.match_id || '')}`;
      // A five-set result gives two points to the winner and one to the loser.
      // Its observed cohort frequency is used for both possible winners.
      byId.get(homeId).schedule.push({sortKey, probability: p, expectedPoints: fiveSetRate + (3 - 2 * fiveSetRate) * p, modeled: Boolean(forecast)});
      byId.get(awayId).schedule.push({sortKey, probability: 1 - p, expectedPoints: fiveSetRate + (3 - 2 * fiveSetRate) * (1 - p), modeled: Boolean(forecast)});
    }

    rows.forEach(row => {
      row.schedule.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
      row.schedule = row.schedule.slice(0, horizon);
      row.modelGames = row.schedule.filter(game => game.modeled).length;
    });
    for (let step = 0; step <= horizon; step += 1) {
      const snapshot = rows.map(row => ({
        id: row.id, name: row.name, setDiff: row.setDiff,
        setAverage: row.setsAgainst ? row.setsFor / row.setsAgainst : (row.setsFor ? Number.POSITIVE_INFINITY : 0),
        points: row.currentPoints + row.schedule.slice(0, step).reduce((sum, game) => sum + game.expectedPoints, 0),
        wins: row.currentWins + row.schedule.slice(0, step).reduce((sum, game) => sum + game.probability, 0),
      }));
      rank(snapshot, 'points', 'wins', 'position');
      for (const item of snapshot) {
        const row = byId.get(item.id);
        row.positions.push(item.position);
        if (step === horizon) row.expectedPoints = item.points;
      }
    }
    rows.sort((a, b) => a.positions[horizon] - b.positions[horizon]);
    return {rows, horizon, completed, fiveSetRate, asOf, modeledGames: rows.reduce((sum, row) => sum + row.modelGames, 0) / 2};
  }

  return {build, clubId, clubs};
})();
