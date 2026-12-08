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
#  Online-Modus (TANK_ONLINE=1, siehe "Tank Arena online starten.command"):
#   Startet zusätzlich einen Cloudflare-Tunnel. Mitspieler können dann über
#   einen öffentlichen https-Link beitreten, auch wenn das WLAN Verbindungen
#   zwischen Geräten blockiert (z. B. Schul-WLAN). Jeder mit dem Link kann beitreten.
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

# Prüft die macOS-Firewall und bietet eine Freigabe für Node.js an.
# Ohne Freigabe können andere Macs den Server nicht erreichen
# ("Verbindung kann nicht hergestellt werden").
firewall_pruefen() {
  local fw="${TANK_FW:-/usr/libexec/ApplicationFirewall/socketfilterfw}"
  local nodebin state blockall app_ok
  [ -x "$fw" ] || return 0
  state="$("$fw" --getglobalstate 2>/dev/null)"
  if ! echo "$state" | grep -qi "enabled"; then
    echo "  macOS-Firewall: aus – Mitspieler können verbinden."
    return 0
  fi

  nodebin="$(node -p 'process.execPath')"
  blockall=0
  "$fw" --getblockall 2>/dev/null | grep -qiE "enabled|set to block all" && blockall=1
  app_ok=0
  "$fw" --getappblocked "$nodebin" 2>/dev/null | grep -qi "permitted" && app_ok=1

  if [ "$blockall" = 0 ] && [ "$app_ok" = 1 ]; then
    echo "  macOS-Firewall: an, Node.js ist freigegeben."
    return 0
  fi

  echo "  macOS-Firewall: blockiert eingehende Verbindungen zu Node.js."
  if ! frage "Die macOS-Firewall blockiert Verbindungen von anderen Macs. Deshalb sehen Mitspieler nur 'Verbindung kann nicht hergestellt werden'.\n\nSoll Tank Arena Node.js in der Firewall freigeben? macOS fragt dazu nach deinem Mac-Passwort." "Freigeben"; then
    echo "  Firewall-Freigabe übersprungen – Mitspieler können evtl. nicht verbinden."
    return 0
  fi

  if osascript - "$fw" "$nodebin" "$blockall" >/dev/null 2>&1 <<'APPLESCRIPT'
on run argv
  set fw to quoted form of (item 1 of argv)
  set nb to quoted form of (item 2 of argv)
  set cmd to fw & " --add " & nb & " && " & fw & " --unblockapp " & nb
  if (item 3 of argv) is "1" then set cmd to fw & " --setblockall off && " & cmd
  do shell script cmd with administrator privileges
end run
APPLESCRIPT
  then
    echo "  ✓ Node.js wurde in der Firewall freigegeben."
  else
    echo "  Firewall-Freigabe abgebrochen oder fehlgeschlagen."
    meldung "Die Firewall-Freigabe hat nicht geklappt. Du kannst sie von Hand setzen: Systemeinstellungen > Netzwerk > Firewall > Optionen > Node.js auf 'Eingehende Verbindungen erlauben' stellen (bzw. 'Alle eingehenden Verbindungen blockieren' ausschalten)."
  fi
}

# Lädt cloudflared (Cloudflare-Tunnel) nach .cloudflared/ (nur im Spielordner)
cloudflared_holen() {
  command -v cloudflared >/dev/null 2>&1 && return 0
  local arch tmp
  case "$(uname -m)" in
    arm64) arch="arm64" ;;
    x86_64) arch="amd64" ;;
    *) fehler "Unbekannter Prozessor-Typ: $(uname -m)" ;;
  esac
  tmp="$(mktemp -d)"
  echo "  Lade cloudflared herunter (einmalig, ca. 20 MB) ..."
  curl -fL --progress-bar -o "$tmp/cf.tgz" \
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-$arch.tgz" \
    || fehler "cloudflared konnte nicht heruntergeladen werden. Besteht eine Internetverbindung?"
  mkdir -p "$ROOT/.cloudflared/bin"
  tar -xzf "$tmp/cf.tgz" -C "$ROOT/.cloudflared/bin" || fehler "cloudflared konnte nicht entpackt werden."
  chmod +x "$ROOT/.cloudflared/bin/cloudflared"
  rm -rf "$tmp"
}

# Startet den Tunnel und setzt PUBLIC_URL (https://....trycloudflare.com)
tunnel_starten() {
  cloudflared_holen
  local log="$ROOT/.cloudflared/tunnel.log"
  mkdir -p "$ROOT/.cloudflared"
  : > "$log"
  echo "  Starte Online-Tunnel ..."
  cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" > "$log" 2>&1 &
  TUNNEL_PID=$!
  trap 'kill $TUNNEL_PID 2>/dev/null' EXIT
  for _ in $(seq 1 60); do
    PUBLIC_URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$log" | head -1)"
    [ -n "$PUBLIC_URL" ] && break
    kill -0 "$TUNNEL_PID" 2>/dev/null || break
    sleep 0.5
  done
  if [ -z "$PUBLIC_URL" ]; then
    kill "$TUNNEL_PID" 2>/dev/null
    TUNNEL_PID=""
    echo "  Online-Tunnel konnte nicht gestartet werden – es geht nur im WLAN weiter."
    meldung "Der Online-Link konnte nicht erstellt werden (Internet oder Cloudflare nicht erreichbar). Das Spiel startet trotzdem, Mitspieler können nur im selben WLAN beitreten."
    return 0
  fi
  export PUBLIC_URL
  printf '%s' "$PUBLIC_URL" | pbcopy 2>/dev/null
  echo "  ✓ Online-Link: $PUBLIC_URL (in die Zwischenablage kopiert)"
}

# ---------------------------------------------------------------- Ablauf

clear
echo ""
echo "  ████  TANK ARENA  ████"
echo ""

# Läuft der Server schon (z. B. in einem anderen Fenster)? Dann nur Browser öffnen.
if server_laeuft; then
  if [ "${TANK_ONLINE:-0}" = 1 ]; then
    fehler "Tank Arena läuft schon in einem anderen Fenster. Bitte dieses Fenster zuerst schließen und dann den Online-Start erneut öffnen."
  fi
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

# 3. Firewall prüfen (nur macOS)
firewall_pruefen

# 4. Optional: Online-Tunnel
TUNNEL_PID=""
if [ "${TANK_ONLINE:-0}" = 1 ]; then
  tunnel_starten
fi

# 5. Server starten
node server/index.js &
SERVER_PID=$!
# Fenster schließen / Ctrl + C => Server (und Tunnel) mit beenden
trap 'kill $SERVER_PID $TUNNEL_PID 2>/dev/null' EXIT HUP INT TERM

# Warten, bis der Server antwortet, dann Browser öffnen
for _ in $(seq 1 75); do
  if server_laeuft; then
    open "$URL"
    break
  fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    kill $TUNNEL_PID 2>/dev/null; trap - EXIT
    fehler "Der Server konnte nicht starten (Details stehen in diesem Fenster). Läuft das Spiel vielleicht schon oder ist Port $PORT belegt?"
  fi
  sleep 0.2
done

wait "$SERVER_PID"
