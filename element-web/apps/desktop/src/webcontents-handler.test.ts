/*
Copyright 2026 hayaksi1

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { dialog, shell, type WebContents } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The `userDownloadAction` listener is registered at import time, so capture the callbacks that
// `ipcMain.on` receives in order to invoke the handler under test directly.
const { ipcHandlers, menus } = vi.hoisted(() => ({
    ipcHandlers: {} as Record<string, (...args: unknown[]) => unknown>,
    // Every context menu the handler builds, in construction order, so a test can click an entry.
    menus: [] as MenuStub[],
}));

interface MenuItemStub {
    label: string;
    click?: () => void | Promise<void>;
}

interface MenuStub {
    items: MenuItemStub[];
}

vi.mock("electron", () => ({
    clipboard: { writeText: vi.fn() },
    Menu: class {
        public readonly items: MenuItemStub[] = [];
        public constructor() {
            menus.push(this);
        }
        public append(item: MenuItemStub): void {
            this.items.push(item);
        }
        public popup(): void {}
    },
    MenuItem: class {
        public readonly label: string;
        public readonly click?: () => void | Promise<void>;
        public constructor(options: MenuItemStub) {
            this.label = options.label;
            this.click = options.click;
        }
    },
    shell: { openExternal: vi.fn(), openPath: vi.fn() },
    dialog: { showMessageBox: vi.fn(), showSaveDialog: vi.fn() },
    ipcMain: {
        on: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            ipcHandlers[channel] = cb;
        }),
        handle: vi.fn((channel: string, cb: (...args: unknown[]) => unknown) => {
            ipcHandlers[channel] = cb;
        }),
    },
}));
vi.mock("./language-helper.js", () => ({ _t: (key: string): string => key }));
vi.mock("./config.js", () => ({ getConfig: (): Record<string, never> => ({}) }));
vi.mock("./save-image.js", () => ({ saveImageToFile: vi.fn() }));

const { saveImageToFile } = await import("./save-image.js");
const { default: registerWebContentsHandlers, OpenLimit } = await import("./webcontents-handler.js");

interface MockWebContents {
    setWindowOpenHandler: Mock;
    on: Mock;
    send: Mock;
    copyImageAt: Mock;
    session: { on: Mock };
    handlers: Record<string, (...args: unknown[]) => void>;
    sessionHandlers: Record<string, (...args: unknown[]) => void>;
}

function makeWebContents(): MockWebContents {
    const handlers: Record<string, (...args: unknown[]) => void> = {};
    const sessionHandlers: Record<string, (...args: unknown[]) => void> = {};
    return {
        setWindowOpenHandler: vi.fn(),
        on: vi.fn((ev: string, cb: (...args: unknown[]) => void): void => {
            handlers[ev] = cb;
        }),
        send: vi.fn(),
        copyImageAt: vi.fn(),
        session: {
            on: vi.fn((ev: string, cb: (...args: unknown[]) => void): void => {
                sessionHandlers[ev] = cb;
            }),
        },
        handlers,
        sessionHandlers,
    };
}

interface MockDownloadItem {
    once: (ev: string, cb: (...args: unknown[]) => void) => void;
    getFilename: () => string;
    getSavePath: () => string;
    setSaveDialogOptions: Mock;
    doneHandlers: Record<string, (...args: unknown[]) => void>;
}

function makeDownloadItem(savePath: string): MockDownloadItem {
    const doneHandlers: Record<string, (...args: unknown[]) => void> = {};
    return {
        once: (ev: string, cb: (...args: unknown[]) => void): void => {
            doneHandlers[ev] = cb;
        },
        getFilename: (): string => savePath.split("/").pop()!,
        getSavePath: (): string => savePath,
        setSaveDialogOptions: vi.fn(),
        doneHandlers,
    };
}

/**
 * Drives the real will-download → done("completed") flow so the download is registered the way it is
 * in production, and returns the id the handler assigned to it.
 */
function completeDownload(wc: MockWebContents, savePath: string): number {
    const item = makeDownloadItem(savePath);
    wc.sessionHandlers["will-download"]({}, item);
    item.doneHandlers["done"]({}, "completed");
    const completed = wc.send.mock.calls.find((c) => c[0] === "userDownloadCompleted");
    return (completed![1] as { id: number }).id;
}

