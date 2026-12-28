# Haven features

What Haven adds on top of Element.

## Social

- **Social app:** A social media view built on Matrix rooms
  ([MSC4501](https://github.com/matrix-org/matrix-spec-proposals/pull/4501)). Make a profile, follow
  people, join groups, and read everything in one Feed.
- **Posts:** Post with images and files, then like, repost, quote, reply and react with any emoji.
  You can edit your posts after sending them.
- **Threads:** Replies show as connected chains, the way they do on other social sites.
- **Search:** Find people, groups and posts from Social's Search section.
- **Mentions:** Autocomplete users and rooms while writing a post, and use custom emoji in it.
- **Repost check:** A badge shows whether a repost or quoted post matches the original.
- **Posting permissions:** Choose who can post on your profile or in your group, and let people ask
  to join.
- **External handles:** Show a linked non-Matrix account, such as a Fediverse handle, next to a name,
  from the user's profile connections
  ([MSC4607](https://github.com/matrix-org/matrix-spec-proposals/pull/4607)). When a bridge vouches
  for a bridged user's handle, their posts show it in place of their Matrix ID. The older
  [MSC4503](https://github.com/matrix-org/matrix-spec-proposals/pull/4503) handles are a lab (see
  [labs.md](labs.md)).
- **Per-message profiles:** Messages sent with their own name and avatar show them, in chat and in
  Social ([MSC4144](https://github.com/matrix-org/matrix-spec-proposals/pull/4144)).

## Emoji, stickers and reactions
<img width="387" height="451" alt="image" src="https://github.com/user-attachments/assets/5624e159-a715-4b5d-aec9-5bfd1e2b2f11" />
<img width="386" height="453" alt="image" src="https://github.com/user-attachments/assets/8cdcc309-6371-4341-b6a0-a42a37f0c7ca" />

- **Custom emoji and stickers:** Use image packs from your account and your rooms, with a new picker
  ([MSC2545](https://github.com/matrix-org/matrix-spec-proposals/pull/2545)).
- **Pack management:** Create, edit, copy and delete packs, and add any emoji or sticker you see to
  one of your own.
- **Custom emoji reactions:** React with custom emoji, animated ones included
  ([MSC4027](https://github.com/matrix-org/matrix-spec-proposals/pull/4027)).
- **Pack references:** See which pack a custom emoji or sticker came from, and get it for yourself
  ([MSC4459](https://github.com/matrix-org/matrix-spec-proposals/pull/4459)).
- **Freeform reactions:** React with any text, not just emoji.
- **Reactions dialog:** See who reacted with what on any message.
- **Reaction size:** Make reaction pills bigger or smaller under Appearance.
- **Emoji style:** Pick a default skin tone, and whether the gun emoji is a revolver, a handgun or a
  water pistol.

## Games and media
<img width="614" height="306" alt="image" src="https://github.com/user-attachments/assets/4bdb1433-07da-4594-bec2-ab9cf625d102" />
<img width="723" height="856" alt="image" src="https://github.com/user-attachments/assets/cd11aa07-fd98-41e0-a226-d362c1b6cced" />

- **Games in chat:** Play webxdc games (`.xdc`) right where they're posted, with saves and live
  multiplayer.
- **Flash games:** Play `.swf` games with the built-in Ruffle player.
- **Link embeds:** YouTube, Twitch, X and direct media links play inside the message.
- **HEIC images:** Photos from iPhones show like any other image.
- **Translate links:** Messages in other languages get a "Translate with ..." link to the site you
  choose, or none.

## Apps and widgets
<img width="472" height="305" alt="image" src="https://github.com/user-attachments/assets/6805d895-0171-4571-99f3-3ca56d33dafa" />

- **Apps:** Social and other apps open from the space bar, with a picker to pin the ones you use.
- **Widgets as apps:** Add a room's widget to your apps and open it full size, without going to the
  room.
- **Games as apps:** Add a game to your apps and play it on a page of its own.
- **Pop-out windows:** Pop an app or a widget out into a window of its own that stays connected.

## Room list
<img width="301" height="370" alt="image" src="https://github.com/user-attachments/assets/70ca3723-a832-4f05-b19e-e5dc9b32c24d" />
<img width="377" height="355" alt="image" src="https://github.com/user-attachments/assets/66deeab7-3e6f-424d-9866-f8eb71e21de9" />

- **Per-section settings:** Each room list section has its own sort order and its own message
  preview setting.
- **Backdrop:** The blurred space avatar behind the room list is back, with a setting for how strong
  it is.
- **Unreads filter:** Choose whether Unreads shows every unread room or only ones that notify you.
- **Old room list:** The previous room list is available as an option.
- **Hide the spaces bar:** Turn off the spaces bar and switch spaces from the room list header.
- **Faster room switching:** Alt+Up/Down skips through rooms without loading each one.

## Rooms and people
<img width="316" height="437" alt="image" src="https://github.com/user-attachments/assets/c3d9864c-f2c1-4a96-8206-7e37e355855e" />
<img width="310" height="300" alt="image" src="https://github.com/user-attachments/assets/33d34266-8c20-46be-a533-640c6e7f2325" />

- **Banners:** Rooms and spaces can have a banner
  ([MSC4221](https://github.com/matrix-org/matrix-spec-proposals/pull/4221)), and so can profiles
  ([MSC4427](https://github.com/matrix-org/matrix-spec-proposals/pull/4427)).
- **Formatted names:** Display names and room names show bold, italics and custom emoji when they
  have them ([MSC4589](https://github.com/matrix-org/matrix-spec-proposals/pull/4589),
  [MSC4591](https://github.com/matrix-org/matrix-spec-proposals/pull/4591)). Turn it off under
  Appearance.
- **Device list:** See a user's devices from their profile again, with developer mode on.
- **Mutual rooms:** See which rooms you share with someone from their profile.
- **Room topic:** The room's topic shows under its name in the header.
- **Greentext:** Choose whether lines starting with `>` show as quotes or as greentext.
- **Remove messages:** Remove a user's recent messages, or your own, in one go.
- **Forwarding:** Forward just a file, or just its caption.
- **Encrypted DMs:** Choose whether a new DM is encrypted before sending the first message.
- **Pinned messages banner:** Hide it if you don't want it.

## General

- **Keyboard shortcuts:** Change any keyboard shortcut, and use H/J/K/L to move through lists and
  the emoji picker.
- **Notification sound:** Set one custom notification sound for every room.
