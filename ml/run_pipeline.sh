#!/usr/bin/env bash
# Runs the complete CRISP-DM pipeline end to end (about 5 minutes).
set -euo pipefail
cd "$(dirname "$0")/.."
echo "== 1. Data collection (expert demonstrations)"
node ml/record.js --matches 400 --mode expert
echo "== 2. Train model on expert data"
python3 ml/train.py --data ml/data/expert.csv --tag expert
echo "== 3. DAgger iteration: let the model play, expert labels the visited states"
node ml/record.js --matches 200 --mode dagger
python3 ml/train.py --data ml/data/expert.csv ml/data/dagger.csv --tag dagger
echo "== 4. Online evaluation (tournament) of both models"
node ml/evaluate.js --matches 200 --model ml/models/model_expert.json --out ml/results/evaluation_expert.json
node ml/evaluate.js --matches 200 --model ml/models/model_dagger.json --out ml/results/evaluation_dagger.json
python3 ml/plot_evaluation.py
echo "== 5. Deploy the better model (expert, see docs/CRISP-DM.md)"
cp ml/models/model_expert.json ml/models/model.json
