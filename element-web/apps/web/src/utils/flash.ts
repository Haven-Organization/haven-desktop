/*
 * Haven: Flash games (.swf files) shared in rooms and Social posts, played with Ruffle
 * (https://ruffle.rs), when the build has it (HAVEN_RUFFLE, see scripts/fetch-ruffle.mjs).
 *
 * A Flash game plays like a webxdc game, in the same sandbox, with the same card, saves and pop-out:
 * it's packaged as one here, from the movie, Ruffle's files (served with Haven, under ruffle/), and
 * a page that starts Ruffle on the movie. Ruffle keeps a game's saves (Flash "shared objects") in
 * localStorage, which the sandbox keeps as the player's save. Ruffle only writes them when the game
 * asks or the page is left, so the page also has it write them when Haven saves, and every 10 seconds.
 */

import { isWebxdcFile, type WebxdcArchive, WebxdcArchiveError, WEBXDC_MAX_ARCHIVE_SIZE, webxdcSaveKey } from "./webxdc";

type FileContent = Parameters<typeof isWebxdcFile>[0];

export const FLASH_MIMETYPES = new Set(["application/x-shockwave-flash", "application/vnd.adobe.flash.movie"]);

/** The movie's name in its package. Fixed, as Ruffle names the game's saves after it. */
const MOVIE = "movie.swf";

/** How often Ruffle is asked to write the game's saves, for games that don't ask it themselves. */
const SAVE_EVERY_MS = 10_000;

/** The version of Ruffle this build has, or "" when it has none. */
export function ruffleVersion(): string {
    return process.env.HAVEN_RUFFLE || "";
}

/** Whether a message is a Flash movie. */
export function isFlashFile(content: FileContent): boolean {
    if (!content || (!content.url && !content.file?.url)) return false;
    if (content.msgtype && content.msgtype !== "m.file") return false;
    return isFlashName(content.filename ?? content.body ?? "", content.info?.mimetype);
}

/** Whether a file with this name and type is a Flash movie: a file about to be sent, say. */
export function isFlashName(name: string, mimetype?: string): boolean {
    const type = mimetype?.toLowerCase();
    if (type && FLASH_MIMETYPES.has(type)) return true;
    return /\.swf$/i.test(name.trim());
}

/** Whether a message is a game Haven can play here: a webxdc game, or Flash when the build has Ruffle. */
export function isGameFile(content: FileContent): boolean {
    return isWebxdcFile(content) || (!!ruffleVersion() && isFlashFile(content));
}

let ruffleFiles: Promise<WebxdcArchive["files"]> | undefined;

/** Ruffle's files, fetched from Haven's own build once a Flash game is first played. */
function loadRuffle(): Promise<WebxdcArchive["files"]> {
    ruffleFiles ??= (async () => {
        const base = new URL("ruffle/", window.location.href);
        const response = await fetch(new URL("ruffle.json", base));
        if (!response.ok) throw new Error(`no Ruffle in this build (${response.status})`);
        const { files } = (await response.json()) as { files: string[] };
        return Promise.all(
            files.map(async (name): Promise<[string, ArrayBuffer, string]> => {
                const file = await fetch(new URL(name, base));
                if (!file.ok) throw new Error(`Ruffle's ${name} is missing (${file.status})`);
                const type = name.endsWith(".wasm") ? "application/wasm" : "text/javascript";
                return [name, await file.arrayBuffer(), type];
            }),
        );
    })();
    // A failure is tried again next time.
    ruffleFiles.catch(() => (ruffleFiles = undefined));
    return ruffleFiles;
}

/** Thrown when Ruffle itself couldn't be loaded, as opposed to the movie being no good. */
export class FlashPlayerError extends Error {}

/**
 * The page that plays the movie: Ruffle, with no way out to the internet.
 *
 * With `capture`, it's the page that picks a thumbnail as the movie is sent (FlashThumbnailPicker):
 * muted, drawn with Ruffle's canvas renderer (its usual WebGL one can't be read back), and it
 * answers Haven's "xdc.captureFrame" with what's on screen, the movie's own area without the bars
 * around it, as "xdc.frame" with a PNG (or null when nothing is showing yet: a blank screen).
 */
function playerPage(title: string, capture = false): string {
    const config = {
        ...(capture ? { preferredRenderer: "canvas" } : {}),
        publicPath: "./",
        polyfills: false,
        autoplay: "on",
        unmuteOverlay: "hidden",
        splashScreen: false,
        letterbox: "on",
        allowNetworking: "none",
        openUrlMode: "deny",
        allowScriptAccess: false,
        warnOnUnsupportedContent: false,
        showSwfDownload: false,
        contextMenu: "rightClickOnly",
        logLevel: "warn",
    };
    const escaped = title.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
    return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escaped}</title>
