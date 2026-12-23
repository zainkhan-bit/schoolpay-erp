#!/usr/bin/env bash
# Waits until the ClamAV container scans with the signatures it has just downloaded: clamd starts with the older ones inside the image.
# Without an update, signatures up to 7 days old are accepted. With older ones it fails, and the uploads stay closed until the next run.
# Usage: scripts/fresh-signatures.sh <container> [seconds to wait]
set -euo pipefail
container=$1 limit=$((SECONDS + ${2:-240}))
ask() { local fd line; exec {fd}<>"/dev/tcp/${CLAMD_HOST:-127.0.0.1}/${CLAMD_PORT:-3310}" && printf 'n%s\n' "$1" >&"$fd" && IFS= read -r -t 60 line <&"$fd" && exec {fd}>&- && echo "$line"; }
while ((SECONDS < limit)); do
  # Not "grep -q": it closes the pipe early, which pipefail reports as a failure.
  if docker logs "$container" 2>&1 | grep -E 'daily(\.c[lv]d)? (updated|database is up-to-date)' >/dev/null; then
    using=$(ask VERSION || true)
    if [[ -n $using && $using == "$(docker exec "$container" freshclam --version)" ]]; then echo "Signatures in use: $using"; exit 0; fi
    ask RELOAD >/dev/null || true
  fi
  sleep 5
done
using=$(ask VERSION)
made=$(date -d "${using##*/}" +%s)
echo "No update arrived. Signatures in use: $using"
((made > $(date +%s) - 7 * 86400))
