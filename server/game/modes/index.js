/** Modus-Registry. Unbekannte Namen fallen auf FFA zurück (wie bisher). */
const ffa = require('./ffa');
const teams = require('./teams');
const survival = require('./survival');

const MODES = { ffa, teams, survival };

function getMode(name) {
  return MODES[name] || ffa;
}

module.exports = { getMode };
