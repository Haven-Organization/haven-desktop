# Configuring Haven

`config.json` follows the same format as stock Element Web (see its own config docs) — nothing
Haven-specific changes that schema's shape. Any config option Haven itself adds lives under a
top-level `"haven": {}` block rather than a new top-level key, so a host can always tell what's
Haven-specific at a glance and strip that one block out if they ever move back to stock Element.

For build-time options (branding, login background, notification sound), see
[building.md](building.md) instead — those aren't set in `config.json`.

## Disabling apps

```json
"haven": {
    "apps": {
        "enabled": false
    }
}
```

turns off every Haven app. To leave them available but off until each user turns them on, use
`off_by_default` instead:

```json
"haven": {
    "apps": {
        "off_by_default": true
    }
}
```

Users then start with apps turned off in Settings > Apps, and can turn them on there. It's only a
default: once a user turns apps on or off, their choice stands, and a user who hasn't chosen follows
any later change to it.

To turn off just specific ones instead, use their app id (the same id
each app already uses internally — matches its directory name under `src/apps/`):

| App | id |
| --- | --- |
| Social | `social` |
| Room widgets added to Apps | `widgets` |
| Games added to Apps | `games` |

```json
"haven": {
    "apps": {
        "social": { "enabled": false }
    }
}
```

`widgets` controls the "Add to Apps" button on room widgets. With it on (the default), anyone can
add a widget from a room they're in to their own apps, from the button in the widget's title bar or
on its row in the room's Extensions list. The widget then opens full-width from the apps picker
and the space bar. It runs in a room of their choosing, from the dropdown in its title bar, or
without one. Turning it off hides the button and the widgets users already added; their lists are
kept, in their account data. It also hides bundled widgets.

`games` does the same for webxdc and Flash games shared as files: the "Add to Apps" button on a
game's card adds it to the user's own apps, where it opens on a page of its own and plays full
size. Its save is kept in the user's account, or their account data for a room they choose. A webxdc
game's moves are in their account too, unless they choose a room for them (which is what it takes for others to play) or not to keep them. Turning it off hides
the button, the games users already added, and bundled games.

## Bundled apps

Widgets and games can be given to everyone, with no room to join first:

```json
"haven": {
    "apps": {
        "bundled": [
            {
                "id": "notes",
                "type": "widget",
                "name": "Notes",
                "url": "https://notes.example.org/widget?user=$matrix_user_id&room=$matrix_room_id&theme=$theme",
                "avatar": "mxc://example.org/abcdef"
            },
            {
                "id": "chess",
                "type": "game",
                "name": "Chess",
                "url": "games/chess.xdc",
                "icon": "games/chess.png"
            },
            { "id": "turtle", "type": "game", "name": "Turtle", "url": "mxc://example.org/ghijkl", "flash": true }
        ]
    }
}
```

They show in everyone's apps, and each user can pin or hide them. `id` is what a user's choices about
the app are kept under: don't change it. Each entry needs `id`, `type`, `name` and `url`.

**Widgets** start without a room: `$matrix_room_id` in the url is empty until the user picks one, and
the widget should work that way. One that needs a room for something can ask for the user to pick it
with a `software.haven.choose_room` widget API request (`fromWidget`, no data). Haven answers with an
empty response, shows the room picker, and loads the widget again with the room. Other clients
answer with an error. `avatar` is an `mxc://` URI, an https URL, or a path to a file served with
Haven, such as `app-icons/nostr.png`. A path is best: the icon then loads without another server
(an `mxc://` from another homeserver can't load for users whose server doesn't federate with it).
Haven ships icons for the Fediverse, Bluesky, Nostr and Buzzar apps in `app-icons/`. `widget_type` (default
`m.custom`) and `data` are as in a widget's state event.

`"world_relay": true` on a widget lets it ask the user to act as them in 3D worlds (rooms of type
`org.matrix.msc3815.world`) without signing in, on that site only. Its url must be https, or localhost
for development. Only bundle a site you trust: whoever controls it can act as those users in worlds too.

**Games** are webxdc (`.xdc`) or Flash (`.swf`, in a build with Ruffle) files, from either:

- a file served with Haven: put it in `element-web/apps/web/res/games/` before building, for the web
  and desktop apps alike, or in `games/` next to a web build's `index.html`. `url` is relative to that
  page. An `https://` url works too, if its server allows cross-origin requests;
- an `mxc://` URI that all users' servers can fetch.

A game's save and moves are kept by a hash of its file, so a new version of the file starts afresh.
`flash` says what kind of file it is when its url doesn't end in `.swf`; `icon` is an image served
with Haven, an https URL or an `mxc://` URI.

### Bridge widgets

