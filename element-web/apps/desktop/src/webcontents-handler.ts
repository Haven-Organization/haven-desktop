/*
Copyright 2021-2024 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import {
    clipboard,
    Menu,
    MenuItem,
    shell,
    dialog,
    ipcMain,
    type WebContents,
    type ContextMenuParams,
    type DownloadItem,
    type FileFilter,
    type MenuItemConstructorOptions,
    type IpcMainEvent,
    type Event,
} from "electron";
import url from "node:url";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";

import { _t } from "./language-helper.js";
import { saveImageToFile } from "./save-image.js";
import { getConfig } from "./config.js";
import { isOwnFrame } from "./internal-requests.js";

const MAILTO_PREFIX = "mailto:";

const PERMITTED_URL_SCHEMES: string[] = ["http:", "https:", MAILTO_PREFIX];

/**
 * Work out the filters a save dialog should offer so that a file keeps its own extension.
 *
 * A dialog which only offers "All Files" lets someone replace "photo.jpg" with "photo" and end up
 * with a file the shell no longer knows how to open — the extension is simply gone. Naming the
 * file's own type first means the dialog puts the extension back, which is what a browser already
 * does for the same download.
 *
 * @param fileName - The name being suggested to the user, which may carry no extension at all.
 * @returns Filters to pass to a save dialog, or undefined when there is no extension to preserve.
 */
function saveDialogFilters(fileName: string): FileFilter[] | undefined {
    // extname() keeps the leading dot, and returns an empty string for a name which has none.
    const extension = path.extname(fileName).slice(1);
    if (!extension) return undefined;
    return [
        { name: _t("save_dialog|named_file_type", { extension: extension.toUpperCase() }), extensions: [extension] },
        { name: _t("save_dialog|all_files"), extensions: ["*"] },
    ];
}

/**
 * Given a save path the user picked, returns a path that won't clobber an existing file - the same
 * name if it's free, otherwise " (1)"/" (2)"/etc. appended before the extension, same as Chrome's
 * own download manager. The GTK save dialog used on Linux doesn't ask before overwriting unless
 * explicitly told to (unlike macOS/Windows, which always do), so relying on the dialog's own
 * confirmation isn't an option here - this sidesteps it entirely rather than adding a prompt Chrome
 * itself doesn't show either.
 *
 * @param filePath - the path returned from a save dialog
 * @returns `filePath` unchanged if nothing exists there yet, otherwise the first available
 * "name (n).ext" alongside it
 */
function nonCollidingPath(filePath: string): string {
    if (!fs.existsSync(filePath)) return filePath;
    const dir = path.dirname(filePath);
    const ext = path.extname(filePath);
    const base = path.basename(filePath, ext);
    let n = 1;
    let candidate: string;
    do {
        candidate = path.join(dir, `${base} (${n})${ext}`);
        n++;
    } while (fs.existsSync(candidate));
    return candidate;
}

function safeOpenURL(target: string): void {
    // openExternal passes the target to open/start/xdg-open,
    // so put fairly stringent limits on what can be opened
    // (for instance, open /bin/sh does indeed open a terminal
    // with a shell, albeit with no arguments)
    const parsedUrl = url.parse(target);
    if (PERMITTED_URL_SCHEMES.includes(parsedUrl.protocol!)) {
        // explicitly use the URL re-assembled by the url library,
        // so we know the url parser has understood all the parts
        // of the input string
        const newTarget = url.format(parsedUrl);
        void shell.openExternal(newTarget);
    }
}

function onWindowOrNavigate(ev: Event, target: string): void {
    // always prevent the default: if something goes wrong,
    // we don't want to end up opening it in the electron
    // app, as we could end up opening any sort of random
    // url in a window that has node scripting access.
    ev.preventDefault();
    safeOpenURL(target);
}

