# Tank Arena – Multiplayer Tank Game with Rule-Based and Machine-Learning Bots

Tank Arena is a browser multiplayer tank game for 2 to 8 players in the same Wi-Fi network.
One computer runs a small Node.js server, all other players simply open the shown address in their browser.

On top of the game, this project adds **computer-controlled opponents (bots)**:

- a **rule-based bot** (finite state machine, three difficulty levels), and
- an **AI bot**: a small neural network (MLP) that learned to play from recorded games of the rule-based bot
  (*behaviour cloning*, a form of imitation learning).

The AI part was developed with the **CRISP-DM** process. The whole pipeline (data collection, training,
evaluation, deployment) is reproducible with one command.

> **Language note:** The documentation is in English. The game user interface itself is in **German**
> (for example "Bot hinzufügen", "Taktik-Bot", "KI-Bot"). German UI terms are quoted and translated below.

**Documentation**

| Document | Content |
|---|---|
| [docs/CRISP-DM.md](docs/CRISP-DM.md) | The AI development process, phase by phase, with all numbers |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modules, interfaces, data flow, why the system is modular |
| [docs/QUALITY.md](docs/QUALITY.md) | Quality criteria (ISO/IEC 25059 / 25010) and how the project addresses them |
| [docs/EXAM_PREP.md](docs/EXAM_PREP.md) | Project pitch, likely exam questions with model answers, glossary |

![Running match with two bots](docs/images/game-bots.png)

---

## Features

**Game**

- Server-authoritative multiplayer: the server simulates everything at 60 ticks per second, clients only send their pressed keys.
- Random, mirror-symmetric (fair) arena for every match.
- Bullets bounce once off walls, power-ups (shield, rapid fire, speed), respawn with spawn protection.
- Modes: free-for-all or 2 random teams; win by kill limit or time limit.
- Only keyboard control, no sound, runs in any current browser.

**Bots and AI**

- Bots use **exactly the same interface as a human**: every tick they return the 5 key bits
  (left, right, up, down, fire). They cannot do anything a human player could not do.
- **Rule-based bot** with the states EVADE, ATTACK, COLLECT, HUNT and an UNSTUCK reflex.
  Difficulty "Leicht / Mittel / Schwer" (easy / medium / hard) changes reaction time, aim precision and evasion.
- **AI bot (MLP)** trained on 400 recorded expert matches. In 200 test duels it won **73 %** against the
  hard rule bot, its own teacher (details below).
- Headless simulation (`server/sim.js`) with a seeded random generator: complete matches run much faster
  than real time and are reproducible.
- Complete ML pipeline in `ml/`: data collection, data understanding, training of three models, offline and online
  evaluation, export to JSON. The game server needs **no ML library** at runtime.

---

## Quick start

### Requirements

- **Node.js 18 or newer** (only on the computer that runs the server)
- For the ML pipeline only: **Python 3** with the packages from `ml/requirements.txt`

### Start on a Mac by double-click (no terminal needed)

Only the Mac that runs the server needs these steps. All other players only open an address in the browser.

1. **Get the game (once):** On the GitHub page click **Code → Download ZIP**. Double-click the ZIP file in
   "Downloads". A folder `tank-arena-main` appears. Move it to a fixed place, for example "Documents".
2. **Start:** In the folder, double-click **`Tank Arena starten.command`** ("start Tank Arena"). The script does the rest:
   - If **Node.js** is missing, it asks whether it should download it automatically. Node.js is only
     placed inside the game folder (hidden folder `.node`); nothing on the system is changed.
   - On the first start it installs the dependency `ws`. This needs an internet connection once.
   - The server starts and the game **opens automatically in the browser**.

   A terminal window opens. You do not have to type anything; it only shows that the server is running.

   > **First double-click:** macOS may say that the file "cannot be opened" because it comes from the internet.
   > Then open **System Settings → Privacy & Security**, scroll down and click **Open Anyway** next to
   > "Tank Arena starten.command". (On older macOS versions: right-click the file → **Open**.) This is only needed once.
   >
   > If macOS asks whether "node" may accept **incoming connections**, click **Allow**.
   > Otherwise the other computers cannot join.

3. **Invite players:** The lobby shows the address for the other players in the top right corner,
   for example `http://192.168.178.23:3000`. **Kopieren** (copy) puts it into the clipboard.
   All devices must be **in the same Wi-Fi**.
4. **Stop:** Close the terminal window. This also stops the server.

### Start from the terminal (macOS, Linux, Windows)

