/** Schwierigkeitsstufen und Policy-Fabrik. */
const C = require('../constants');
const fs = require('fs');
const path = require('path');
const { createRulesPolicy } = require('./policies/rules');
const { loadModel, createMlpPolicy, MODEL_TEMPERATURE } = require('./policies/mlp');
const { createAdaptivePolicy } = require('./policies/adaptive');

const MODEL_LEVELS = ['mirror', 'elite'];
const DEFAULT_MODELS_DIR = path.join(__dirname, '..', '..', 'models');

// Gegenüber dem Plan nachjustiert (Duelltest): eine Drehung ist mit 6 Ticks gröber (0,31 rad) als die Plan-Toleranzen.
const LEVELS = {
  rookie: { reactionMs: 500, aimNoise: 0.35, fireMaxError: 0.2, bounceShots: false, dodge: false, powerupChance: 0.5 },
  soldier: { reactionMs: 120, aimNoise: 0.05, fireMaxError: 0.22, bounceShots: true, dodge: true, powerupChance: 1 },
};

/** Lädt models/mirror.json und models/elite.json; fehlende oder defekte Dateien ergeben keinen Eintrag. */
function loadModels(dir = DEFAULT_MODELS_DIR) {
  const models = {};
  for (const level of MODEL_LEVELS) {
    const file = path.join(dir, `${level}.json`);
    if (!fs.existsSync(file)) continue;
    const model = loadModel(file);
    if (model) models[level] = model;
  }
  return models;
}

function createPolicy(level, opts = {}) {
  const models = opts.models || {};
  if (LEVELS[level]) return createRulesPolicy(LEVELS[level]);
  if (level === 'mirror' || level === 'elite') {
    if (!models[level]) throw new Error('level not available');
    return createMlpPolicy(models[level], level === 'mirror'
      ? { temperature: MODEL_TEMPERATURE, label: C.BOT_LEVEL_LABELS.mirror }
      : { temperature: MODEL_TEMPERATURE, label: C.BOT_LEVEL_LABELS.elite });
  }
  if (level === 'adaptive') {
    return createAdaptivePolicy({
      build: (l) => createPolicy(l, { models, rng: opts.rng }),
      available: availableLevels(models),
      getStats: opts.getStats,
    });
  }
  throw new Error(`unknown level: ${level}`);
}

/** Verfügbare Stufen: Mirror/Elite nur mit geladenem Modell, Adaptiv immer (fällt auf Regeln zurück). */
function availableLevels(models = {}) {
  return ['rookie', 'soldier', ...MODEL_LEVELS.filter((l) => models[l]), 'adaptive'];
}

module.exports = { LEVELS, createPolicy, availableLevels, loadModels, DEFAULT_MODELS_DIR };