function onLinkContextMenu(ev: Event, params: ContextMenuParams, webContents: WebContents): void {
    let url = params.linkURL || params.srcURL;

    if (url.startsWith("vector://vector/webapp")) {
        // Avoid showing a context menu for app icons
        if (params.hasImageContents) return;
        const baseUrl = getConfig().web_base_url;
        // Rewrite URL so that it can be used outside the app
        url = baseUrl + url.substring(23);
    }

    const popupMenu = new Menu();
    // No point trying to open blob: URLs in an external browser: it ain't gonna work.
    if (!url.startsWith("blob:")) {
        popupMenu.append(
            new MenuItem({
                label: url,
                click(): void {
                    safeOpenURL(url);
                },
            }),
        );
    }

    if (params.hasImageContents) {
        popupMenu.append(
            new MenuItem({
                label: _t("right_click_menu|copy_image"),
                accelerator: "c",
                click(): void {
                    webContents.copyImageAt(params.x, params.y);
                },
            }),
        );
    }

    // No point offering to copy a blob: URL either
    if (!url.startsWith("blob:")) {
        // Special-case e-mail URLs to strip the `mailto:` like modern browsers do
        if (url.startsWith(MAILTO_PREFIX)) {
            popupMenu.append(
                new MenuItem({
                    label: _t("right_click_menu|copy_email"),
                    accelerator: "a",
                    click(): void {
                        void clipboard.writeText(url.substr(MAILTO_PREFIX.length));
                    },
                }),
            );
        } else {
            popupMenu.append(
                new MenuItem({
                    label: params.hasImageContents
                        ? _t("right_click_menu|copy_image_url")
                        : _t("right_click_menu|copy_link_url"),
                    accelerator: "a",
                    click(): void {
                        void clipboard.writeText(url);
                    },
                }),
            );
        }
    }

    // XXX: We cannot easily save a blob from the main process as
    // only the renderer can resolve them so don't give the user an option to.
    if (params.hasImageContents && !url.startsWith("blob:")) {
        popupMenu.append(
            new MenuItem({
                label: _t("right_click_menu|save_image_as"),
                accelerator: "s",
                async click(): Promise<void> {
                    const targetFileName = params.suggestedFilename || params.altText || "image.png";
                    const { filePath } = await dialog.showSaveDialog({
                        defaultPath: targetFileName,
                        filters: saveDialogFilters(targetFileName),
                    });

                    if (!filePath) return; // user cancelled dialog

                    try {
                        await saveImageToFile(url, nonCollidingPath(filePath), webContents.session);
                    } catch (err) {
                        console.error(err);
                        void dialog.showMessageBox({
                            type: "error",
                            title: _t("right_click_menu|save_image_as_error_title"),
                            message: _t("right_click_menu|save_image_as_error_description"),
                        });
                    }
                },
            }),
        );
    }

    // popup() requires an options object even for no options
    popupMenu.popup({});
    ev.preventDefault();
}

function cutCopyPasteSelectContextMenus(
    params: ContextMenuParams,
    webContents: WebContents,
): MenuItemConstructorOptions[] {
    const options: MenuItemConstructorOptions[] = [];

    if (params.misspelledWord) {
        params.dictionarySuggestions.forEach((word) => {
            options.push({
                label: word,
                click: () => {
                    webContents.replaceMisspelling(word);
                },
            });
        });
        options.push(
            {
                type: "separator",
            },
            {
                label: _t("right_click_menu|add_to_dictionary"),
                click: () => {
                    webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord);
                },
            },
            {
                type: "separator",
            },
        );
    }

    options.push(
        {
            role: "cut",
            label: _t("action|cut"),
            accelerator: "t",
            enabled: params.editFlags.canCut,
        },
        {
            role: "copy",
            label: _t("action|copy"),
            accelerator: "c",
            enabled: params.editFlags.canCopy,
        },
        {
            role: "paste",
            label: _t("action|paste"),
            accelerator: "p",
            enabled: params.editFlags.canPaste,
        },
        {
            role: "pasteAndMatchStyle",
            enabled: params.editFlags.canPaste,
        },
        {
            role: "selectAll",
            label: _t("action|select_all"),
            accelerator: "a",
            enabled: params.editFlags.canSelectAll,
        },
    );
    return options;
}

function onSelectedContextMenu(ev: Event, params: ContextMenuParams, webContents: WebContents): void {
    const items = cutCopyPasteSelectContextMenus(params, webContents);
    const popupMenu = Menu.buildFromTemplate(items);

    // popup() requires an options object even for no options
    popupMenu.popup({});
    ev.preventDefault();
}

function onEditableContextMenu(ev: Event, params: ContextMenuParams, webContents: WebContents): void {
    const items: MenuItemConstructorOptions[] = [
        { role: "undo" },
        { role: "redo", enabled: params.editFlags.canRedo },
        { type: "separator" },
        ...cutCopyPasteSelectContextMenus(params, webContents),
    ];

    const popupMenu = Menu.buildFromTemplate(items);

    // popup() requires an options object even for no options
    popupMenu.popup({});
    ev.preventDefault();
}

let userDownloadIndex = 0;
const userDownloadMap = new Map<number, string>(); // Map from id to path
ipcMain.on("userDownloadAction", async function (ev: IpcMainEvent, { id, open = false }) {
    const path = userDownloadMap.get(id);
    userDownloadMap.delete(id);
    if (open && path) {
        // openPath resolves to a non-empty error string on failure, an empty one on success.
        const error = await shell.openPath(path);
        if (error) {
            console.error(`Failed to open downloaded file ${path}: ${error}`);
            void dialog.showMessageBox({
                type: "error",
                title: _t("download|unable_to_open_title"),
                message: _t("download|unable_to_open_description"),
                detail: error,
            });
        }
    }
});