```bash
cd tank-arena
npm install      # installs the only dependency: ws (WebSocket library)
npm start        # starts the server on port 3000
```

The terminal shows the addresses, for example:

```
  Spieler öffnen: http://192.168.178.23:3000      (players open this address)
  Auf diesem Mac:  http://localhost:3000          (on this computer)
```

- All players (also on the server computer) open the shown `http://192.168.x.x:3000` address.
- Everybody enters a name (max. 16 characters) and enters the lobby.
- The first player is the **host**. The host chooses mode and win condition, adds bots and starts the game.
- Stop the server with **Ctrl + C**. Use another port with `PORT=3001 npm start`.

---

### Online start (when the Wi-Fi blocks connections between devices)

Some networks (for example school or university Wi-Fi) do not allow devices to connect to each other.
Then double-click **`Tank Arena online starten.command`** instead. It does the same as the normal start and
additionally opens a free [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/):

- On the first run it downloads `cloudflared` into the hidden game folder `.cloudflared` (nothing is installed on the system).
- It prints a public link like `https://random-words.trycloudflare.com`, copies it to the clipboard and shows it in
  the lobby under "Mitspieler öffnen". Players can join from any network.
- **Anyone who has the link can join**, so only share it with your players. The link changes on every start and
  stops working when the window is closed.
- The connection goes through the internet, so the game may feel a little less smooth than in the local Wi-Fi.

## Playing against bots

Only the **host** sees the panel **"Bot hinzufügen"** (add bot) in the lobby:

![Lobby with the bot panel, a rule bot (TAKTIK · MITTEL) and an AI bot (KI)](docs/images/lobby-bots.png)

| UI element (German) | Meaning |
|---|---|
| **Leicht / Mittel / Schwer** | Difficulty easy / medium / hard (for the rule-based bot) |
| **Taktik-Bot** | Adds a rule-based bot ("tactics bot") with the selected difficulty |
| **KI-Bot** | Adds the AI bot (trained neural network). Only enabled if a trained model `ml/models/model.json` exists |

- Bots appear in the player list with a badge: **TAKTIK · Leicht/Mittel/Schwer** for rule-based bots and **KI**
  ("KI" = *künstliche Intelligenz*, artificial intelligence) for the AI bot.
  They get names like "Bot Alpha", "Bot Bravo", …
- The host can remove a bot with the **×** button next to it.
- Bots count as players: the lobby holds at most 8 players including bots. One human plus one bot is enough
  to start a free-for-all match; team mode needs at least 4 players (bots included).
- A bot can never become host. When the last human leaves, all bots are removed.

---

## Controls and rules

| Action | Keys |
|---|---|
| Turn | ← → or A D |
| Forward / backward | ↑ ↓ or W S |
| Fire | Space (hold = continuous fire) |

- **One hit destroys a tank.** The shooter gets one point.
- Respawn after **3 seconds** at a free spawn point far away from others, then **2 seconds of protection** (the tank blinks).
- Bullets **bounce once** off walls. After the bounce your own bullet can hit you.
- At most **3 own bullets** at the same time, with a short cooldown between shots.
- Every match has a **new random arena**, mirror-symmetric and therefore fair.
- About every 10 seconds a **power-up** appears (max. 3 at once), each lasts 8 seconds:
  **shield** (absorbs one hit), **rapid fire** (shorter cooldown, up to 6 bullets), **speed** (faster driving and turning).
- **Modes:** "Alle gegen alle" (free-for-all) or "2 Teams (zufällig)" (two random teams, cyan and orange, at least 4 players,
  no friendly fire).