describe("userDownloadAction handler", () => {
    let wc: MockWebContents;

    beforeEach(() => {
        vi.clearAllMocks();
        wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);
    });

    it("opens the file when the user clicks Open on a known download", async () => {
        vi.mocked(shell.openPath).mockResolvedValue("");
        const id = completeDownload(wc, "/tmp/file.pdf");

        await ipcHandlers["userDownloadAction"]({}, { id, open: true });

        expect(shell.openPath).toHaveBeenCalledWith("/tmp/file.pdf");
        expect(dialog.showMessageBox).not.toHaveBeenCalled();
    });

    it("shows the underlying error when the open fails, rather than failing silently", async () => {
        vi.mocked(shell.openPath).mockResolvedValue("LSOpenURLsWithRole failed");
        const id = completeDownload(wc, "/tmp/file.pdf");

        await ipcHandlers["userDownloadAction"]({}, { id, open: true });

        expect(shell.openPath).toHaveBeenCalledWith("/tmp/file.pdf");
        expect(dialog.showMessageBox).toHaveBeenCalledWith(
            expect.objectContaining({ type: "error", detail: "LSOpenURLsWithRole failed" }),
        );
    });

    it("does not open anything on a plain dismiss", async () => {
        const id = completeDownload(wc, "/tmp/file.pdf");

        await ipcHandlers["userDownloadAction"]({}, { id, open: false });

        expect(shell.openPath).not.toHaveBeenCalled();
    });

    it("removes the entry so a repeated open is a no-op", async () => {
        vi.mocked(shell.openPath).mockResolvedValue("");
        const id = completeDownload(wc, "/tmp/file.pdf");

        await ipcHandlers["userDownloadAction"]({}, { id, open: true });
        vi.mocked(shell.openPath).mockClear();
        await ipcHandlers["userDownloadAction"]({}, { id, open: true });

        expect(shell.openPath).not.toHaveBeenCalled();
    });
});

describe("save dialog filters", () => {
    let wc: MockWebContents;

    beforeEach(() => {
        vi.clearAllMocks();
        menus.length = 0;
        wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);
    });

    it("names a download's own file type, so renaming it does not strip the extension", () => {
        const item = makeDownloadItem("/tmp/photo.jpg");

        wc.sessionHandlers["will-download"]({}, item);

        expect(item.setSaveDialogOptions).toHaveBeenCalledWith({
            filters: [expect.objectContaining({ extensions: ["jpg"] }), expect.objectContaining({ extensions: ["*"] })],
        });
    });

    it("leaves the dialog alone for a download which has no extension to preserve", () => {
        const item = makeDownloadItem("/tmp/archive");

        wc.sessionHandlers["will-download"]({}, item);

        expect(item.setSaveDialogOptions).not.toHaveBeenCalled();
    });

    it("names the file type when saving an image from the context menu too", async () => {
        vi.mocked(dialog.showSaveDialog).mockResolvedValue({ canceled: false, filePath: "/tmp/renamed.jpg" });

        wc.handlers["context-menu"](
            { preventDefault: vi.fn() },
            { srcURL: "https://example.org/photo.jpg", hasImageContents: true, suggestedFilename: "photo.jpg" },
        );
        const saveAs = menus[0].items.find((item) => item.label === "right_click_menu|save_image_as");
        await saveAs!.click!();

        expect(dialog.showSaveDialog).toHaveBeenCalledWith(
            expect.objectContaining({
                defaultPath: "photo.jpg",
                filters: [
                    expect.objectContaining({ extensions: ["jpg"] }),
                    expect.objectContaining({ extensions: ["*"] }),
                ],
            }),
        );
    });

    it("saves under the dialog's own path when nothing is there yet", async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webcontents-handler-test-"));
        const target = path.join(dir, "photo.jpg");
        vi.mocked(dialog.showSaveDialog).mockResolvedValue({ canceled: false, filePath: target });

        wc.handlers["context-menu"](
            { preventDefault: vi.fn() },
            { srcURL: "https://example.org/photo.jpg", hasImageContents: true, suggestedFilename: "photo.jpg" },
        );
        const saveAs = menus[0].items.find((item) => item.label === "right_click_menu|save_image_as");
        await saveAs!.click!();

        expect(saveImageToFile).toHaveBeenCalledWith("https://example.org/photo.jpg", target, expect.anything());
        fs.rmSync(dir, { recursive: true });
    });

    it("picks the first free '(n)' suffix instead of the native dialog's own overwrite prompt", async () => {
        // GTK on Linux doesn't confirm overwrites unless told to, unlike macOS/Windows which
        // always do - either way, the point here is this never needs to ask at all: same as
        // Chrome's own download manager, it just finds a name nothing is using yet.
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "webcontents-handler-test-"));
        fs.writeFileSync(path.join(dir, "photo.jpg"), "existing");
        fs.writeFileSync(path.join(dir, "photo (1).jpg"), "also existing");
        const target = path.join(dir, "photo.jpg");
        vi.mocked(dialog.showSaveDialog).mockResolvedValue({ canceled: false, filePath: target });

        wc.handlers["context-menu"](
            { preventDefault: vi.fn() },
            { srcURL: "https://example.org/photo.jpg", hasImageContents: true, suggestedFilename: "photo.jpg" },
        );
        const saveAs = menus[0].items.find((item) => item.label === "right_click_menu|save_image_as");
        await saveAs!.click!();

        expect(saveImageToFile).toHaveBeenCalledWith(
            "https://example.org/photo.jpg",
            path.join(dir, "photo (2).jpg"),
            expect.anything(),
        );
        fs.rmSync(dir, { recursive: true });
    });
});

function popoutToken(origin = "vector://vector"): unknown {
    return ipcHandlers["getPopoutToken"]({ senderFrame: { origin } });
}

