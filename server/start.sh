#!/bin/sh
set -eu
cd /opt/xinggui
umask 077
export PORT=8787
export XIAOS_DATA_DIR=/opt/xinggui/data
export NODE_ENV=production
export XINGGUI_ORIGIN="$(cat site.url)"
test -n "$XINGGUI_ORIGIN"
if test -f app.pid && kill -0 "$(cat app.pid)" 2>/dev/null && grep -aq server/index.mjs "/proc/$(cat app.pid)/cmdline"; then
  echo "Already running"
  exit 1
fi
echo $$ > app.pid
exec ./node server/index.mjs
