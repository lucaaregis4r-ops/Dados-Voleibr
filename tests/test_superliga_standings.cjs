const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../cbv/export/templates/superliga-standings.js'), 'utf8');
const Standings = vm.runInNewContext(`${source}\nSuperligaStandings`, {});

test('counts league points once per real match and projects a five-set expectation', () => {
  const cohort = {
    competition: 'SUPERLIGA', category: 'A', gender: 'feminino', season: '2026-2027',
    matches: [
      {match_id: 1, date: '2026-12-01', home_team: 'SESC RJ FLAMENGO', away_team: 'DENTIL PRAIA CLUBE', home_sets: 3, away_sets: 2, validation_status: 'VALID'},
      {match_id: 2, date: '2026-12-01', home_team: 'SESC RJ FLAMENGO', away_team: 'DENTIL PRAIA CLUBE', home_sets: 3, away_sets: 2, validation_status: 'VALID'},
      {match_id: 3, date: '2026-11-28', home_team: 'GERDAU MINAS', away_team: 'SESC RJ FLAMENGO', home_sets: 3, away_sets: 0, validation_status: 'VALID'},
    ],
    upcoming: [
      {match_id: 4, match_date: '2026-12-05', match_time: '18:00', home_team: 'SESC RJ FLAMENGO', away_team: 'GERDAU MINAS'},
      {match_id: 5, match_date: '2026-12-06', match_time: '18:00', home_team: 'DENTIL PRAIA CLUBE', away_team: 'E.C. PINHEIROS'},
      {match_id: 1, match_date: '2026-12-01', home_team: 'SESC RJ FLAMENGO', away_team: 'DENTIL PRAIA CLUBE'},
    ],
  };
  const forecasts = {horizon: 5, generated_at: '2026-12-02T06:00:00Z', upcoming_matchups: [
    {match_id: 4, match_date: '2026-12-05', home_team: 'SESC RJ FLAMENGO', away_team: 'GERDAU MINAS',
      cohort: {competition: 'SUPERLIGA', category: 'A', gender: 'feminino', season: '2026-2027'},
      probabilities: {'SESC RJ FLAMENGO': 80}},
  ]};
  const result = Standings.build(cohort, forecasts);
  const byName = name => result.rows.find(row => row.name === name);
  assert.equal(result.completed, 2);
  assert.equal(result.fiveSetRate, 0.5);
  assert.equal(byName('SESC RJ Flamengo').currentPoints, 2);
  assert.equal(byName('Dentil Praia Clube').currentPoints, 1);
  assert.equal(byName('Gerdau Minas').currentPoints, 3);
  assert.equal(byName('SESC RJ Flamengo').modelGames, 1);
  assert.equal(byName('SESC RJ Flamengo').expectedPoints, 4.1);
  assert.equal(byName('Dentil Praia Clube').expectedPoints, 2.5);
  assert.equal(result.rows.length, 12);
});

test('merges alternate team names into one official club', () => {
  assert.equal(Standings.clubId('AZULIM/SICOOB/MONTE', 'masculino'), '2253018');
  assert.equal(Standings.clubId('AZULIM/SICOOB ARACOOP/MONTE CARMELO', 'masculino'), '2253018');
  assert.equal(Standings.clubId('PRAIA CLUBE UBERLANDIA VOLEI', 'masculino'), '2253016');
});
