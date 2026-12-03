#!/bin/bash
# Double-click to start Grocery AI:
#   1. opens Ollama (the on-device AI) if it isn't running,
#   2. starts the app server with a public tunnel so phones can connect,
#   3. opens the status dashboard in your browser.
# Leave the Terminal window open while you use the app. Closing it, or pressing Ctrl+C,
# stops the app server and the tunnel. (Ollama keeps running; quit it from the menu bar.)

cd "$(dirname "$0")" || exit 1
PORT="${PORT:-3000}"
DASHBOARD="http://localhost:$PORT/admin"
OLLAMA="http://localhost:11434/api/version"

pause_and_exit() {
  echo
  read -r -p "Press Return to close this window."
  exit 1
}

echo "=== Grocery AI ==="

# Already running? Just show the dashboard.
if curl -sf -o /dev/null -m 2 "$DASHBOARD"; then
  echo "Grocery AI is already running. Opening the dashboard."
  open "$DASHBOARD"
  exit 0
fi

# Node.js (installed with nvm)
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
if ! command -v node >/dev/null; then
  echo "Node.js isn't installed. See the setup steps in the README."
  pause_and_exit
fi
if [ ! -x node_modules/.bin/tsx ]; then
  echo "Installing dependencies (first run only)..."
  npm install --legacy-peer-deps || pause_and_exit
fi

# Ollama
if ! curl -sf -o /dev/null -m 2 "$OLLAMA"; then
  echo "Opening Ollama..."
  if ! open -a Ollama 2>/dev/null; then
    echo "Couldn't open Ollama. Install it from https://ollama.com, then try again."
    pause_and_exit
  fi
  for _ in $(seq 1 60); do curl -sf -o /dev/null -m 1 "$OLLAMA" && break; sleep 1; done
fi

# App server + tunnel. The server starts the tunnel itself and stops it when it exits.
echo "Starting the app server and tunnel..."
START_TUNNEL=1 node_modules/.bin/tsx server.ts &
SERVER_PID=$!

stop_all() {
  echo
  echo "Stopping Grocery AI..."
  kill "$SERVER_PID" 2>/dev/null
  wait "$SERVER_PID" 2>/dev/null
  exit 0
}
trap stop_all INT TERM HUP

for _ in $(seq 1 90); do
  curl -sf -o /dev/null -m 1 "$DASHBOARD" && break
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "The app server stopped unexpectedly. See the messages above."
    pause_and_exit
  fi
  sleep 1
done
open "$DASHBOARD"

echo
echo "Dashboard: $DASHBOARD"
echo "Leave this window open while you use the app."
echo "Close it, or press Ctrl+C, to stop the app server and the tunnel."
echo
wait "$SERVER_PID"