<style>
  html, body { margin: 0; height: 100%; background: #000; overflow: hidden; }
  #player, #player > * { width: 100%; height: 100%; display: block; }
</style>
</head>
<body>
<div id="player"></div>
<script>window.RufflePlayer = { config: ${JSON.stringify(config)} };</script>
<script src="ruffle.js"></script>
<script>
  var player = null;
  window.addEventListener("load", function () {
    player = window.RufflePlayer.newest().createPlayer();
    document.getElementById("player").appendChild(player);
    var api = player.ruffle ? player.ruffle() : player;
    api.load({ url: ${JSON.stringify(MOVIE)} });
    ${capture ? CAPTURE_MUTE : ""}
  });${capture ? CAPTURE_SCRIPT : ""}
  // Ruffle writes a game's saves when the game asks, and when the page is left. Many games never
  // ask, so it's also told the page is being left when Haven wants the save, and every little while.
  function writeSaves() { window.dispatchEvent(new Event("pagehide")); }
  window.addEventListener("xdc-save", writeSaves);
  setInterval(writeSaves, ${SAVE_EVERY_MS});
</script>
</body>
</html>
`;
}

/** The capture page plays muted: Ruffle sets the volume again as the movie loads. */
const CAPTURE_MUTE = `api.volume = 0;
    player.addEventListener("loadedmetadata", function () { api.volume = 0; });`;

/** The capture page's answer to "xdc.captureFrame" (see playerPage). */
const CAPTURE_SCRIPT = `
  window.addEventListener("message", function (event) {
    var data = event.data;
    if (event.source !== window.parent || !data || data.type !== "xdc.captureFrame") return;
    function reply(image) {
      event.source.postMessage({ type: "xdc.frame", token: data.token, id: data.id, image: image }, event.origin);
    }
    var api = player && (player.ruffle ? player.ruffle() : player);
    var meta = api && api.metadata;
    var canvas = player && player.shadowRoot && player.shadowRoot.querySelector("canvas");
    if (!meta || !meta.width || !meta.height || !canvas || !canvas.width || !canvas.height) return reply(null);
    // The movie's area: it's fitted to the canvas, with bars along two sides.
    var scale = Math.min(canvas.width / meta.width, canvas.height / meta.height);
    var w = Math.round(meta.width * scale), h = Math.round(meta.height * scale);
    var x = Math.round((canvas.width - w) / 2), y = Math.round((canvas.height - h) / 2);
    var out = document.createElement("canvas");
    out.width = w;
    out.height = h;
    var context = out.getContext("2d");
    try {
      context.drawImage(canvas, x, y, w, h, 0, 0, w, h);
      // A screen of one color is a game that hasn't drawn anything yet.
      var probe = document.createElement("canvas");
      probe.width = probe.height = 16;
      var pc = probe.getContext("2d");
      pc.drawImage(out, 0, 0, 16, 16);
      var px = pc.getImageData(0, 0, 16, 16).data, colors = {}, count = 0;
      for (var i = 0; i < px.length; i += 4) {
        var key = px[i] + "," + px[i + 1] + "," + px[i + 2];
        if (!colors[key]) { colors[key] = 1; count++; }
      }
      if (count < 4) return reply(null);
      out.toBlob(function (blob) { reply(blob); }, "image/png");
    } catch (e) {
      reply(null);
    }
  });`;

/**
 * Package a Flash movie with Ruffle, to play like a webxdc game. Throws WebxdcArchiveError for a
 * file that isn't a Flash movie, and FlashPlayerError when Ruffle couldn't be loaded.
 */
export async function readFlashArchive(
    blob: Blob,
    name: string,
    { capture = false }: { capture?: boolean } = {},
): Promise<WebxdcArchive> {
    if (blob.size > WEBXDC_MAX_ARCHIVE_SIZE) throw new WebxdcArchiveError("too large");
    const movie = await blob.arrayBuffer();
    // "FWS", "CWS" or "ZWS": uncompressed, zlib or LZMA.
    const signature = new TextDecoder().decode(new Uint8Array(movie, 0, Math.min(3, movie.byteLength)));
    if (!["FWS", "CWS", "ZWS"].includes(signature)) throw new WebxdcArchiveError("not a Flash movie");

    let ruffle: WebxdcArchive["files"];
    try {
        ruffle = await loadRuffle();
    } catch (e) {
        throw new FlashPlayerError(e instanceof Error ? e.message : String(e));
    }
    return {
        saveKey: await webxdcSaveKey(movie),
        manifest: { name },
        files: [
            ["index.html", new TextEncoder().encode(playerPage(name, capture)).buffer, "text/html"],
            ...ruffle,
            [MOVIE, movie, "application/x-shockwave-flash"],
        ],
    };
}