The Fediverse, Bluesky and Nostr widgets are built into Haven (see
[building.md](building.md#bridge-widgets)). A widget entry with `bundle` opens Haven's copy of one
instead of its `url`:

```json
{
    "id": "bluesky",
    "type": "widget",
    "name": "Bluesky",
    "bundle": "bluesky",
    "url": "https://pds.haven.software/widget?matrix_user_id=$matrix_user_id&theme=$theme",
    "avatar": "mxc://example.org/abcdef"
}
```

`bundle` is the widget's name in the build: `fediverse`, `bluesky` or `nostr`. `url` is still
needed: it's the bridge's own page, opened where Haven's copy can't be (see below), and copies of
that page in rooms count as this app, showing once in the user's apps. Which bridges the copy uses
is set when it's built, not here.

The desktop app serves each copy from an origin of its own. The web app needs them on a site other
than Haven's, as widgets can reach the storage of the site they're on. Serve the build's
`bridge-widgets/` folder from one and point Haven at it:

```json
"haven": {
    "bridge_widgets_url": "https://{name}.widgets.example.org/bridge-widgets/{name}/"
}
```

`{name}` is replaced by the widget's name, so with a wildcard DNS record and certificate each widget
gets a hostname of its own; a single hostname without `{name}` works too. On Haven's own origin it's
ignored. Without it, the web app opens each app's `url`.

## Blockquote style

A message line starting with `> ` renders as stock Element's normal blockquote (a bordered,
indented block) by default. Set this to have it render as greentext instead — the imageboard/
fediverse style: plain green text, no border or indent.

```json
"haven": {
    "blockquote_style": "greentext"
}
```

This is only the default. Each user can pick their own style under Settings > Preferences >
Composer, which then applies to what they send on every device.

## Game sandbox

webxdc games (`.xdc` files), and Flash games in a build with Ruffle (see
[building.md](building.md#flash-games)), play where they're posted, in a sandbox walled off from
Haven itself. With nothing set, the web app uses a sandbox bundled with Haven: it needs no setup
and runs most games, IndexedDB storage included (kept in the player's save). A few games need more
than it can give (more than one page) and say so when they stop. For those, serve the build's
`webxdc-sandbox/` folder from a site of its own and point Haven at it:

```json
"haven": {
    "webxdc_sandbox_url": "https://{id}.games.example.org/webxdc-sandbox/"
}
```

The sandbox must be on a different origin from Haven, or it's ignored. `{id}` is replaced by each
game's own id, so with a wildcard DNS record and certificate every game gets a hostname of its own;
a single hostname without `{id}` works too. The desktop app has its own sandbox and ignores this.

## Message translation

Messages and Social posts in a language the user doesn't read get a "Translate with LibreTranslate"
link, and every message not clearly in their language offers the same in its options menu. Haven
doesn't translate anything itself: the link opens the translation site in a new tab (the system
browser, in the desktop app) with the message's text and the language to translate into filled in,
so the site is sent the message's text. The link always names the site.

Each user picks the site (LibreTranslate, Google Translate, DeepL, Bing Translator, Yandex
Translate, or Off) and the language to translate into (the app's language by default) under
Settings > Preferences > Translation.

To change the site everyone starts with, or add one of your own, such as a LibreTranslate you host:

```json
"haven": {
    "translation": {
        "default_service": "ours",
        "services": [
            {
                "id": "ours",
                "name": "Example Translate",
                "url": "https://translate.example.org/?source={source}&target={target}&q={text}"
            }
        ]
    }
}
```

`{text}` is replaced with the message's text, `{target}` with the language to translate into and
`{source}` (optional) with the message's language, or `auto` when it isn't known. The url must be
https. `default_service` can also be a built-in site's id (`libretranslate`, `google`, `deepl`,
`bing`, `yandex`), or `off` to have translation off until each user turns it on.

To turn translation off for everyone, removing its links and settings:

```json
"haven": {
    "translation": { "enabled": false }
}
```

## Native Social post event type

```json
"features": {
    "feature_msc4501_native_post_type": "enable"
}
```

Off by default. When on, Social sends new posts as the native `org.matrix.msc4501.social.post`
event type (see [MSC4501](https://github.com/matrix-org/matrix-spec-proposals/pull/4501)) instead
of wrapping them in `m.room.message`. Leave this off unless every client your users actually use to
read Social already understands the native type — a client that doesn't will just show nothing for
those posts.

Deliberately host-only: this is left out of the Labs page (Settings > Labs) that Element's own
`show_labs_settings`/`features` mechanism would otherwise expose it through, since flipping it on
per-device would silently break reading Social for anyone still on a client that doesn't understand
the native event type yet - this is meant to be a considered, whole-deployment decision by whoever
runs the homeserver/build, not a casual per-user toggle. Still fully controlled by the `features`
block above regardless.

## Removing the login/register footer links

Not Haven-specific, but worth knowing about since Haven's own default footer link differs from
stock Element's: this is stock config.json's own `branding.auth_footer_links` field, which fully
replaces the footer's links (including "Powered by Matrix").

```json
"branding": {
    "auth_footer_links": []
}
```

removes them entirely. Give it your own list instead of `[]` to replace them rather than remove
them:

```json
"branding": {
    "auth_footer_links": [
        { "text": "Blog", "url": "https://example.com/blog" }
    ]
}
```
