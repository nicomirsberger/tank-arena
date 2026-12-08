#!/bin/bash
# Tank Arena mit Online-Link starten (Cloudflare-Tunnel).
# Für Netze, in denen Mitspieler die WLAN-Adresse nicht erreichen (z. B. Schul-WLAN).
# Jeder, der den Link hat, kann beitreten. Beenden: Fenster schließen.
cd "$(dirname "$0")" || exit 1
TANK_ONLINE=1 exec "./Tank Arena starten.command"
