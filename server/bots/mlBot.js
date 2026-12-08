/**
 * Machine-learning bot: a small neural network (multi-layer perceptron)
 * trained with behaviour cloning (see /ml). It maps the feature vector from
 * observation.js to five independent key probabilities
 * (left, right, up, down, fire) – a multi-label classification.
 *
 * The model is trained in Python (scikit-learn) and exported to JSON, so the
 * game server needs no ML library at runtime: the forward pass below is
 * plain JavaScript.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const C = require('../constants');
const { observe, createMemory, FEATURE_NAMES } = require('./observation');

const DEFAULT_MODEL = path.join(__dirname, '..', '..', 'ml', 'models', 'model.json');
const OUTPUT_BITS = [C.KEY_LEFT, C.KEY_RIGHT, C.KEY_UP, C.KEY_DOWN, C.KEY_FIRE];

const cache = new Map();

/** Loads (and caches) an exported model. Returns null if the file does not exist. */
function loadModel(file = DEFAULT_MODEL) {
  if (cache.has(file)) return cache.get(file);
  let model = null;
  if (fs.existsSync(file)) {
    model = JSON.parse(fs.readFileSync(file, 'utf8'));
    const names = model.feature_names || [];
    if (names.length !== FEATURE_NAMES.length || names.some((n, i) => n !== FEATURE_NAMES[i])) {
      throw new Error(`Model ${file} was trained on different features than observation.js provides`);
    }
  }
  if (model) cache.set(file, model); // not cached when missing: a model trained later is picked up without restart
  return model;
}

const ACT = {
  relu: (v) => (v > 0 ? v : 0),
  tanh: Math.tanh,
  logistic: (v) => 1 / (1 + Math.exp(-v)),
  identity: (v) => v,
};

/** Forward pass. Returns the 5 output probabilities. */
function predict(model, features) {
  let x = features.map((v, i) => (v - model.scaler.mean[i]) / model.scaler.scale[i]);
  model.layers.forEach((layer) => {
    const act = ACT[layer.activation];
    const out = new Array(layer.b.length);
    for (let j = 0; j < out.length; j++) {
      let s = layer.b[j];
      for (let i = 0; i < x.length; i++) s += x[i] * layer.W[i][j];
      out[j] = act(s);
    }
    x = out;
  });
  return x;
}

/** Converts probabilities to input bits (resolves contradictory pairs). */
function toBits(probs, thresholds) {
  const on = probs.map((p, i) => p >= (thresholds ? thresholds[i] : 0.5));
  if (on[0] && on[1]) { if (probs[0] >= probs[1]) on[1] = false; else on[0] = false; }
  if (on[2] && on[3]) { if (probs[2] >= probs[3]) on[3] = false; else on[2] = false; }
  let bits = 0;
  on.forEach((v, i) => { if (v) bits |= OUTPUT_BITS[i]; });
  return bits;
}

class MLBot {
  constructor({ model = null, modelFile = DEFAULT_MODEL } = {}) {
    this.kind = 'ml';
    this.model = model || loadModel(modelFile);
    if (!this.model) throw new Error(`No trained model found at ${modelFile}. Run the pipeline in /ml first.`);
    this.mem = createMemory();
    this.lastProbs = null;
  }

  decide(game, tank) {
    const { features } = observe(game, tank, this.mem);
    this.lastProbs = predict(this.model, features);
    return toBits(this.lastProbs, this.model.thresholds);
  }
}

module.exports = { MLBot, loadModel, predict, toBits, DEFAULT_MODEL, OUTPUT_BITS };
