# Labs

Labs are features that are still experimental. They're off unless you turn them on.

Haven supports all of Element's labs, listed in
[Element's labs documentation](../element-web/docs/labs.md), plus the Haven labs below.

## Turning labs on

To let users turn labs on and off themselves under Settings > Labs, set this in `config.json`:

```json
"show_labs_settings": true
```

To turn a lab on for everyone, whether or not the Labs page shows, list it under `features`:

```json
"features": {
    "feature_haven_multi_account": true
}
```

See [Element's config documentation](../element-web/docs/config.md) for more on both.

## Haven labs

### Multiple accounts (`feature_haven_multi_account`)

Add more accounts and switch between them from the user menu. Each account keeps its own data and
encryption. Rooms that only another account is in can show alongside the current account's, and you
can choose which account sends in each room. Manage accounts in Settings > Account.

Each account's "..." menu there can give it a shortcut. Typing `/q Hello` sends "Hello" as the
account with the shortcut `q`, whichever account the room normally sends as, and the account button
next to the composer shows that account while you type. Commands that make a message can follow
it, such as `/q /me waves`, `/q /shrug` or `/q /rainbow Hello`; other commands can't. A shortcut
can't be the name of a slash command or another account's shortcut.

### Formatted names (`feature_msc4589_formatted_displaynames`)

Show display names and room names with bold, italics and custom emoji when they have them
([MSC4589](https://github.com/matrix-org/matrix-spec-proposals/pull/4589),
[MSC4591](https://github.com/matrix-org/matrix-spec-proposals/pull/4591)).

### External handles (`feature_msc4503_external_handles`)

Show the handle a bridged user has on another network, such as a Fediverse handle, next to their
name in Social and in their user info
([MSC4503](https://github.com/matrix-org/matrix-spec-proposals/pull/4503)). MSC4503 is being
replaced by [MSC4607](https://github.com/matrix-org/matrix-spec-proposals/pull/4607) profile
connections, which Haven reads without this lab, so this is only for bridges that still send MSC4503
handles. A profile's MSC4607 connection is shown first when it has both. Changing it reloads Haven.

### Native Social post event type (`feature_msc4501_native_post_type`)

Send Social posts as the native `org.matrix.msc4501.social.post` event type
([MSC4501](https://github.com/matrix-org/matrix-spec-proposals/pull/4501)) instead of
`m.room.message`. Only turn this on if every client your users read Social with understands the
native type, since other clients show nothing for those posts. Only listed when the Social app is
enabled.

### Old room list (`Haven.useOldRoomList`)

Use the room list Element had before its rewrite, which Element has since removed. It's a stopgap and
may stop working as Element changes. Only listed in builds made with `HAVEN_INCLUDE_OLD_ROOM_LIST=1`.
Changing it reloads Haven.
