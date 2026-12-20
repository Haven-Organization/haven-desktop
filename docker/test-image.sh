#!/usr/bin/env bash
# Runs a built image and checks it serves Haven. The release workflow runs this before publishing.
#
# Usage: ./docker/test-image.sh <image>

set -euo pipefail

IMAGE=$1
PORT=${TEST_PORT:-8181}
WORK=$(mktemp -d)
CONTAINER=

cleanup() {
    [ -z "$CONTAINER" ] || docker rm -f "$CONTAINER" >/dev/null
    rm -rf "$WORK"
}
trap cleanup EXIT

fail() {
    echo "FAILED: $1" >&2
    [ -z "$CONTAINER" ] || docker logs "$CONTAINER" >&2
    exit 1
}

start() {
    [ -z "$CONTAINER" ] || docker rm -f "$CONTAINER" >/dev/null
    CONTAINER=$(docker run -d -p "$PORT:$PORT" "$@" "$IMAGE")
    for _ in $(seq 30); do
        curl -fs -o /dev/null "http://localhost:$PORT/config.json" && return
        sleep 1
    done
    fail "nothing answered on port $PORT"
}

# Saves a file the container serves as $WORK/body
get() {
    curl -fsS -D "$WORK/headers" -o "$WORK/body" "http://localhost:$PORT/$1" || fail "/$1 isn't served"
}

# Checks the last file with the image's own jq, so this needs only bash, curl and Docker
json() {
    docker exec -i "$CONTAINER" jq -e "$1" < "$WORK/body" >/dev/null
}

echo "==> With nothing set but the port"
start -e "HAVEN_WEB_PORT=$PORT"
get version
version=$(cat "$WORK/body")
[[ "$version" =~ ^haven-v[0-9]+\.[0-9]+\.[0-9]+\+element-v[0-9] ]] || fail "unexpected version '$version'"
echo "version: $version"
get ""
grep -q "<title>Haven</title>" "$WORK/body" || fail "the page isn't Haven's"
# Every script and stylesheet the page loads
grep -oE '(src|href)="bundles/[^"]+"' "$WORK/body" | cut -d'"' -f2 | sort -u > "$WORK/files" || fail "the page loads no bundles"
while read -r file; do get "$file"; done < "$WORK/files"
get config.json
json '.brand == "Haven" and .force_verification == false' || fail "unexpected config.json"
for file in sw.js ruffle/ruffle.js webxdc-sandbox/loader.html \
    bridge-widgets/{fediverse,bluesky,nostr}/{index.html,config.json}; do
    get "$file"
done
for file in "" version config.json i18n/languages.json bridge-widgets/fediverse/index.html; do
    get "$file"
    grep -qi "^cache-control: no-cache" "$WORK/headers" || fail "/$file may be cached"
done
[ "$(docker exec "$CONTAINER" id -u)" != 0 ] || fail "it runs as root"
for _ in $(seq 60); do
    health=$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER")
    [ "$health" != healthy ] || break
    sleep 1
done
[ "$health" = healthy ] || fail "the health check says $health"

echo "==> With a config, a module, and Element Web's port variable"
mkdir -p "$WORK/modules/example"
echo 'console.log("example");' > "$WORK/modules/example/index.js"
echo '{"brand": "Example"}' > "$WORK/config.json"
echo '{"brand": "Example host"}' > "$WORK/config.example.org.json"
chmod -R a+rX "$WORK"
start -e "ELEMENT_WEB_PORT=$PORT" \
    -v "$WORK/config.json:/app/config.json:ro" \
    -v "$WORK/config.example.org.json:/app/config.example.org.json:ro" \
    -v "$WORK/modules:/modules:ro"
get config.json
json '.brand == "Example" and .modules == ["/modules/example/index.js"]' || fail "the mounted config or module isn't used"
get config.example.org.json
json '.brand == "Example host"' || fail "the host's config isn't used"
get modules/example/index.js
grep -q example "$WORK/body" || fail "the module isn't served"

echo "All checks passed"
