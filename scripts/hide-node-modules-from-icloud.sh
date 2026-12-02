#!/bin/sh
# This repo lives inside an iCloud-synced Documents folder on the author's Mac.
# iCloud skips anything ending in ".nosync", so we keep the real node_modules
# there and leave a symlink behind. npm 11 replaces the symlink with a real
# folder on every install, so run this after `npm install`. Harmless elsewhere.
set -e
cd "$(dirname "$0")/.."
if [ -d node_modules ] && [ ! -L node_modules ]; then
  rm -rf node_modules.nosync
  mv node_modules node_modules.nosync
  ln -s node_modules.nosync node_modules
  echo "node_modules moved to node_modules.nosync (symlinked)."
else
  echo "node_modules is already a symlink; nothing to do."
fi
