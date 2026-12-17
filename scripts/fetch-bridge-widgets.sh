#!/usr/bin/env bash
# Puts the Fediverse, Bluesky and Nostr widgets in the build, from their bridges' repos. Run by
# setup.sh; see "Bridge widgets" in docs/building.md.
#
# For each widget in scripts/bridge-widgets.json, this asks GitHub for the latest commit on its
# bridge's default branch, every time it runs, checks that out, and runs the bridge's own export
# (python -m bridge.widget_export), which needs nothing but Python itself. The result goes to
# element-web/apps/web/res/bridge-widgets/<name>/ (not kept in git), with Haven's config.json for
# it from the same file. Exports are cached by commit under ${XDG_CACHE_HOME:-~/.cache}/haven/
# bridge-widgets, so this only takes a while when a bridge has a new commit.
#
# Needs git, Python 3 (python3, or set HAVEN_PYTHON) and network access. It stops if a bridge's
# repo can't be reached, rather than build with an older widget.
#
# HAVEN_BRIDGE_WIDGETS=off leaves them out of the build (see the docs for what that means for
# config.json). HAVEN_BRIDGE_WIDGET_SRC_<NAME>=/path/to/checkout (such as
# HAVEN_BRIDGE_WIDGET_SRC_FEDIVERSE) exports that widget from a local checkout of its bridge
# instead, as it is, uncached: for trying bridge changes before they're pushed.
#
# HAVEN_BRIDGE_WIDGETS_OFFLINE=1 is for builds without network access (Flathub): every widget is
# exported from its HAVEN_BRIDGE_WIDGET_SRC_<NAME> checkout, at whatever commit the build's
# manifest fetched (Flathub's has to name one).
set -euo pipefail

ROOT_DIR=$(cd "$(dirname "$0")/.." && pwd)
MANIFEST="$ROOT_DIR/scripts/bridge-widgets.json"
DEST="$ROOT_DIR/element-web/apps/web/res/bridge-widgets"
CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/haven/bridge-widgets"
PYTHON=${HAVEN_PYTHON:-python3}
OFFLINE=${HAVEN_BRIDGE_WIDGETS_OFFLINE:-}

if [ "${HAVEN_BRIDGE_WIDGETS:-}" = "off" ]; then
    rm -rf "$DEST"
    echo "Bridge widgets: left out (HAVEN_BRIDGE_WIDGETS=off)"
    exit 0
fi

command -v git >/dev/null || { echo "Bridge widgets need git" >&2; exit 1; }
command -v "$PYTHON" >/dev/null || { echo "Bridge widgets need Python 3 ($PYTHON); set HAVEN_PYTHON" >&2; exit 1; }

# One line per widget: name, repo.
manifest_entries() {
    "$PYTHON" - "$MANIFEST" <<'EOF'
import json, sys
for name, e in json.load(open(sys.argv[1])).items():
    if name.startswith("/"): continue
    if not name.isalnum() or not name.islower(): sys.exit(f"bad widget name {name!r}")
    print(name, e["repo"], sep="\t")
EOF
}

# export <checkout> <out dir>
# Without --live: the page only ever runs the code exported here, not its bridge's current page.
export_widget() {
    local src=$1 out=$2
    (cd "$src" && PYTHONPATH="$src" "$PYTHON" -m bridge.widget_export "$out")
    [ -f "$out/index.html" ] || { echo "The export in $out has no index.html" >&2; exit 1; }
}

mkdir -p "$DEST" "$CACHE"
wanted=()
while IFS=$'\t' read -r name repo; do
    wanted+=("$name")
    var="HAVEN_BRIDGE_WIDGET_SRC_${name^^}"
    local_src=${!var:-}
    WORK=$(mktemp -d)

    if [ -n "$OFFLINE" ] && [ -z "$local_src" ]; then
        echo "HAVEN_BRIDGE_WIDGETS_OFFLINE needs $var" >&2
        exit 1
    fi
    if [ -n "$local_src" ]; then
        local_src=$(cd "$local_src" && pwd)
        echo "Bridge widgets: $name from $local_src ($(git -C "$local_src" log -1 --format=%h 2>/dev/null || echo '?'), as checked out)"
        export_widget "$local_src" "$WORK/export"
        source_line="local checkout $local_src at $(git -C "$local_src" rev-parse HEAD 2>/dev/null || echo unknown)"
        from="$WORK/export"
    else
        commit=$(git ls-remote "$repo" HEAD | cut -f1) || commit=""
        if [[ ! "$commit" =~ ^[0-9a-f]{40}$ ]]; then
            echo "Bridge widgets: couldn't get the latest commit of $repo" >&2
            exit 1
        fi
        # "-bundled": ones cached by commit alone could still run their bridge's current page.
        from="$CACHE/$name/$commit-bundled"
        if [ ! -f "$from/index.html" ]; then
            echo "Bridge widgets: exporting $name from $repo at $commit"
            git init --quiet "$WORK/src"
            git -C "$WORK/src" fetch --quiet --depth 1 "$repo" "$commit"
            git -C "$WORK/src" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
            export_widget "$WORK/src" "$WORK/export"
            mkdir -p "$CACHE/$name"
            rm -rf "$from"
            mv "$WORK/export" "$from"
        else
            echo "Bridge widgets: $name at $commit, the latest (cached)"
        fi
        source_line="$repo at $commit"
    fi

    rm -rf "${DEST:?}/$name"
    cp -r "$from" "$DEST/$name"
    "$PYTHON" - "$MANIFEST" "$name" "$DEST/$name/config.json" <<'EOF'
import json, sys
config = json.load(open(sys.argv[1]))[sys.argv[2]]["config"]
# On the web they're on Haven's own address, where they may only run sealed off from it.
config["sealed_only"] = True
with open(sys.argv[3], "w") as f:
    json.dump(config, f, indent=4)
    f.write("\n")
EOF
    printf 'Exported from %s\n' "$source_line" > "$DEST/$name/SOURCE.txt"
    rm -rf "$WORK"
done < <(manifest_entries)

# Widgets no longer in the manifest.
for dir in "$DEST"/*/; do
    [ -d "$dir" ] || continue
    name=$(basename "$dir")
    [[ " ${wanted[*]} " == *" $name "* ]] || rm -rf "$dir"
done
