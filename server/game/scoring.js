/** Wertung: Teampunkte, Rangliste, Siegbedingung, Ergebnisnachricht. */

function teamScores(game) {
  const s = [0, 0];
  for (const tk of game.tanks.values()) if (tk.team === 0 || tk.team === 1) s[tk.team] += tk.kills;
  return s;
}

/** Abschusslimit erreicht? Gibt 'kills' oder null zurück. */
function checkKillWin(game) {
  if (game.settings.winType !== 'kills') return null;
  const target = game.settings.kills;
  if (game.settings.mode === 'teams') {
    return teamScores(game).some((s) => s >= target) ? 'kills' : null;
  }
  return [...game.tanks.values()].some((tk) => tk.kills >= target) ? 'kills' : null;
}

function ranking(game) {
  return [...game.tanks.values()]
    .map((tk) => ({
      id: tk.id, name: tk.name, colorIndex: tk.colorIndex, team: tk.team,
      kills: tk.kills, deaths: tk.deaths, connected: tk.connected,
    }))
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
}

function buildResult(game, reason) {
  const rank = ranking(game);
  const top = rank[0];
  const tied = rank.filter((r) => r.kills === top.kills);
  const winner = tied.length > 1 ? { type: 'draw', ids: tied.map((r) => r.id) } : { type: 'player', id: top.id };
  const result = {
    t: 'end',
    reason,
    mode: game.settings.mode,
    winType: game.settings.winType,
    winner,
    ranking: rank,
    teamScores: teamScores(game),
    duration: Math.round(game.time),
  };
  game.mode.decorateResult(game, result);
  return result;
}

module.exports = { teamScores, checkKillWin, ranking, buildResult };
