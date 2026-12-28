# macOS

`Haven-macos-universal.dmg` on the [Releases](https://github.com/Haven-Organization/haven-desktop/releases)
page runs on Apple Silicon and Intel Macs with macOS 12 Monterey or newer.

It isn't signed with an Apple Developer certificate or notarized by Apple yet, so the first time you
open it, macOS blocks it with a message such as "Apple could not verify "Haven" is free of malware" or
"Haven is damaged and can't be opened". Only allow it for a copy downloaded from Haven's own Releases
page.

## Install

1. Open `Haven-macos-universal.dmg`.
2. Drag Haven to the Applications folder.
3. Allow it to run, in one of the two ways below.

### With Terminal (any macOS version)

Open Terminal (in Applications, Utilities) and run:

```
xattr -dr com.apple.quarantine /Applications/Haven.app
```

Then open Haven as usual. This is the way to use if macOS says Haven is damaged.

### With System Settings

1. Open Haven from Applications. When macOS blocks it, click Done.
2. Open System Settings, Privacy & Security, and scroll down to Security.
3. Next to the message that Haven was blocked, click Open Anyway, then confirm with your password or
   Touch ID.

On macOS 14 Sonoma and older, you can instead Control-click Haven in Applications, choose Open, and
click Open in the dialog.

## What this does

Your browser marks everything it downloads as quarantined, and macOS checks quarantined apps with
Apple before their first launch. Haven has no Apple signature for it to check, so it refuses. The
Terminal command removes the quarantine mark from Haven only; Open Anyway records the same exception.
macOS's other protections stay on, and you only need to do this once for each copy you download.

## Updating

Haven doesn't update itself on macOS. To update, download the new `Haven-macos-universal.dmg` and drag
Haven to Applications again, replacing the old copy, then allow it to run again the same way. Your
account and settings are kept.