describe("limit on opening links", () => {
    it("allows a few at once, then one a second", () => {
        let now = 0;
        const limit = new OpenLimit(() => now);
        for (let i = 0; i < 10; i++) expect(limit.take()).toBe(true);
        expect(limit.take()).toBe(false);
        now += 1000;
        expect(limit.take()).toBe(true);
        expect(limit.take()).toBe(false);
    });
});

describe("widget pop-out windows", () => {
    it("opens only windows named by Haven's own pages", () => {
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);
        expect(popoutToken("https://widget.example")).toBe("");
        for (const frameName of ["haven_widget_popout_game", "haven_widget_popout__game"]) {
            expect(wc.setWindowOpenHandler.mock.calls[0][0]({ ...POPOUT, frameName })).toEqual({ action: "deny" });
        }
    });

    const POPOUT = {
        url: "vector://vector/webapp/widget_popout.html",
        frameName: `haven_widget_popout_${popoutToken()}_game`,
    };

    function openHandler(wc: MockWebContents): (details: { url: string; frameName: string }) => unknown {
        return wc.setWindowOpenHandler.mock.calls[0][0];
    }

    beforeEach(() => {
        vi.mocked(shell.openExternal).mockClear();
    });

    it("opens Haven's widget pop-out page as an app window", () => {
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);
        expect(openHandler(wc)(POPOUT)).toMatchObject({ action: "allow" });
        expect(shell.openExternal).not.toHaveBeenCalled();
    });

    it("still sends every other new window to the system browser", () => {
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);
        expect(openHandler(wc)({ url: "https://example.org/", frameName: POPOUT.frameName })).toEqual({
            action: "deny",
        });
        expect(shell.openExternal).toHaveBeenCalledTimes(1);
        // Not opened as a pop-out without its window name (and app URLs never go to the browser).
        expect(openHandler(wc)({ url: POPOUT.url, frameName: "" })).toEqual({ action: "deny" });
    });

    it("gives the pop-out window the same link handling, but leaves downloads to the main window", () => {
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);
        const child = makeWebContents();
        const win = { setMenuBarVisibility: vi.fn(), webContents: child };
        wc.handlers["did-create-window"](win);
        expect(win.setMenuBarVisibility).toHaveBeenCalledWith(false);
        expect(child.setWindowOpenHandler).toHaveBeenCalled();
        expect(child.handlers["will-navigate"]).toBeDefined();
        expect(child.session.on).not.toHaveBeenCalled();
    });
});

// Haven: matrix.to links a widget opens as a new window go to the main window instead of the browser.
describe("matrix.to links from widgets", () => {
    const LINK = "https://matrix.to/#/!room:example.org/$event?via=example.org";

    function openHandler(wc: MockWebContents): (details: { url: string; frameName: string }) => unknown {
        return wc.setWindowOpenHandler.mock.calls[0][0];
    }

    function makeMainWindow(): { webContents: { send: Mock }; [key: string]: Mock | { send: Mock } } {
        return {
            webContents: { send: vi.fn() },
            isDestroyed: vi.fn().mockReturnValue(false),
            isMinimized: vi.fn().mockReturnValue(true),
            restore: vi.fn(),
            show: vi.fn(),
            focus: vi.fn(),
        };
    }

    beforeEach(() => {
        vi.mocked(shell.openExternal).mockClear();
    });

    afterEach(() => {
        global.mainWindow = null;
    });

    it("sends the link to the main window and brings it forward", () => {
        const win = makeMainWindow();
        global.mainWindow = win as unknown as typeof global.mainWindow;
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);

        expect(openHandler(wc)({ url: LINK, frameName: "" })).toEqual({ action: "deny" });
        expect(win.webContents.send).toHaveBeenCalledWith("navigatePermalink", LINK);
        expect(win.restore).toHaveBeenCalled();
        expect(win.focus).toHaveBeenCalled();
        expect(shell.openExternal).not.toHaveBeenCalled();
    });

    it("also handles links from a pop-out window's widget", () => {
        const win = makeMainWindow();
        global.mainWindow = win as unknown as typeof global.mainWindow;
        const child = makeWebContents();
        registerWebContentsHandlers(child as unknown as WebContents, true);

        openHandler(child)({ url: "https://matrix.to/#/@alice:example.org", frameName: "" });
        expect(win.webContents.send).toHaveBeenCalledWith(
            "navigatePermalink",
            "https://matrix.to/#/@alice:example.org",
        );
    });

    it("still sends other matrix.to pages and links to the browser", () => {
        const win = makeMainWindow();
        global.mainWindow = win as unknown as typeof global.mainWindow;
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);

        openHandler(wc)({ url: "https://matrix.to/", frameName: "" });
        openHandler(wc)({ url: "https://matrix.to.example.org/#/!room:example.org", frameName: "" });
        expect(win.webContents.send).not.toHaveBeenCalled();
        expect(shell.openExternal).toHaveBeenCalledTimes(2);
    });

    it("falls back to the browser when there's no main window", () => {
        const wc = makeWebContents();
        registerWebContentsHandlers(wc as unknown as WebContents);

        openHandler(wc)({ url: LINK, frameName: "" });
        expect(shell.openExternal).toHaveBeenCalledTimes(1);
    });
});
