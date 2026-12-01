#!/usr/bin/env bash
# One-time GitHub Pages setup. Requires: `gh auth login` (free GitHub account).
# Creates a PUBLIC repo named chess-duo under the logged-in account, pushes main,
# and turns on Pages with the GitHub Actions workflow in .github/workflows/pages.yml.
set -euo pipefail
cd "$(dirname "$0")/.."
gh auth status >/dev/null
OWNER=$(gh api user -q .login)
if ! gh repo view "$OWNER/chess-duo" >/dev/null 2>&1; then
  gh repo create "$OWNER/chess-duo" --public --source . --remote origin --push \
    --description "Two-player chess PWA: phone to phone over WebRTC, or pass & play"
else
  git remote get-url origin >/dev/null 2>&1 || git remote add origin "https://github.com/$OWNER/chess-duo.git"
  git push -u origin main
fi
gh api -X POST "repos/$OWNER/chess-duo/pages" -f build_type=workflow >/dev/null 2>&1 \
  || gh api -X PUT "repos/$OWNER/chess-duo/pages" -f build_type=workflow >/dev/null
gh workflow run pages.yml >/dev/null 2>&1 || true
URL="https://$OWNER.github.io/chess-duo/"
echo "Waiting for the Pages deploy… ($URL)"
for i in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$URL" || true)
  [ "$code" = 200 ] && break
  sleep 10
done
for p in "" manifest.webmanifest sw.js icons/apple-touch-icon.png; do
  printf '%s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' "$URL$p")" "$URL$p"
done