- **Win condition:** kills (5, 10, 15, 20 or 30; in team mode the team's kills count) or time limit (3, 5 or 10 minutes).
- If you switch windows, all keys are released automatically.

---

## Machine-learning pipeline

### Setup

```bash
npm install
pip install -r ml/requirements.txt      # numpy, pandas, scikit-learn, matplotlib
```

### Run everything

```bash
npm run ml:pipeline        # = bash ml/run_pipeline.sh
```

The script runs these steps (you can also run them one by one):

```bash
# 1. Data collection: the hard rule bot plays 400 headless matches and is recorded
node ml/record.js --matches 400 --mode expert
# 2. Training on expert data (baseline, decision tree, MLP) + offline evaluation + export
python3 ml/train.py --data ml/data/expert.csv --tag expert
# 3. DAgger iteration: the ML bot plays, the expert labels the visited states, retrain
node ml/record.js --matches 200 --mode dagger
python3 ml/train.py --data ml/data/expert.csv ml/data/dagger.csv --tag dagger
# 4. Online evaluation: tournament with 200 duels per pairing, for both models
node ml/evaluate.js --matches 200 --model ml/models/model_expert.json --out ml/results/evaluation_expert.json
node ml/evaluate.js --matches 200 --model ml/models/model_dagger.json --out ml/results/evaluation_dagger.json
python3 ml/plot_evaluation.py
# 5. Deployment: the expert model performed better online, so it becomes the game model
cp ml/models/model_expert.json ml/models/model.json
```

Short npm aliases: `npm run ml:record`, `npm run ml:train`, `npm run ml:evaluate`.

The full CSV files (`ml/data/expert.csv`, `ml/data/dagger.csv`, about 110 MB together) are **not in Git**
(see `.gitignore`), because they can be regenerated exactly with the seeds above.
`ml/data/sample_expert.csv` contains the first 2,000 rows as an example of the data format.
The trained models (`ml/models/*.json`) and all results (`ml/results/`) are in the repository,
so the AI bot works directly after cloning, without Python.

---

## Results (summary)

All numbers come from `ml/results/metrics_*.json` and `ml/results/evaluation_*.json`.
The full discussion is in [docs/CRISP-DM.md](docs/CRISP-DM.md).

**Data:** 400 expert matches → 444,655 samples, 31 features, 5 labels (keys). After removing 113,837 duplicate rows,
the data was split by whole matches into 234,543 / 50,068 / 46,207 rows (train / validation / test).

![Data overview](ml/results/data_overview_expert.png)

**Offline evaluation** (test set, expert model, how well does the model imitate the expert?):

| Model | Macro F1 | F1 "fire" | Exact match | Hamming loss |
|---|---|---|---|---|
| Majority baseline | 0.163 | 0.000 | 0.456 | 0.169 |
| Decision tree (max depth 14) | 0.834 | 0.586 | 0.896 | 0.030 |
| **MLP 64-64 (deployed)** | 0.810 | 0.587 | 0.849 | 0.040 |

The "fire" key is the hardest label because it is rare: it is pressed in only 1.27 % of the samples (class imbalance).

![F1 per key, expert model](ml/results/f1_per_key_expert.png)

**Online evaluation** (200 duels per pairing, first to 5 kills, seeds never used for training):

| Pairing | Win rate (expert model, deployed) | Win rate (DAgger model) |
|---|---|---|
| ML bot vs random bot | 98.5 % (197 W / 0 L / 3 D) | 93.5 % |
| ML bot vs rule bot easy | 100 % | 99.5 % |
| ML bot vs rule bot medium | 99.5 % | 97.5 % |
| **ML bot vs rule bot hard** | **73.0 %** (146 W / 54 L) | 58.0 % (116 W / 84 L) |
| Rule bot hard vs random (reference) | 100 % | – |
| Rule bot hard vs medium (reference) | 98.0 % | – |

![Tournament win rates](ml/results/tournament_win_rates.png)

**Key findings**

1. The MLP imitates the expert well (macro F1 0.810), slightly below the decision tree (0.834).
   The MLP was still chosen for the game (see [docs/CRISP-DM.md](docs/CRISP-DM.md#4-modeling)).
2. The deployed AI bot beats its own teacher, the hard rule bot, in 73 % of the duels. A likely reason:
   the AI bot decides every tick, the hard rule bot only every second tick. This is a measured result for this setup,
   not a general guarantee.
3. The DAgger iteration improved the **offline** F1 (0.817 vs 0.810) but made the **online** win rate against the
   hard bot **worse** (58.0 % vs 73.0 %). Lesson: offline metrics are not the same as real performance.
   Therefore the expert-only model is deployed.

---

## Tests

```bash
npm test
```

`npm test` runs `node test/bots.test.js && node test/test.js`, that is two test files:

- **`test/bots.test.js`** – 6 unit tests for the bot module and the ML output: ray casting and line of sight,
  BFS path finding, the feature vector (fixed length, finite values, same order as `FEATURE_NAMES`), the trained model
  (matching feature list, 5 probabilities, valid key bits), reproducibility of the simulation (same seed → identical match),
  and that the rule bot and the ML bot clearly beat the random baseline.
- **`test/test.js`** – 14 integration tests: the test starts its own server and connects simulated players over WebSocket.
  It checks maps (symmetry, reachability, free spawn zones), lobby rules, game mechanics (movement, shooting, bouncing,
  hits, respawn, power-ups), team mode, end of game, disconnects, load with 8 players, and the bots in the lobby
  (add/remove, host rights, a rule bot that moves, shoots and wins). The output of this file is in German.

---

## Repository structure

```
tank-arena/
├── Tank Arena starten.command   double-click start (macOS)
├── package.json                 npm scripts (start, test, ml:*), only dependency: ws
├── server/
│   ├── index.js                 HTTP server (serves client/) + WebSocket server, shows LAN address
│   ├── room.js                  lobby: players, host, settings, teams, bots, phases
│   ├── game.js                  authoritative game simulation (60 ticks/s), accepts bot controllers
│   ├── map.js                   random mirror-symmetric arena with flood-fill check
│   ├── constants.js             all game values (speed, bullets, power-ups, colors, key bits)
│   ├── sim.js                   headless matches with seeded PRNG (for data, evaluation, tests)
│   └── bots/
│       ├── index.js             createBot() factory, bot contract
│       ├── perception.js        ray casting, line of sight, BFS path finding, threats
│       ├── observation.js       31-feature vector (shared by training and inference)
│       ├── ruleBot.js           rule-based expert (state machine, 3 difficulties)
│       ├── randomBot.js         random baseline
│       └── mlBot.js             MLP forward pass in plain JavaScript
├── client/                      browser client (HTML, CSS, canvas rendering, lobby UI)
├── ml/
│   ├── record.js                data collection (expert / DAgger)
│   ├── train.py                 data understanding, preparation, modeling, offline evaluation, export
│   ├── evaluate.js              online evaluation (tournament)
│   ├── plot_evaluation.py       tournament chart
│   ├── run_pipeline.sh          complete pipeline
│   ├── requirements.txt         Python packages
│   ├── data/                    sample_expert.csv (full CSVs are generated)
│   ├── models/                  model_expert.json, model_dagger.json, model.json (deployed)
│   └── results/                 metrics, evaluation results, charts
├── docs/                        CRISP-DM, architecture, quality, exam preparation
└── test/
    ├── bots.test.js             unit tests: perception, features, model, simulation, bots
    └── test.js                  integration tests: server, lobby, game, bots (German output)
```

---

## Troubleshooting

**Other players see "cannot connect"**

The server window prints `✓ Gerät 192.168.… hat den Server erreicht.` ("device … reached the server") for every
device that reaches it. If this line does not appear, the request never arrives. Check in this order:

1. **Firewall:** The start script checks the macOS firewall and offers to allow node. Manually:
   **System Settings → Network → Firewall → Options**, set **node** to "Allow incoming connections" and switch off
   "Block all incoming connections". For a test you can switch the firewall off for a moment.
2. **Correct address:** Use the address from the lobby (top right) **with `http://`** and **`:3000`**,
   for example `http://192.168.178.23:3000`. If it does not work, try the shown alternatives.
3. **Same Wi-Fi:** All devices must be in the same network (not one in the guest network).
4. **Guest Wi-Fi / client isolation:** Guest, hotel, school and company networks often block connections between devices.
   Use a normal home Wi-Fi or a phone hotspot. On a FRITZ!Box enable "devices shown under Wi-Fi may communicate with each other".
5. **VPN:** An active VPN can block the local network. Switch it off for a moment.
6. **Test on the server computer:** If the LAN address (not `localhost`) works on the server computer itself, the server is fine
   and the problem is the firewall or the Wi-Fi.

| Problem | Solution |
|---|---|
| Double-click on the `.command` file: "no permission" | Run once in the game folder: `chmod +x "Tank Arena starten.command"` |
| Node.js download fails | Install Node.js (LTS) from <https://nodejs.org> and start again |
| `Port 3000 ist schon belegt` (port already in use) | Is the server already running? Otherwise use another port: `PORT=3001 npm start` |
| Several addresses are shown | Usually the first one (Wi-Fi, `en0`) is correct; otherwise try the others |
| "Verbindung zum Server verloren" (connection lost) | Restart the server and reload the page |
| "KI-Bot" button is disabled | No trained model found: run the ML pipeline or restore `ml/models/model.json`. A model that appears while the server runs is used for new bots without a restart; the button becomes active with the next lobby update |
| Game stutters | Close other programs/tabs. Use a current browser (Safari 16.2+ or Chrome 111+) |
| Change game values | All values are in `server/constants.js` |

---

## License

No license has been specified for this project yet.
