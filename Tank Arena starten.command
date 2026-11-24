#!/bin/bash
# ============================================================================
#  Tank Arena – Start per Doppelklick (macOS)
#
#  Was dieses Skript macht:
#   1. Prüft, ob Node.js (ab Version 18) vorhanden ist. Falls nicht, wird nach
#      Rückfrage eine portable Version in den Spielordner (.node/) geladen –
#      ohne Installation und ohne Administratorrechte. Die Prüfsumme wird
#      kontrolliert.
#   2. Installiert beim ersten Start die Abhängigkeit (ws).
#   3. Startet den Server und öffnet das Spiel im Browser.
#
#  Beenden: dieses Fenster schließen (oder Ctrl + C drücken).
# ============================================================================

cd "$(dirname "$0")" || exit 1
ROOT="$(pwd)"
PORT="${PORT:-3000}"
NODE_VERSION="v22.11.0"
URL="http://localhost:$PORT"

# Beim Start per Doppelklick fehlen oft Homebrew-Pfade – daher ergänzen
export PATH="$ROOT/.node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"

# ---------------------------------------------------------------- Hilfsfunktionen

# Hinweisfenster mit OK-Button
meldung() {
  osascript -e "display dialog \"$1\" with title \"Tank Arena\" buttons {\"OK\"} default button \"OK\" with icon caution" >/dev/null 2>&1
}

# Ja/Nein-Fenster: gibt 0 zurück, wenn der zweite Button gewählt wurde
frage() {
  osascript -e "display dialog \"$1\" with title \"Tank Arena\" buttons {\"Abbrechen\", \"$2\"} default button \"$2\" cancel button \"Abbrechen\"" >/dev/null 2>&1
}

fehler() {
  echo ""
  echo "  FEHLER: $1"
  echo ""
  echo "  Dieses Fenster kann geschlossen werden."
  meldung "$1"
  exit 1
}

node_ok() {
  command -v node >/dev/null 2>&1 || return 1
  local major
  major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null)" || return 1
  [ "${major:-0}" -ge 18 ] 2>/dev/null
}

server_laeuft() {
  curl -fs -o /dev/null --max-time 1 "$URL/"
}

# Lädt eine portable Node.js-Version nach .node/ (nur im Spielordner)
node_herunterladen() {
  local arch name base tmp expected actual
  case "$(uname -m)" in
    arm64) arch="arm64" ;;
    x86_64) arch="x64" ;;
    *) fehler "Unbekannter Prozessor-Typ: $(uname -m)" ;;
  esac
  name="node-$NODE_VERSION-darwin-$arch"
  base="https://nodejs.org/dist/$NODE_VERSION"
  tmp="$(mktemp -d)"

  echo "  Lade Node.js $NODE_VERSION herunter (ca. 45 MB) ..."
  curl -fL --progress-bar -o "$tmp/$name.tar.gz" "$base/$name.tar.gz" \
    || fehler "Node.js konnte nicht heruntergeladen werden. Besteht eine Internetverbindung?"
  curl -fsSL -o "$tmp/SHASUMS256.txt" "$base/SHASUMS256.txt" \
    || fehler "Die Prüfsummen-Datei von Node.js konnte nicht geladen werden."

  expected="$(grep " $name.tar.gz\$" "$tmp/SHASUMS256.txt" | awk '{print $1}')"
  actual="$(shasum -a 256 "$tmp/$name.tar.gz" | awk '{print $1}')"
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    rm -rf "$tmp"
    fehler "Der Node.js-Download ist beschädigt (Prüfsumme stimmt nicht). Bitte erneut versuchen."
  fi

  echo "  Entpacke Node.js ..."
  rm -rf "$ROOT/.node"
  mkdir -p "$ROOT/.node"
  tar -xzf "$tmp/$name.tar.gz" -C "$ROOT/.node" --strip-components 1 \
    || fehler "Node.js konnte nicht entpackt werden."
  rm -rf "$tmp"
}

# ---------------------------------------------------------------- Ablauf

clear
echo ""
echo "  ████  TANK ARENA  ████"
echo ""

# Läuft der Server schon (z. B. in einem anderen Fenster)? Dann nur Browser öffnen.
if server_laeuft; then
  echo "  Der Server läuft bereits – öffne das Spiel im Browser."
  open "$URL"
  sleep 1
  exit 0
fi

# 1. Node.js
if ! node_ok; then
  if frage "Für Tank Arena wird Node.js benötigt, ist auf diesem Mac aber nicht installiert.\n\nSoll Node.js jetzt automatisch heruntergeladen werden (ca. 45 MB)? Es wird nur in den Spielordner gelegt, nichts wird am System verändert." "Herunterladen"; then
    node_herunterladen
  else
    fehler "Ohne Node.js kann der Server nicht starten. Alternativ: Node.js (LTS) von nodejs.org installieren und erneut starten."
  fi
  node_ok || fehler "Node.js konnte nicht eingerichtet werden."
fi
echo "  Node.js $(node -v) gefunden."

# 2. Abhängigkeit (ws) beim ersten Start installieren
if [ ! -f "$ROOT/node_modules/ws/package.json" ]; then
  echo "  Erster Start: installiere Abhängigkeiten ..."
  npm install --no-audit --no-fund --loglevel=error \
    || fehler "Die Installation ist fehlgeschlagen. Besteht eine Internetverbindung?"
fi

# 3. Server starten
node server/index.js &
SERVER_PID=$!
# Fenster schließen / Ctrl + C => Server mit beenden
trap 'kill $SERVER_PID 2>/dev/null' EXIT HUP INT TERM

# Warten, bis der Server antwortet, dann Browser öffnen
for _ in $(seq 1 75); do
  if server_laeuft; then
    open "$URL"
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    trap - EXIT
    fehler "Der Server konnte nicht starten (Details stehen in diesem Fenster). Läuft das Spiel vielleicht schon oder ist Port $PORT belegt?"
  fi
  sleep 0.2
done

wait "$SERVER_PID"
