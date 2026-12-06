# Building

## Web

```
cd element-web/apps/web
pnpm dist
```

This produces a static build. For local development with hot reload, use `pnpm start` instead.

## Desktop

The desktop app is a thin Electron wrapper around the same web app, so build the web app first,
then link it in and build the desktop package:

```
cd element-web/apps/web
pnpm dist

cd ../desktop
ln -s ../web/webapp ./webapp
pnpm build
```

The packaged app for your operating system ends up in `element-web/apps/desktop/dist/`.

## Flash games

Flash games (`.swf` files) need [Ruffle](https://ruffle.rs), the Flash player, built in. It's off
by default. To build with it, set `HAVEN_RUFFLE` when running the setup script, then build as usual:

```
HAVEN_RUFFLE=latest ./scripts/setup.sh

cd element-web/apps/web
pnpm dist
```

`latest` downloads the newest stable Ruffle release from npm. You can also pin a release
(`HAVEN_RUFFLE=0.7.1`) or point it at your own copy of Ruffle (`HAVEN_RUFFLE=/path/to/ruffle`, a
folder, Ruffle's `web-selfhosted` `.zip`, or an npm `.tgz`). The desktop app gets Flash support
from the web build it wraps. Run `./scripts/setup.sh` again without `HAVEN_RUFFLE` to build
without Flash. See `HAVEN_RUFFLE` under [Build options](#build-options) for the details.

Flash games run in the same sandbox as webxdc games. On the web, that's the sandbox bundled with
Haven unless `haven.webxdc_sandbox_url` is set in `config.json` (see
[configure.md](configure.md#game-sandbox)).

## Bridge widgets

The Fediverse, Bluesky and Nostr apps are widgets made by Haven's bridges
([matrix-appservice-activitypub](https://github.com/Haven-Organization/matrix-appservice-activitypub),
[matrix-appservice-atproto](https://github.com/Haven-Organization/matrix-appservice-atproto) and
[matrix-appservice-nostr](https://github.com/Haven-Organization/matrix-appservice-nostr)). Their
code isn't kept in this repo: `scripts/fetch-bridge-widgets.sh` gets the latest of each from those
repos, every time `./scripts/setup.sh` or `pnpm dist` runs, so a build always has the newest
widgets. For each widget listed in `scripts/bridge-widgets.json`, that script:

1. asks the bridge's repo (`repo`) for the latest commit on its default branch, and checks it out;
2. runs the bridge's own export, `python -m bridge.widget_export <out> --live <origin> ...`, with
   the origins in `live` (it needs only Python's standard library);
3. puts the result in `element-web/apps/web/res/bridge-widgets/<name>/` (not tracked by git), with a
   `config.json` written from that widget's `config` in the same file, and a `SOURCE.txt` saying
   what it was made from.

The build copies that folder to `bridge-widgets/` in the web app, which the desktop app wraps.
This needs `git`, Python 3 (`python3`, or set `HAVEN_PYTHON`) and network access. If a bridge's repo
can't be reached, the build stops rather than use an older widget. Exports are cached by commit in
`~/.cache/haven/bridge-widgets` (or under `$XDG_CACHE_HOME`), so a bridge with no new commits
since the last build is only checked, not exported again. `SOURCE.txt` and the build's output say
which commit each widget came from.

Each export is a page (`index.html`), the code it runs (`page/loader.js` and files named by a hash
of their content), its fonts, and a `README.txt` from the bridge that explains its `config.json`
in full. What Haven sets there:

- `live`: users of these homeservers run their bridge's current page in the bundled one, so fixes
  to the widget reach them without a new Haven release. If the bridge doesn't answer within 3
  seconds, or its page fails to load or start, they get the bundled page. Only the origins given to
  the export with `--live` can ever be loaded live: they're baked into the page's
  Content-Security-Policy. To add a bridge here, add it to both `live` lists in
  `scripts/bridge-widgets.json`.
- `bridges`: which bridge the page signs in to, by the user's homeserver. Users of the homeservers
  with a bridge of their own sign in to it straight away. Everyone else starts without a bridge,
  browsing the networks directly. Sign In lets them pick their own homeserver, when its
  `/.well-known/matrix/client` lists a bridge under `software.haven.bridges`, or type another
  server or bridge address. The `"servers": ["*"]` entry (`"sign_in": "ask"`) only keeps users
  who signed in through it before signed in, so leave it in place.
- `instances` (Fediverse only): the instances Home lists to start with.

The widget signs in with the same OpenID token the bridge's own widget asks for. Haven gives it
without asking the user, as it's part of Haven.

To update the widgets in a checkout without a full build, run `./scripts/fetch-bridge-widgets.sh`.
The new export's files have new names, since they're named by their content. To try changes to a
bridge before pushing them, point the
script at your own checkout: `HAVEN_BRIDGE_WIDGET_SRC_FEDIVERSE=/path/to/matrix-appservice-activitypub`
(or `_BLUESKY`, `_NOSTR`) exports that widget from it as it is, without the cache.

The Flatpak build (`flatpak/build.sh`) doesn't run `setup.sh`. Flathub builds without network
access, so it can't get the latest itself: its manifest lists each bridge's repo as a source at a
commit it names, and `build.sh` exports them with `HAVEN_BRIDGE_WIDGETS_OFFLINE=1`, from those
checkouts, with the SDK's Python. For each Flathub release, set those commits to the bridges'
latest (`git ls-remote <repo> HEAD`). A build of
a local checkout with `flatpak/software.haven.HavenDesktop.yml` has no such sources and uses the
checkout's own `res/bridge-widgets/`, so run `./scripts/fetch-bridge-widgets.sh` first.

`HAVEN_BRIDGE_WIDGETS=off ./scripts/setup.sh` builds without them, removing any an earlier run
left. Then leave `bundle` out of the apps in `config.json` (see below), or the desktop app has
nothing to open for them.

**Each widget has to run on an origin other than Haven's.** Widgets are given
`allow-same-origin`, so on Haven's own origin one could read Haven's storage, the user's session
included. The desktop app serves each from an origin of its own, `haven-widget://<name>/`. The web
app needs them served from another site, given as `haven.bridge_widgets_url` in `config.json`;
without it, the web app opens the bridges' own hosted pages instead. See
[configure.md](configure.md#bridge-widgets) for the config.

## Build options

### Web (and shared by desktop, since desktop wraps the web build)

Set these as environment variables before `./scripts/setup.sh`. All are optional — a plain
`./scripts/setup.sh` with none of them gives you Haven's own default branding.

- `HAVEN_NO_BRANDING=1` — revert to stock Element's own logos/icons/background/brand name/footer
  link instead of Haven's. Not a `config.json` option on purpose: that would mean always packaging
  both asset sets in every build just for a rarely-used switch, instead of a build simply having
  the one it was built with.
- `HAVEN_LOGIN_BACKGROUND=/path/to/image` — bake in a custom login screen background, replacing
  whichever set of default branding you chose above. Genuinely optional even if you want a custom
  background at all — `config.json`'s own stock `branding.welcome_background_url` field already
  accepts any URL, including one hosted elsewhere, with no build changes needed. Use this only if
  you'd rather bake the image into the build itself.
- `HAVEN_NOTIFICATION_SOUND=/path/to/sound.mp3` (optionally with
  `HAVEN_NOTIFICATION_SOUND_OGG=/path/to/sound.ogg`) — bake in a custom default notification sound,
  replacing the one played when nobody's set their own custom sound (Settings > Notifications). If
  only the `.mp3` is given, the stock `.ogg` is left in place as a fallback for the rare browser
  that can't play mp3.

- `HAVEN_RUFFLE`: build in [Ruffle](https://ruffle.rs), the Flash player, so Flash games (`.swf`
  files) posted in rooms and Social play like webxdc games, in the same sandbox and with the same
  saves. Off by default, since Ruffle adds about 29 MB to the build (fetched by the browser only
  when someone plays a Flash game). Takes one of:
    - `HAVEN_RUFFLE=latest`: the latest stable Ruffle release, downloaded from npm
      (`@ruffle-rs/ruffle`) and checked against npm's integrity hash.
    - `HAVEN_RUFFLE=0.7.1`: that release, or any other version or dist-tag npm has (such as
      `nightly`).
    - `HAVEN_RUFFLE=/path/to/ruffle`: your own copy: a folder with `ruffle.js` in it, Ruffle's
      `web-selfhosted` `.zip` from its GitHub releases, or an npm package `.tgz`.

  Without it, `setup.sh` removes any copy an earlier run left, so the build doesn't play Flash and
  shows `.swf` files as plain files. The copy lives in `element-web/apps/web/res/ruffle/`
  (not tracked by git); see `scripts/fetch-ruffle.mjs`.

- `HAVEN_BRIDGE_WIDGETS=off`: build without the Fediverse, Bluesky and Nostr widgets, which are
  otherwise exported from their bridges' repos. See [Bridge widgets](#bridge-widgets).
- `HAVEN_PYTHON`: the Python 3 used to export the bridge widgets (default `python3`).

There's no build-time option for the login/register footer links (customizing or removing them
entirely) or for disabling apps - both are `config.json` options instead, see
[configure.md](configure.md).

Set this as an environment variable before `pnpm dist` (inside `element-web/apps/web`) specifically,
not before `setup.sh`:

- `DIST_VERSION=1.2.3` — use this exact string as the build's version instead of the one
  `scripts/compute-haven-version.sh` would otherwise compute (`haven-v<haven-version>+element-
  <element-version>[_<code-hash>]` - see that script's own comments). Also names the output tarball
  (`dist/<version>.tar.gz`). Useful for CI pipelines that want a version scheme of their own, or for
  reproducing an exact previous build's version string.

### Desktop only

- `VARIANT_PATH=element.io/release/build.json` (relative to `element-web/apps/desktop`) — build with
  a different desktop identity (app name, app id, protocol handlers) instead of Haven's own default
  (`haven/release/build.json`). `element.io/release/build.json` and `element.io/nightly/build.json`
  ship with the desktop app already, giving you a build that identifies as stock Element instead of
  Haven at the OS level (taskbar name, protocol registration, etc.) - the desktop-specific
  counterpart to `HAVEN_NO_BRANDING` above, which only covers the web app's own visual assets, not
  the desktop package's own metadata.

### Linux AppImage

The AppImage is built with electron-builder's static type-2 runtime (`toolsets.appimage` in
`element-web/apps/desktop/electron-builder.ts`), not its default legacy one - the legacy runtime
needs the long-unmaintained `libfuse2` system package just to start, which most current distros no
longer install. The static runtime doesn't, but does still need a `fusermount3` or `fusermount`
binary on the user's `PATH`, which every desktop distro ships.

The finished AppImage also advertises where its updates live, so AppImageUpdate, AM, AppManager and
AppImageLauncher can update it by downloading only the changed blocks:

```
gh-releases-zsync|Haven-Organization|haven-desktop|latest|Haven-*.AppImage.zsync
```

That string is only a pointer (embedded by `scripts/appimage-update-info.ts`, run as electron-
builder's `afterAllArtifactBuild` hook). The deltas themselves are worked out on the user's machine
from a `.zsync` control file, so **every release must publish `Haven-<version>.AppImage.zsync` as an
asset next to the AppImage**, or update attempts will fail.

An arm64 AppImage (`Haven-<version>-arm64.AppImage`) points at `Haven-*-arm64.zsync` instead, and its
control file is named `Haven-<version>-arm64.zsync`, without `.AppImage`. Every x64 AppImage already
released looks for `Haven-*.AppImage.zsync`, which would also match an arm64
`Haven-<version>-arm64.AppImage.zsync` and could update an x64 install to the arm64 build. The build generates it with `zsyncmake`
(Arch: `pacman -S zsync`, Debian/Ubuntu: `apt install zsync`); if that isn't installed the build
still succeeds but prints a loud warning and no `.zsync` file is produced. It only runs for Haven's
own default build - not when `VARIANT_PATH` selects another identity.

One known wrinkle: electron-builder writes `latest-linux.yml` (its `electron-updater` metadata)
after that hook runs, so its recorded AppImage checksum predates the update information being
filled in. Nothing reads it - Haven ships no `electron-updater` on Linux - but it would need
revisiting if that ever changes.

## Release builds on GitHub Actions

`.github/workflows/release.yml` builds every public release file on GitHub's runners: the web
tarball, the Linux AppImage, `.deb` and `.pacman` packages and the Flatpak bundle for x64 and arm64,
and the Windows installer for x64 and arm64 (signed through SignPath once it's set up, see
[code-signing.md](code-signing.md)).

It runs for every pushed `haven-v*` tag, or by hand from the Actions tab ("Release build", with an
optional branch, tag or commit). Each run's files are its `haven-*` artifacts. A tag push never makes
a release, since a web-only version bump is a tag with no release. To make one, run it by hand for
the `haven-vX.Y.Z` tag with "Make a draft release" ticked: once every build has passed, it makes a
draft release with all the files attached, ready for its notes to be written and published.

The Linux packages are built on Ubuntu 22.04, whose glibc 2.35 is the oldest the `.deb` allows, and
the run fails if a native module needs a newer one.
