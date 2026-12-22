/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { MsgType } from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";
import {
    BaseViewModel,
    type LightboxNavigationViewActions,
    type LightboxNavigationViewSnapshot,
} from "@element-hq/web-shared-components";

import { _t } from "../../../../element-web/apps/web/src/languageHandler";
import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { isMimeTypeAllowed } from "../../../../element-web/apps/web/src/utils/blobs";
import { MediaEventHelper } from "../../../../element-web/apps/web/src/utils/MediaEventHelper";
import { type GalleryItem } from "./galleryContent";

interface Props {
    items: GalleryItem[];
    initialIndex: number;
}

interface Snapshot extends LightboxNavigationViewSnapshot {
    item: GalleryItem;
    /** The file's URL, empty until the first one is ready, or null if it couldn't be loaded. */
    src: string | null;
    name: string;
}

/** The URL to show a picture or video from. The helper has to be kept for as long as it's shown. */
async function resolveSrc(helper: MediaEventHelper, item: GalleryItem): Promise<string | null> {
    const content = item.event.getContent();
    // An encrypted image of a type that's not safe to show is only ever shown as its thumbnail.
    const thumbnailOnly =
        content.msgtype !== MsgType.Video && !!content.file && !isMimeTypeAllowed(content.info?.mimetype ?? "");
    try {
        return thumbnailOnly ? await helper.thumbnailUrl.value : await helper.sourceUrl.value;
    } catch (e) {
        logger.error("Failed to load a gallery's file", e);
        return null;
    }
}

/** Previous and next in the image viewer, for the files of one gallery. */
export class GalleryNavigationViewModel
    extends BaseViewModel<Snapshot, Props>
    implements LightboxNavigationViewActions
{
    private index: number;
    private helper: MediaEventHelper | null = null;

    public constructor(props: Props) {
        super(props, {
            ...GalleryNavigationViewModel.at(props.items, props.initialIndex),
            // An encrypted file has no address it can be shown from until it's been decrypted.
            src: GalleryNavigationViewModel.addressOf(props.items[props.initialIndex]) ?? "",
            isNavigating: false,
        });
        this.index = props.initialIndex;
        this.disposables.track(() => {
            this.helper?.destroy();
            this.helper = null;
        });
    }

    private static addressOf(item: GalleryItem): string | null {
        const { file, url } = item.event.getContent();
        return file ? null : mediaFromMxc(url).srcHttp;
    }

    private static at(items: GalleryItem[], index: number): Omit<Snapshot, "src" | "isNavigating"> {
        const item = items[index];
        const { filename, body } = item.event.getContent();
        return {
            item,
            name: filename || body || _t("common|attachment"),
            canGoToPrevious: index > 0,
            canGoToNext: index < items.length - 1,
        };
    }

    /** Load the file it opened on. Call once it's shown. */
    public start(): void {
        // In development, React can call this on a view model it has already disposed
        if (!this.isDisposed) void this.show(this.index);
    }

    public goToPrevious = (): void => this.step(-1);
    public goToNext = (): void => this.step(1);

    private step(by: number): void {
        const index = this.index + by;
        if (this.snapshot.current.isNavigating || !this.props.items[index]) return;
        void this.show(index);
    }

    private async show(index: number): Promise<void> {
        const item = this.props.items[index];
        const helper = new MediaEventHelper(item.event);
        // The one shown stays until the next is ready: an encrypted file has to be fetched first.
        this.snapshot.merge({ isNavigating: true });
        const src = await resolveSrc(helper, item);
        if (this.isDisposed) {
            helper.destroy();
            return;
        }
        const previous = this.helper;
        this.helper = helper;
        this.index = index;
        this.snapshot.merge({
            ...GalleryNavigationViewModel.at(this.props.items, index),
            src,
            isNavigating: false,
        });
        previous?.destroy();
    }
}
