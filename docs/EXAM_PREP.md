# Oral Exam Preparation

This page helps to prepare the short oral exam (in English, 3–4 questions about the project).
The answers are written in simple spoken English. Learn the ideas, not the exact sentences.
All numbers are from `ml/results/*.json`.

## Numbers to remember

| What | Value |
|---|---|
| Features / labels | 31 features, 5 keys (left, right, up, down, fire) |
| Expert data | 400 matches, 444,655 rows, 113,837 duplicates removed |
| Split (by match) | 70 / 15 / 15 → 234,543 / 50,068 / 46,207 rows |
| "Fire" key | pressed in only 1.27 % of the samples |
| Offline macro F1 | baseline 0.163, decision tree 0.834, MLP 0.810 |
| Online (200 duels each) | ML vs random 98.5 %, vs easy 100 %, vs medium 99.5 %, **vs hard 73.0 %** |
| DAgger | offline macro F1 0.817 (better), online vs hard 58.0 % (worse) |
| Network | 31 → 64 → 64 → 5, 6,533 parameters, about 134 KB JSON |

---

## 60-second project pitch

> My project is **Tank Arena**, a multiplayer tank game that runs in the browser. The server is written in Node.js
> and simulates the game 60 times per second. I added computer opponents. First, a **rule-based bot**: a state machine
> with three difficulty levels. Second, an **AI bot**: a small neural network that learned to play by copying the
> rule-based bot. This is called **behaviour cloning**. I followed **CRISP-DM**. I generated the data myself with a
> fast headless simulation: 400 matches, about 445,000 samples, each with 31 features and the 5 keys the expert pressed.
> I trained a baseline, a decision tree and an MLP, and evaluated them in two ways: offline with F1 scores, and online
> in a tournament with 200 duels per pairing. The AI bot wins 73 % of the duels against its own teacher. I also tried
> **DAgger**, which improved the offline score but made the bot play worse, so I deployed the first model.
> The main lesson: offline metrics are not the same as real performance.

---

## Likely questions with model answers

### 1. What is your project about?

It is a browser multiplayer tank game with computer opponents. There is a rule-based bot and an AI bot that learned
from data. The host can add both bots in the lobby with one click. The main AI question was: can a neural network learn
to play the game by imitating an expert, and how good is it in real matches?

### 2. Why did you use CRISP-DM?

CRISP-DM is a standard process model for data mining and machine learning projects. It gives a clear structure from
the business goal to deployment, so I did not forget important steps like defining success criteria or checking the data.
It is also iterative: after the evaluation I went back to data preparation for the DAgger experiment. That loop is
exactly what CRISP-DM describes.

### 3. What is your data and how did you get it?

There was no dataset, so I generated it. The rule-based bot on "hard" played 400 matches in a headless simulation against
different opponents, and I recorded 30 samples per second. Each sample has 31 numbers that describe the situation from the
tank's point of view, and 5 labels: which keys the expert pressed. In total that is 444,655 rows. Because every match has a seed,
the data can be reproduced exactly.

### 4. What is a feature? Give examples.

A feature is one input number for the model that describes the situation. For example: the distance to the nearest enemy,
the angle to the enemy as sine and cosine, whether there is a line of sight, eight wall distances from ray casting, or how
dangerous the closest bullet is. All angles are relative to the tank, so the model does not need to learn the same thing for
every direction.

### 5. Why behaviour cloning and not reinforcement learning?

I already had a good rule-based bot, so I could create a lot of labelled data automatically. With labels, the problem becomes
normal supervised learning, which is faster, more stable and easier to evaluate. Reinforcement learning would need a reward
function, many more games and much more tuning. The downside of behaviour cloning is that the bot mostly copies the expert's
strategy; reinforcement learning could be a next step.

### 6. What kind of machine learning problem is it?

It is **multi-label classification**. For every tick the model predicts five yes/no outputs, one per key, and several keys can be
pressed at the same time, for example "up" and "fire". The MLP has five sigmoid outputs, so it gives one probability per key.
I then use a threshold per key to decide if the key is pressed.

### 7. How did you prepare the data? What about data leakage?

I removed 113,837 duplicate rows and scaled the features with a StandardScaler that was fitted only on the training set.
The most important step is the split: I split by **whole matches**, 70 % training, 15 % validation, 15 % test.
Two rows from the same match, 1/30 of a second apart, are almost identical. If I split randomly by rows, the test set would contain
near-copies of training rows. That is data leakage, and the test score would look better than it really is.

### 8. Why an MLP? The decision tree had a better F1.

Yes, the tree had a macro F1 of 0.834 and the MLP 0.810, so the difference is small. On the "fire" key, which matters most, both are
the same, about 0.59. The MLP gives probabilities, so I can tune a threshold per key and solve conflicts like left and right at
the same time. It is also small and easy to run in JavaScript. To be fair, I did not test the tree online; that would be a good next experiment.

### 9. How did you evaluate the models?

On two levels. Offline, on the test set, I measured F1 per key, macro F1, exact match and Hamming loss, and compared with a
majority baseline. I used F1 and not accuracy because the classes are imbalanced. Online, I ran a tournament: 200 duels per pairing,
first to 5 kills, on seeds that were never used for training. There I measured win rate, kills per match, K/D, hit rate and self-kills.

### 10. Why is the "fire" key so hard to predict?

Because it is rare: it is pressed in only 1.27 % of the samples. This is class imbalance. A model that never fires would still be
almost 99 % accurate on this key, which is why accuracy is misleading. Also, the exact tick of a shot is hard to hit: one tick
too early or too late counts as an error, even if it does not matter in the game. I lowered the threshold for "fire" to 0.35 to find more shots.

