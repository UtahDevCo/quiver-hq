#!/usr/bin/env bash
# Pin Claude Code to a release (default: latest), then rebuild to apply.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
base="https://downloads.claude.ai/claude-code-releases"
version="${1:-$(curl -fsSL "$base/latest")}"
curl -fsSL "$base/$version/manifest.zst.json" --output manifest.zst.json
echo "claude-code pinned to $version"
