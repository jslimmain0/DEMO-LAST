#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >/dev/null 2>&1; then
    echo "Node.js 24와 JDK 21을 설치한 뒤 다시 실행하세요." >&2
    exit 1
fi
exec node scripts/local/start.mjs "$@"