### 11. How can the AI bot beat its own teacher?

In 200 duels the AI bot won 73 % against the hard rule bot. My best explanation: the hard bot only makes a new decision every
second tick, but the AI bot decides every tick, so it reacts faster. The network also learns a smooth average of the expert's
behaviour instead of hard rule thresholds. Its hit rate in this pairing was higher, 0.307 versus 0.201. But this is a measured result
for this setup, not a proof that imitation always beats the expert.

### 12. What is DAgger and why did it not help?

DAgger means Dataset Aggregation. The trained bot plays, and the expert labels the situations the bot reaches, so the model also
learns how to recover from its own mistakes. After one iteration the offline macro F1 went up from 0.810 to 0.817, but the win rate
against the hard bot went down from 73 % to 58 %. Possible reasons: the offline scores were measured on different test sets, and the
DAgger labels came from a slightly different expert setting. The lesson is that offline metrics do not equal real performance,
so I deployed the first model. This was a CRISP-DM loop from Evaluation back to Data Preparation.

### 13. How is the system modular?

Every bot has the same interface: `decide(game, tank)` returns the five key bits, exactly like a keyboard. A factory creates the
bots, so the game and the lobby do not care which bot it is. Perception, feature extraction, the bots and the simulation are separate
modules that can be tested alone. And the same feature code is used for recording data and for playing, so there is no training/serving skew.

### 14. How do you ensure quality?

I used the ISO/IEC 25059 quality model for AI systems. For functional correctness I have offline and online metrics and automated tests.
For robustness I evaluate on unseen maps and seeds. For transparency AI players are marked with a "KI" badge and everything is documented.
For controllability and intervenability the host can add and remove bots and choose the difficulty. And the whole pipeline is
reproducible with fixed seeds: re-running the training produced a byte-identical model file.

### 15. How is the model deployed?

The MLP is trained in Python with scikit-learn and exported to a JSON file with the weights, the scaler values and the thresholds.
The game server loads this file and runs the forward pass in plain JavaScript, so it needs no ML library. When loading, it checks that
the feature names match. If the file is missing, the game still works and only the "KI-Bot" button is disabled.

### 16. What are the limitations and next steps?

The bots have perfect information about the visible game state; there is no fog of war. Imitation learning cannot really invent a better
strategy than the expert. I have no human gameplay data yet, but the recorder could be extended for that. The bots also kill themselves
sometimes with their own bouncing bullets. Next steps would be human data, more DAgger iterations with a consistent expert, testing the
decision tree online, and maybe reinforcement learning.

---

## Glossary (English – German)

| English term | German | Short explanation |
|---|---|---|
| behaviour cloning / imitation learning | Verhaltensklonen / Imitationslernen | Learning to act by copying an expert's recorded actions |
| reinforcement learning | bestärkendes Lernen | Learning by trial and error with rewards |
| supervised learning | überwachtes Lernen | Learning from examples with known correct answers (labels) |
| feature | Merkmal | One input number that describes the situation |
| label | Zielwert / Label | The correct output for a sample (here: pressed keys) |
| multi-label classification | Multi-Label-Klassifikation | Several yes/no outputs at the same time |
| training / validation / test set | Trainings- / Validierungs- / Testdatensatz | Data for learning / for tuning / for the final check |
| data leakage | Datenleck | Test information gets into training, so scores are too optimistic |
| class imbalance | Klassenungleichgewicht | One class is much rarer than the other |
| baseline | Vergleichsmodell / Basislinie | Very simple model as a lower bound |
| decision tree | Entscheidungsbaum | Model made of if-then splits |
| multi-layer perceptron (MLP) | mehrschichtiges Perzeptron | Simple feed-forward neural network |
| early stopping | frühes Stoppen | Stop training when the validation score stops improving |
| threshold | Schwellenwert | Probability above which a key counts as pressed |
| precision / recall / F1 score | Präzision / Trefferquote (Sensitivität) / F1-Maß | Quality of positive predictions / share of found positives / their harmonic mean |
| macro F1 | Makro-F1 | Average F1 over all keys, each key weighted equally |
| Hamming loss | Hamming-Verlust | Share of wrong single key decisions |
| offline / online evaluation | Offline- / Online-Evaluation | Metrics on stored data / measuring real games |
| win rate | Siegquote | Share of matches won |
| distribution shift / compounding errors | Verteilungsverschiebung / sich aufschaukelnde Fehler | The model reaches situations it never saw in training |
| DAgger (Dataset Aggregation) | Datensatz-Aggregation | Model plays, expert labels the new situations, retrain |
| training/serving skew | Abweichung zwischen Training und Betrieb | Features computed differently in training and in production |
| state machine | Zustandsautomat | Program that switches between fixed states by rules |
| ray casting | Strahlverfolgung | Measuring distances by sending a "ray" until it hits a wall |
| seed | Startwert (Zufallsgenerator) | Number that makes random results repeatable |
| reproducibility | Reproduzierbarkeit | Same steps give the same result |
| server-authoritative | serverautoritativ | The server decides the true game state, clients only send input |
| robustness | Robustheit | Works also in new or unusual situations |
| transparency | Transparenz | Users can understand that and how AI is used |
| intervenability | Eingreifbarkeit | A human can stop or override the AI |
| user controllability | Steuerbarkeit durch den Nutzer | Users can control the AI's behaviour |
