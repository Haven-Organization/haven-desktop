/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { MatrixEvent } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { getGalleryItems } from "./galleryContent";
import { GalleryNavigationViewModel } from "./GalleryNavigationViewModel";

function makeVm(initialIndex: number): GalleryNavigationViewModel {
    const client = stubClient();
    vi.mocked(client.mxcUrlToHttp).mockImplementation((mxc) => `https://hs/${mxc.slice(6)}`);
    const itemtypes = ["a", "b", "c"].map((id) => ({
        itemtype: id === "b" ? "m.video" : "m.image",
        body: id,
        url: `mxc://x/${id}`,
    }));
    const event = new MatrixEvent({
        type: "m.room.message",
        event_id: "$g",
        room_id: "!r",
        content: { msgtype: "m.gallery", body: "", itemtypes },
    });
    return new GalleryNavigationViewModel({ items: getGalleryItems(event), initialIndex });
}

describe("GalleryNavigationViewModel", () => {
    let vm: GalleryNavigationViewModel;
    afterEach(() => vm.dispose());

    it("goes through the files and stops at the ends", async () => {
        vm = makeVm(1);
        vm.start();
        await vi.waitFor(() => expect(vm.getSnapshot().isNavigating).toBe(false));
        expect(vm.getSnapshot()).toMatchObject({ name: "b", src: "https://hs/x/b", canGoToNext: true });

        vm.goToNext();
        await vi.waitFor(() => expect(vm.getSnapshot().name).toBe("c"));
        expect(vm.getSnapshot()).toMatchObject({ src: "https://hs/x/c", canGoToNext: false, canGoToPrevious: true });
        vm.goToNext();
        expect(vm.getSnapshot()).toMatchObject({ name: "c", isNavigating: false });

        vm.goToPrevious();
        await vi.waitFor(() => expect(vm.getSnapshot().name).toBe("b"));
        vm.goToPrevious();
        await vi.waitFor(() => expect(vm.getSnapshot().name).toBe("a"));
        expect(vm.getSnapshot().canGoToPrevious).toBe(false);
    });
});
