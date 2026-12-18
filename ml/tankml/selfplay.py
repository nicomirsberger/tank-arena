"""Elite: Lernen aus den eigenen Partien (gewichtetes Nachahmungslernen aus Selbstspiel).

Ablauf einer Runde: Der aktuelle Elite spielt viele Partien. Jeder seiner Züge bekommt eine Bewertung G aus dem,
was in den nächsten Sekunden passiert (eigener Abschuss +1, eigener Tod -1, je weiter weg, desto weniger).
Daraus wird ein Gewicht: Züge vor einem Abschuss zählen mehr, Züge vor dem eigenen Tod weniger. Ein neues Modell
lernt die Züge des Besitzers (Gewicht 1) und diese gewichteten Züge. Es wird nur übernommen, wenn es auf festen
Testpartien mindestens so gut ist wie das bisherige.
"""
import numpy as np

HALF_LIFE = 1.0     # s: nach dieser Zeit zählt ein Ereignis nur noch halb
WINDOW = 3.0        # s: spätere Ereignisse zählen gar nicht
BETA = 0.5          # Temperatur der Gewichte (kleiner = stärkere Unterschiede)
W_MAX = 20.0        # höchstes Gewicht eines Zuges
SELF_SHARE = 0.5    # Anteil der Selbstspiel-Züge am gesamten Trainingsgewicht
KEEP_ROUNDS = 3     # Selbstspiel-Daten der letzten Runden bleiben im Training
ROUNDS = 10
MATCHES = 200
SECONDS = 60
BENCH = 40


def credit(t, events, half_life=HALF_LIFE, window=WINDOW):
    """Bewertung G je Zug zur Zeit t: Summe s * 0,5^((t_e - t) / half_life) über Ereignisse mit t < t_e <= t + window.

    `events`: Liste (t_e, s) des lernenden Panzers (s = +1 Abschuss, -1 eigener Tod)."""
    t = np.asarray(t, dtype=float)
    G = np.zeros(len(t))
    for t_e, s in events:
        dt = float(t_e) - t
        inside = (dt > 0) & (dt <= window + 1e-9)
        G[inside] += float(s) * 0.5 ** (dt[inside] / half_life)
    return G


def learner_events(events_df, tank):
    """Ereignisse eines Panzers aus `Recording.events`: Abschuss eines anderen +1, eigener Tod (auch Selbsttreffer) -1."""
    out = []
    if events_df is None or not len(events_df):
        return out
    for t, name, data in zip(events_df['t'], events_df['name'], events_df['data']):
        if name != 'kill' or not isinstance(data, dict):
            continue
        if data.get('victim') == tank:
            out.append((t, -1.0))
        elif data.get('killer') == tank:
            out.append((t, 1.0))
    return out


def round_weights(G, beta=BETA, w_max=W_MAX):
    """Gewichte w = clip(exp((G - mittel(G)) / beta), 0, w_max); ohne Unterschiede alle genau 1."""
    G = np.asarray(G, dtype=float)
    if not len(G):
        return G.copy()
    A = G - G.mean()
    return np.clip(np.exp(np.minimum(A / beta, np.log(w_max) + 1)), 0.0, w_max)
