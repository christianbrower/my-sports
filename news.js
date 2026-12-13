// Decides which headlines are worth showing.

// Hard rule, applied everywhere: nothing about betting or fantasy.
const GAMBLING = /\b(odds|bets?|betting|bettors?|sportsbooks?|parlays?|moneyline|point spread|over\/under|prop bets?|props|wager|draftkings|fanduel|betmgm|espn bet|fantasy|daily fantasy|dfs|picks against the spread)\b/i;

export const isGambling = text => GAMBLING.test(text || '');

export const withoutGambling = articles =>
  articles.filter(a => !isGambling(a.headline) && !isGambling(a.description));

/**
 * Choose the few headlines to show for one of my teams.
 *
 * articles: newest-ish first, betting stories already removed. Each one has:
 *   type          'HeadlineNews' | 'Story' | 'Recap' | 'Preview' | 'Media'
 *   headline      string
 *   description   one-sentence summary
 *   published     Date
 *   teamIds       ids of every team the story is tagged with (strings)
 *   athleteCount  how many players it is tagged with
 *   premium       true if it is behind ESPN's paywall
 * team: { league, id, name }   e.g. { league: 'nfl', id: '8', name: 'Lions' }
 *
 * Return the articles to show, in display order.
 */
export function pickHeadlines(articles, team) {
  const TWO_WEEKS = 14 * 864e5;
  const seen = new Set();
  return articles
    .filter(a => a.type === 'HeadlineNews' || a.type === 'Story')        // news and features; game cards already cover recaps and previews
    .filter(a => !a.premium)                                             // nothing behind a paywall
    .filter(a => a.teamIds.includes(team.id) && a.teamIds.length <= 2)   // about my team, not a league round-up that mentions it
    .filter(a => Date.now() - a.published < TWO_WEEKS)
    .filter(a => !seen.has(a.headline) && seen.add(a.headline))
    .sort((a, b) => (b.type === 'HeadlineNews') - (a.type === 'HeadlineNews') || b.published - a.published)
    .slice(0, 3);
}
