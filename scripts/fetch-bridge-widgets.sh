#!/usr/bin/env bash
# Puts the Fediverse, Bluesky and Nostr widgets in the build, from their bridges' repos. Run by
# setup.sh; see "Bridge widgets" in docs/building.md.
#
# For each widget in scripts/bridge-widgets.json, this checks out its bridge at the commit pinned
# there, installs the bridge's Python dependencies in a virtualenv of its own, and runs the bridge's
# own export (python -m bridge.widget_export). The result goes to
# element-web/apps/web/res/bridge-widgets/<name>/ (not kept in git), with Haven's config.json for
# it from the same file. Exports are cached by commit under
# ${XDG_CACHE_HOME:-~/.cache}/haven/bridge-widgets, so this only takes a while for a new commit.
#
# Needs git and Python 3 (python3, or set HAVEN_PYTHON), and network access for a new commit.
#
# HAVEN_BRIDGE_WIDGETS=off leaves them out of the build (see the docs for what that means for
# config.json). HAVEN_BRIDGE_WIDGET_SRC_<NAME>=/path/to/checkout (such as
# HAVEN_BRIDGE_WIDGET_SRC_FEDIVERSE) exports that widget from a local checkout of its bridge
# instead, as it is, uncached: for trying bridge changes before they're pinned.
#
# HAVEN_BRIDGE_WIDGETS_OFFLINE=1 is for builds without network access (Flathub): every widget is
# exported from its HAVEN_BRIDGE_WIDGET_SRC_<NAME> checkout, which must be at the pinned commit,
# with the Python given as it is (no virtualenv or downloads), so the bridge's export must run on
# what that Python has.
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

# One line per widget: name, repo, commit, live origins (space-separated).
manifest_entries() {
    "$PYTHON" - "$MANIFEST" <<'EOF'
import json, sys
for name, e in json.load(open(sys.argv[1])).items():
    if name.startswith("/"): continue
    if not name.isalnum() or not name.islower(): sys.exit(f"bad widget name {name!r}")
    print(name, e["repo"], e["commit"], " ".join(e["live"]), sep="\t")
EOF
}

# export <checkout> <out dir> <live origins...>
export_widget() {
    local src=$1 out=$2
    shift 2
    local live=() origin
    for origin in "$@"; do live+=(--live "$origin"); done
    (cd "$src" && PYTHONPATH="$src" "$EXPORT_PYTHON" -m bridge.widget_export "$out" "${live[@]}")
    [ -f "$out/index.html" ] || { echo "The export in $out has no index.html" >&2; exit 1; }
}

# make_venv <checkout> <dir>: the bridge's dependencies, in a virtualenv of their own, which
# EXPORT_PYTHON is set to. Offline, the Python given is used as it is.
make_venv() {
    if [ -n "$OFFLINE" ]; then
        EXPORT_PYTHON=$PYTHON
        return
    fi
    "$PYTHON" -m venv "$2"
    "$2/bin/python" -m pip install --quiet --disable-pip-version-check -r "$1/requirements.txt"
    EXPORT_PYTHON="$2/bin/python"
}

mkdir -p "$DEST" "$CACHE"
wanted=()
while IFS=$'\t' read -r name repo commit live; do
    wanted+=("$name")
    # shellcheck disable=SC2086
    set -- $live
    var="HAVEN_BRIDGE_WIDGET_SRC_${name^^}"
    local_src=${!var:-}
    WORK=$(mktemp -d)

    if [ -n "$OFFLINE" ]; then
        [ -n "$local_src" ] || { echo "HAVEN_BRIDGE_WIDGETS_OFFLINE needs $var" >&2; exit 1; }
        at=$(git -C "$local_src" rev-parse HEAD 2>/dev/null || echo unknown)
        if [ "$at" != "$commit" ]; then
            echo "$var is at $at, not $commit as pinned in scripts/bridge-widgets.json" >&2
            exit 1
        fi
    fi
    if [ -n "$local_src" ]; then
        local_src=$(cd "$local_src" && pwd)
        echo "Bridge widgets: $name from $local_src ($(git -C "$local_src" log -1 --format=%h 2>/dev/null || echo '?'), as checked out)"
        make_venv "$local_src" "$WORK/venv"
        export_widget "$local_src" "$WORK/export" "$@"
        source_line="local checkout $local_src at $(git -C "$local_src" rev-parse HEAD 2>/dev/null || echo unknown)"
        from="$WORK/export"
    else
        from="$CACHE/$name/$commit"
        if [ ! -f "$from/index.html" ]; then
            echo "Bridge widgets: exporting $name from $repo at $commit"
            git init --quiet "$WORK/src"
            git -C "$WORK/src" fetch --quiet --depth 1 "$repo" "$commit"
            git -C "$WORK/src" -c advice.detachedHead=false checkout --quiet FETCH_HEAD
            make_venv "$WORK/src" "$WORK/venv"
            export_widget "$WORK/src" "$WORK/export" "$@"
            mkdir -p "$CACHE/$name"
            rm -rf "$from"
            mv "$WORK/export" "$from"
        else
            echo "Bridge widgets: $name at $commit (cached)"
        fi
        source_line="$repo at $commit"
    fi

    rm -rf "${DEST:?}/$name"
    cp -r "$from" "$DEST/$name"
    "$PYTHON" - "$MANIFEST" "$name" "$DEST/$name/config.json" <<'EOF'
import json, sys
config = json.load(open(sys.argv[1]))[sys.argv[2]]["config"]
with open(sys.argv[3], "w") as f:
    json.dump(config, f, indent=4)
    f.write("\n")
EOF
    printf 'Exported from %s\nlive: %s\n' "$source_line" "$*" > "$DEST/$name/SOURCE.txt"
    rm -rf "$WORK"
done < <(manifest_entries)

# Widgets no longer in the manifest.
for dir in "$DEST"/*/; do
    [ -d "$dir" ] || continue
    name=$(basename "$dir")
    [[ " ${wanted[*]} " == *" $name "* ]] || rm -rf "$dir"
done
