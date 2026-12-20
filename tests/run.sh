#!/bin/sh
# Runs every browser test, one at a time, against the built app (npm run build && npx vite preview --port 4173),
# or against URL=... (e.g. the live site).
cd "$(dirname "$0")"
fail=0
for t in app.cjs keyboards.cjs phone-keyboard.cjs pattern-length.cjs undo-controls.cjs top-bar.cjs tutorial-player.cjs assistant.cjs persist.cjs models.cjs voice.cjs proxy.cjs mcp.mjs ops.mjs; do
  echo "== $t"
  node "$t" || fail=1
done
exit $fail
