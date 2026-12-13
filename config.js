// What this app follows. Change teams here.

export const LEAGUES = {
  nba:   { name: 'NBA',     path: 'basketball/nba',                     nav: 'day',  standings: '' },
  nfl:   { name: 'NFL',     path: 'football/nfl',                       nav: 'week', standings: '?level=3' },
  ncaam: { name: 'College', path: 'basketball/mens-college-basketball', nav: 'day',  standings: 'rankings' },
  mlb:   { name: 'MLB',     path: 'baseball/mlb',                       nav: 'day',  standings: '?level=3' },
};

// ESPN team ids: Warriors 9, Lions 8, Yankees 10.
export const MY_TEAMS = [
  { league: 'nba', id: '9',  name: 'Warriors' },
  { league: 'nfl', id: '8',  name: 'Lions' },
  { league: 'mlb', id: '10', name: 'Yankees' },
];

export const DG_FAVORITE = { name: 'Paul McBeth', pdga: '27523' };

export const isMine = (league, teamId) =>
  MY_TEAMS.some(t => t.league === league && t.id === String(teamId));
