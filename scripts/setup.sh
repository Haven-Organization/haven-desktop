#!/usr/bin/env bash
# Installs dependencies for Haven. Safe to run more than once.
#
# Usage: ./scripts/setup.sh
#
# For a desktop app that identifies as stock Element (name/appId/protocols), pass
# VARIANT_PATH=element.io/release/build.json to `pnpm build` in apps/desktop.
#
# Set HAVEN_LOGIN_BACKGROUND=/path/to/image to bake in a custom login screen background instead of
# Haven's own, replacing the file directly. Note this one's genuinely optional to do at
# build time at all - config.json's own stock "branding.welcome_background_url" field already
# accepts any URL, including one hosted elsewhere entirely, with no build changes needed; use this
# only if you'd rather bake the image into the build itself instead of depending on
# config.json/external hosting.
#
# Set HAVEN_NOTIFICATION_SOUND=/path/to/sound.mp3 (and optionally
# HAVEN_NOTIFICATION_SOUND_OGG=/path/to/sound.ogg) to bake in a custom default notification sound,
# replacing the one played when nobody's set their own custom sound (see Settings > Notifications -
# this is the fallback below that, for everyone who hasn't touched that setting at all). If only
# the .mp3 is given, the stock .ogg is left in place as a fallback for the rare browser that can't
# play mp3 - it'll hear the stock sound instead of the custom one in that one case, rather than
# nothing at all.
#
# There's no build-time option for the login/register footer links (customizing or removing them
# entirely) - config.json's own stock "branding.auth_footer_links" already does exactly that at
# runtime (set it to [] to remove them, or your own list to replace Haven's default) with no build
# involvement needed, and it's plain text with no packaging-size concern, unlike the two above.
#
# Set HAVEN_RUFFLE to build in Ruffle (https://ruffle.rs), so Flash games (.swf files) posted in
# rooms and Social play like webxdc games: HAVEN_RUFFLE=latest for the latest stable release from
# npm, a version such as HAVEN_RUFFLE=0.7.1, or HAVEN_RUFFLE=/path/to/your/copy (a folder with
# ruffle.js in it, Ruffle's "web-selfhosted" .zip, or an npm package .tgz). Off by default: Ruffle
# adds about 29 MB to the build. See scripts/fetch-ruffle.mjs.
#
# Set HAVEN_BRIDGE_WIDGETS=off to build without the Fediverse, Bluesky and Nostr widgets, which are
# otherwise exported from their bridges' repos (see scripts/fetch-bridge-widgets.sh).
#
# A host running their own build is expected to reach for HAVEN_LOGIN_BACKGROUND,
# HAVEN_NOTIFICATION_SOUND and HAVEN_RUFFLE.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ELEMENT_WEB_DIR="$ROOT_DIR/element-web"

# Deprecated: older build scripts may still set it, so say it's ignored rather than failing.
if [ -n "${HAVEN_NO_BRANDING:-}" ]; then
    echo "warning: HAVEN_NO_BRANDING is deprecated and no longer does anything; this build keeps Haven's own branding" >&2
fi

if [ -n "${HAVEN_LOGIN_BACKGROUND:-}" ]; then
    if [ ! -f "$HAVEN_LOGIN_BACKGROUND" ]; then
        echo "HAVEN_LOGIN_BACKGROUND set to '$HAVEN_LOGIN_BACKGROUND', but that file doesn't exist" >&2
        exit 1
    fi
    echo "==> HAVEN_LOGIN_BACKGROUND set - baking in a custom login background"
    cp "$HAVEN_LOGIN_BACKGROUND" "$ELEMENT_WEB_DIR/apps/web/res/themes/element/img/backgrounds/lake.jpg"
fi

if [ -n "${HAVEN_NOTIFICATION_SOUND:-}" ]; then
    if [ ! -f "$HAVEN_NOTIFICATION_SOUND" ]; then
        echo "HAVEN_NOTIFICATION_SOUND set to '$HAVEN_NOTIFICATION_SOUND', but that file doesn't exist" >&2
        exit 1
    fi
    echo "==> HAVEN_NOTIFICATION_SOUND set - baking in a custom default notification sound"
    cp "$HAVEN_NOTIFICATION_SOUND" "$ELEMENT_WEB_DIR/apps/web/res/media/message.mp3"
    if [ -n "${HAVEN_NOTIFICATION_SOUND_OGG:-}" ]; then
        if [ ! -f "$HAVEN_NOTIFICATION_SOUND_OGG" ]; then
            echo "HAVEN_NOTIFICATION_SOUND_OGG set to '$HAVEN_NOTIFICATION_SOUND_OGG', but that file doesn't exist" >&2
            exit 1
        fi
        cp "$HAVEN_NOTIFICATION_SOUND_OGG" "$ELEMENT_WEB_DIR/apps/web/res/media/message.ogg"
    fi
fi

echo "==> Installing dependencies (this can take a while)"
cd "$ELEMENT_WEB_DIR"
# Node 25 and later no longer ship corepack; use it where it exists, and otherwise the pnpm already
# installed (element-web/package.json's devEngines then has pnpm switch to the version it pins).
if command -v corepack >/dev/null 2>&1; then
    corepack enable 2>/dev/null || true
    corepack prepare pnpm@12.11.2 --activate
elif ! command -v pnpm >/dev/null 2>&1; then
    echo "Neither corepack nor pnpm was found. Install pnpm (https://pnpm.io/installation) and run this again." >&2
    exit 1
fi
pnpm install

# After the install: it reads .zip copies with a dependency of Haven's. Unset, it removes any copy
# an earlier run left, so the build has no Flash support.
node "$ROOT_DIR/scripts/fetch-ruffle.mjs"

# The Fediverse, Bluesky and Nostr widgets, the latest of each from its bridge's repo (listed in
# scripts/bridge-widgets.json). HAVEN_BRIDGE_WIDGETS=off leaves them out.
"$ROOT_DIR/scripts/fetch-bridge-widgets.sh"

echo ""
echo "Done. See the README for how to build and run the web and desktop apps."
