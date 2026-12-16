#!/usr/bin/env bash
set -euo pipefail

REPO_NAME="${1:-PDFToolbox-WASM}"
VISIBILITY="${2:-public}"

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is not installed."
  exit 1
fi

if [ ! -d .git ]; then
  git init -b main
fi

git add -A
if ! git diff --cached --quiet; then
  git commit -m "feat: initial production release of PDFToolbox-WASM (Phases 1-6)"
fi

if command -v gh >/dev/null 2>&1; then
  echo "Creating and pushing GitHub repository via GitHub CLI..."
  gh repo create "$REPO_NAME" --"$VISIBILITY" --source=. --remote=origin --push
  echo "Done! Enable Settings -> Pages -> GitHub Actions to publish live."
else
  echo "GitHub CLI (gh) not found."
  echo "Create an empty repo on https://github.com/new named $REPO_NAME, then run:"
  echo "  git remote add origin https://github.com/YOUR_USERNAME/$REPO_NAME.git"
  echo "  git push -u origin main"
fi