// Haven: widgets pop out into Haven's own page (widget_popout.html, see the web app's
// src/apps/framework/widgetPopout), which keeps them connected to the client. That page opens as
// an app window; every other new window still goes to the system browser.
const WIDGET_POPOUT_URL = "vector://vector/webapp/widget_popout.html";
const WIDGET_POPOUT_NAME_PREFIX = "haven_widget_popout_";

// Known to Haven's own pages only, so a site embedded in the app can't open the window.
const popoutToken = randomUUID().replaceAll("-", "");
ipcMain.handle("getPopoutToken", (ev) => (isOwnFrame(ev.senderFrame) ? popoutToken : ""));

export function isWidgetPopout(details: { url: string; frameName: string }, token = popoutToken): boolean {
    return details.url === WIDGET_POPOUT_URL && details.frameName.startsWith(`${WIDGET_POPOUT_NAME_PREFIX}${token}_`);
}

// Haven: links are opened without a click too, so a site embedded in the app could open them without end.
const OPENS_AT_ONCE = 10;
const OPEN_EVERY_MS = 1000;

export class OpenLimit {
    private left = OPENS_AT_ONCE;
    private at: number;

    public constructor(private readonly now: () => number = Date.now) {
        this.at = now();
    }

    public take(): boolean {
        const now = this.now();
        this.left = Math.min(OPENS_AT_ONCE, this.left + (now - this.at) / OPEN_EVERY_MS);
        this.at = now;
        if (this.left < 1) return false;
        this.left--;
        return true;
    }
}

const openLimit = new OpenLimit();

// Haven: matrix.to links that open a new window (from a widget, which Haven's page can't see clicks
// in) go to the main window, which opens them the same way it opens timeline links.
const MATRIX_TO_PERMALINK = /^https:\/\/matrix\.to\/#\/[!#@+$]/;

export function isMatrixToPermalink(target: string): boolean {
    return MATRIX_TO_PERMALINK.test(target);
}

function openPermalinkInApp(target: string): boolean {
    const win = global.mainWindow;
    if (!win || win.isDestroyed()) return false;
    win.webContents.send("navigatePermalink", target);
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    return true;
}

export default function registerWebContentsHandlers(webContents: WebContents, isWidgetPopoutWindow = false): void {
    webContents.setWindowOpenHandler((details) => {
        if (isWidgetPopout(details)) {
            return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true } };
        }
        if (!openLimit.take()) return { action: "deny" };
        if (isMatrixToPermalink(details.url) && openPermalinkInApp(details.url)) {
            return { action: "deny" };
        }
        safeOpenURL(details.url);
        return { action: "deny" };
    });

    // Haven: the pop-out window gets the same link, navigation and context menu handling.
    webContents.on("did-create-window", (win): void => {
        win.setMenuBarVisibility(false);
        registerWebContentsHandlers(win.webContents, true);
    });

    webContents.on("will-navigate", (ev: Event, target: string): void => {
        // Haven: a pop-out window stays the page it was opened as
        if (target.startsWith("vector://") && (!isWidgetPopoutWindow || target === WIDGET_POPOUT_URL)) return;
        if (!openLimit.take()) return ev.preventDefault();
        return onWindowOrNavigate(ev, target);
    });

    webContents.on("context-menu", function (ev: Event, params: ContextMenuParams): void {
        if (params.linkURL || params.srcURL) {
            onLinkContextMenu(ev, params, webContents);
        } else if (params.selectionText) {
            onSelectedContextMenu(ev, params, webContents);
        } else if (params.isEditable) {
            onEditableContextMenu(ev, params, webContents);
        }
    });

    // The session is shared with the main window, which already handles its downloads.
    if (isWidgetPopoutWindow) return;

    webContents.session.on("will-download", (event: Event, item: DownloadItem): void => {
        // Electron only offers "All Files" unless it is told otherwise, so say what this download is
        // before it puts the save dialog up.
        const filters = saveDialogFilters(item.getFilename());
        if (filters) item.setSaveDialogOptions({ filters });

        item.once("done", (event, state) => {
            if (state === "completed") {
                const savePath = item.getSavePath();
                const id = userDownloadIndex++;
                userDownloadMap.set(id, savePath);
                webContents.send("userDownloadCompleted", {
                    id,
                    name: path.basename(savePath),
                });
            }
        });
    });
}
