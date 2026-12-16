#!/usr/bin/env bash
# Builds Chating on this computer and deploys it to cPanel hosting that runs Node.js apps with Passenger.
#
# Why build here: Next.js 16's compiler needs glibc 2.29+, and many cPanel servers have an older one.
# The built app (Next.js "standalone" output) runs fine there; only building doesn't.
#
# Usage (Git Bash on Windows, or any Unix shell), from the repository:
#   CHATING_SSH=user@host [CHATING_SSH_KEY=~/.ssh/key] [CHATING_SSH_PORT=22] [CHATING_SKIP_TEST=1] scripts/deploy-cpanel.sh [git ref]
# It deploys a committed version (default HEAD); uncommitted changes are not included.
#
# On the server (one-time setup: README, "Deploy to cPanel"):
#   ~/chating-app            the app (Passenger's app root); ~/chating-app/.env holds the settings
#   ~/chating-data           users, chats, settings, stored files (linked as ~/chating-app/data)
#   ~/chating-app.previous   the version before, to go back to:  mv ~/chating-app ~/chating-app.bad &&
#                            mv ~/chating-app.previous ~/chating-app && touch ~/chating-app/tmp/restart.txt
set -euo pipefail

: "${CHATING_SSH:?Set CHATING_SSH=user@host (the SSH login of the cPanel account)}"
REF="${1:-HEAD}"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=20 -p "${CHATING_SSH_PORT:-22}")
SCP_OPTS=(-o BatchMode=yes -o ConnectTimeout=20 -P "${CHATING_SSH_PORT:-22}")
if [ -n "${CHATING_SSH_KEY:-}" ]; then
  SSH_OPTS+=(-i "$CHATING_SSH_KEY")
  SCP_OPTS+=(-i "$CHATING_SSH_KEY")
fi

REPO="$(git rev-parse --show-toplevel)"
COMMIT="$(git -C "$REPO" rev-parse --short "$REF")"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "== Building $COMMIT"
git clone -q "$REPO" "$WORK/src"
git -C "$WORK/src" checkout -q "$COMMIT"
cd "$WORK/src"
npm ci --no-audit --no-fund
NEXT_TELEMETRY_DISABLED=1 npx next build

OUT=.next/standalone
cp -r .next/static "$OUT/.next/static"
if [ -d public ]; then cp -r public "$OUT/public"; fi
cp scripts/cpanel-start.js "$OUT/start.js"
echo "$COMMIT" > "$OUT/VERSION"
# Turbopack reaches some packages through links named .next/node_modules/<package>-<hash>. Built here,
# they point at paths of this computer, so only their names are shipped and the server makes them again.
if [ -d "$OUT/.next/node_modules" ]; then
  (cd "$OUT/.next" && find node_modules -mindepth 1 -maxdepth 2 -type l | sed 's#^node_modules/##' > node_modules.links)
  rm -rf "$OUT/.next/node_modules"
fi
tar -czf "$WORK/chating.tgz" -C "$OUT" .
echo "== Bundle: $(du -h "$WORK/chating.tgz" | cut -f1)"

echo "== Uploading"
scp -q "${SCP_OPTS[@]}" "$WORK/chating.tgz" "$CHATING_SSH:chating-release.tgz"

echo "== Installing on the server"
ssh -T "${SSH_OPTS[@]}" "$CHATING_SSH" "SKIP_TEST=${CHATING_SKIP_TEST:-0} bash -s" <<'REMOTE'
set -euo pipefail
NODE="$HOME/nodejs/bin/node"
[ -x "$NODE" ] || NODE="$(command -v node)"
NEW="$HOME/chating-app.new"
rm -rf "$NEW" && mkdir "$NEW"
tar -xzf "$HOME/chating-release.tgz" -C "$NEW" && rm "$HOME/chating-release.tgz"

# The package links (see above), relative so they work wherever the folder is.
if [ -f "$NEW/.next/node_modules.links" ]; then
  mkdir -p "$NEW/.next/node_modules"
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    pkg="${name%-*}" # drop the -<hash>
    case "$name" in
      */*) mkdir -p "$NEW/.next/node_modules/${name%%/*}" && ln -s "../../../node_modules/$pkg" "$NEW/.next/node_modules/$name" ;;
      *) ln -s "../../node_modules/$pkg" "$NEW/.next/node_modules/$name" ;;
    esac
  done < "$NEW/.next/node_modules.links"
fi

# Start it once on a spare port with an empty data folder (never the real data or settings)
# and make sure pages answer, before switching. Shared hosting often allows only a few dozen threads
# for the whole account (other apps and PHP jobs included), so the test copy uses as few as Node can.
if [ "${SKIP_TEST:-}" = "1" ]; then
  echo "Skipping the test start (CHATING_SKIP_TEST=1)."
else
  PORT=$((20000 + RANDOM % 20000))
  cd "$NEW"
  PORT=$PORT HOSTNAME=127.0.0.1 UV_THREADPOOL_SIZE=1 timeout 40 "$NODE" --v8-pool-size=1 server.js > "$NEW/smoke.log" 2>&1 < /dev/null &
  TEST_PID=$! # only this test copy is stopped below, never another app on the account
  cd "$HOME"
  ok=""
  for _ in $(seq 1 30); do
    sleep 1
    code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/login" || true)"
    if [ "$code" = "200" ]; then ok=1; break; fi
    kill -0 "$TEST_PID" 2>/dev/null || break # it already stopped
  done
  kill "$TEST_PID" 2>/dev/null || true
  wait "$TEST_PID" 2>/dev/null || true
  rm -rf "$NEW/data"
  if [ -z "$ok" ]; then
    if grep -qE "uv_thread_create|Resource temporarily unavailable|pthread_create" "$NEW/smoke.log"; then
      echo "The hosting account is at its process/thread limit (other apps and PHP jobs use it too), so the"
      echo "new version couldn't be test-started. Nothing was changed. Try again in a minute, or run with"
      echo "CHATING_SKIP_TEST=1 to install without the test start."
      exit 2
    fi
    echo "The new version didn't start; nothing was changed. Its output:"
    tail -n 30 "$NEW/smoke.log"
    exit 1
  fi
  rm -f "$NEW/smoke.log"
fi

# Real data and settings, then switch (Passenger restarts the app on its next request).
ln -s "$HOME/chating-data" "$NEW/data"
if [ -f "$HOME/chating-app/.env" ]; then cp -p "$HOME/chating-app/.env" "$NEW/.env"; else echo "Note: no ~/chating-app/.env yet: create it (README)."; fi
mkdir -p "$NEW/tmp"
rm -rf "$HOME/chating-app.previous"
if [ -d "$HOME/chating-app" ]; then mv "$HOME/chating-app" "$HOME/chating-app.previous"; fi
mv "$NEW" "$HOME/chating-app"
touch "$HOME/chating-app/tmp/restart.txt"
echo "Installed $(cat "$HOME/chating-app/VERSION")."
REMOTE

echo "== Done. Open the site once so Passenger starts the new version."
