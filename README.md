<p align="center">
  <img src="assets/banner.png" alt="Haven" width="400">
</p>

<p align="center">
  <img src="screenshots/screenshot_feed.png" alt="The Social feed in Haven, showing posts from followed Fediverse and Matrix accounts" width="280">
  <img src="screenshots/screenshot_profile.png" alt="A Social profile page in Haven, showing a Fediverse account bridged into Matrix" width="280">
</p>

Try Haven at: https://app.haven.software

Download from AUR at [haven-desktop-bin](https://aur.archlinux.org/packages/haven-desktop-bin) or [haven-desktop-git](https://aur.archlinux.org/packages/haven-desktop-git)

[<img width="190" alt="Get it on Flathub" src="https://flathub.org/api/badge?locale=en">](https://flathub.org/apps/software.haven.HavenDesktop)

Haven is a fork of [Element Web](https://github.com/element-hq/element-web) built around four goals:

- **Matrix-native social networking.** Provide a profile, feed, and group experience closer to a social
  network than a chat client. Standardize social media event types on
  Matrix. See
  [MSC4501](https://github.com/matrix-org/matrix-spec-proposals/pull/4501), the spec proposal this
  is built on.
- **A more fun Element.** Prioritize features the community wants rather than companies and governments.
- **Faster fixes.** Bugs and rough edges get patched here without waiting on the upstream release cycle.
- **Apps.** Element's own room list, spaces, and messaging stay intact. Haven adds a pluggable
  apps layer on top of them, and Social is the first app built on that layer. More apps are meant to follow the same pattern.

## Social Features

- Create a profile on Matrix, with controls to make it private or public
- Likes, reposts, quote posts, and emoji reacts on posts
- A Feed tab for viewing posts from everyone you follow in one place
- Create groups to collaborate on topics
- Profiles are displayed on user cards in a room's right panel to help with discoverability.

## Improvements to Element

- [Custom emoji and sticker packs](https://github.com/element-hq/element-meta/issues/339) (including [emoji reactions](https://github.com/matrix-org/matrix-spec-proposals/pull/4027) and [pack references](https://github.com/matrix-org/matrix-spec-proposals/pull/4459))
- [Profile banners](https://github.com/matrix-org/matrix-spec-proposals/pull/4427). [Room & Space banners](https://github.com/matrix-org/matrix-spec-proposals/pull/4221) that display in the top bar. the right panel, and on space homepages.
- [Disable the spaces bar](https://github.com/element-hq/element-web/issues/18898)
- [Freeform text reactions](https://github.com/element-hq/element-web/issues/19409)
- Set a [custom notification sound](https://github.com/element-hq/element-web/issues/9687) globally instead of just per-room
- Speed up alt+(up|down) room navigation by not loading each room as you navigate.
- Customizable keyboard shortcuts
- Vim-like (H/J/K/L) navigation in lists and emoji/sticker picker
- Old room list re-added as an option
- Optimized room list rendering for large lists

See [docs/features.md](docs/features.md) for the full list of what Haven adds to Element, and
[docs/labs.md](docs/labs.md) for its experimental features.

## Install

- **Flathub:** [software.haven.HavenDesktop](https://flathub.org/apps/software.haven.HavenDesktop)
- **Arch Linux (AUR):** `yay -S haven-desktop-bin` (prebuilt) or `yay -S haven-desktop-git` (builds
  from source)
- **AppImage ([AM or AppMan](https://github.com/ivan-hc/AM)):** `am -i haven`
- **Debian:** Grab the latest `.deb` from [Releases](https://github.com/Haven-Organization/haven-desktop/releases)
  and install it using `sudo apt install ./Haven-linux-x64.deb`
- **Windows:** Grab the latest `.exe` from [Releases](https://github.com/Haven-Organization/haven-desktop/releases) and run it to install.
- **macOS:** Grab `Haven-macos-universal.dmg` from [Releases](https://github.com/Haven-Organization/haven-desktop/releases). It isn't
  signed by Apple yet, so see [docs/macos.md](docs/macos.md) for how to allow it to run.
- **Docker (web version):** `docker run -p 8080:80 ghcr.io/haven-organization/haven-web`, see
  [docs/docker.md](docs/docker.md)

All desktop versions as well as a self-hostable web version can be found at the [Releases](https://github.com/Haven-Organization/haven-desktop/releases) page.

## Build Quickstart

```
git clone https://github.com/Haven-Organization/haven-desktop.git
cd haven-desktop
./scripts/setup.sh
```

That's it. The script installs dependencies and drops in custom branding if you've set the
relevant environment variables. From here, pick web or desktop:

```
cd element-web/apps/web
pnpm dist          # web: static build in dist/
pnpm start         # web: dev server with hot reload

cd ../desktop
cp ../web/webapp/config.sample.json ../web/webapp/config.json  # bakes in a default (matrix.org) homeserver
pnpm exec asar pack ../web/webapp webapp.asar
pnpm build         # desktop: packaged app for your current OS and architecture
```

Desktop packages end up in `element-web/apps/desktop/dist/`.

By default `pnpm build` targets whatever OS and architecture you're building on. To target
something else, pass flags straight through to
[electron-builder](https://www.electron.build/cli):

```
pnpm build --linux deb
pnpm build --mac dmg
pnpm build --win nsis
pnpm build --arm64
```

See [docs/building.md](docs/building.md) for the full set of build flags, including web-side
options shared by both.

## Configuration

See [docs/configure.md](docs/configure.md) for every `config.json` option Haven adds (disabling
apps, blockquote style, labs, the login/register footer links).

## Got an empty Feed?

- If you're already in some Matrix rooms that would be a good fit, use the Filter button to add
  them to your feed. Messages will display as posts.
- Have your homeserver admin set up
  [matrix-appservice-activitypub](https://github.com/Haven-Organization/matrix-appservice-activitypub)
  to turn your Matrix server into a full ActivityPub instance. Following some active accounts will
  fill your feed overnight. Supports importing your existing follow list from other ActivityPub
  accounts.

## MSC compliance

Where possible, Haven builds on real Matrix spec proposals (MSCs), so the same data can be understood by other clients, bridges, and servers
too.

- [MSC4501](https://github.com/matrix-org/matrix-spec-proposals/pull/4501): The social media event
  types Social itself is built on, covering profile and group rooms, posts, likes, reposts, and
  replies.
- [MSC3639](https://github.com/matrix-org/matrix-spec-proposals/pull/3639): The original social media MSC that inspired this project. Because posts, groups and profiles currently share the same structure, Haven provides partial compatability with this MSC. See [Comparison to MSC3639](https://github.com/Haven-Organization/matrix-spec-proposals/blob/msc-social-media-pages/proposals/4501-rooms-as-social-media-pages.md#comparison-to-msc3639) for differences.
- [MSC3827](https://github.com/matrix-org/matrix-spec-proposals/pull/3827): filtering rooms by
  type, used to tell a profile apart from a group in that same preview.
- [MSC4027](https://github.com/matrix-org/matrix-spec-proposals/pull/4027): Custom emoji in reactions.
- [MSC4221](https://github.com/matrix-org/matrix-spec-proposals/pull/4221): Room banners, used for
  profile and group banner images (and shown in the room header bar for any room that sets one).
- [MSC4427](https://github.com/matrix-org/matrix-spec-proposals/pull/4427): Custom banners for user profiles
- [MSC4459](https://github.com/matrix-org/matrix-spec-proposals/pull/4459): Image pack references for advertising and finding what room a custom emoji/sticker came from.
- [MSC4503](https://github.com/matrix-org/matrix-spec-proposals/pull/4503): External handles,
  used to link a non-Matrix identity (e.g. a Fediverse account) to your profile.

## Code signing

Windows releases are signed with free code signing provided by [SignPath.io](https://about.signpath.io),
certificate by [SignPath Foundation](https://signpath.org). See the
[code signing policy](docs/code-signing.md).

## License

Element Web itself remains under its own upstream license, contained within the `element-web`
directory. Haven's own code (`src/apps/`, `docs/`, `scripts/`, and this file's siblings) is
licensed under the terms in [LICENSE](LICENSE).
