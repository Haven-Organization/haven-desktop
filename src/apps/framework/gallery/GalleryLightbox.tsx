/*
 * Copyright (C) 2026 Haven contributors
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type ComponentProps, type JSX, useEffect } from "react";
import { useCreateAutoDisposedViewModel, useViewModel } from "@element-hq/web-shared-components";

import Modal from "../../../../element-web/apps/web/src/Modal";
import ImageView from "../../../../element-web/apps/web/src/components/views/elements/ImageView";
import { isGifVideoEvent } from "../../../../element-web/apps/web/src/utils/media/gifVideos";
import { type RoomPermalinkCreator } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import { type GalleryItem } from "./galleryContent";
import { GalleryNavigationViewModel } from "./GalleryNavigationViewModel";

interface Props {
    items: GalleryItem[];
    initialIndex: number;
    permalinkCreator?: RoomPermalinkCreator;
    thumbnailInfo?: ComponentProps<typeof ImageView>["thumbnailInfo"];
    onFinished(): void;
}

/** The image viewer, with buttons (and the arrow keys) to go through a gallery's pictures and videos. */
export function GalleryLightbox({
    items,
    initialIndex,
    permalinkCreator,
    thumbnailInfo,
    onFinished,
}: Props): JSX.Element {
    const vm = useCreateAutoDisposedViewModel(() => new GalleryNavigationViewModel({ items, initialIndex }));
    const { item, src, name } = useViewModel(vm);
    useEffect(() => vm.start(), [vm]);

    return (
        <ImageView
            src={src}
            name={name}
            mxEvent={item.event}
            permalinkCreator={permalinkCreator}
            thumbnailInfo={thumbnailInfo}
            onFinished={onFinished}
            navigation={vm}
            videoControls={!isGifVideoEvent(item.event)}
        />
    );
}

export function openGalleryLightbox(
    items: GalleryItem[],
    initialIndex: number,
    tile: Element,
    permalinkCreator?: RoomPermalinkCreator,
): void {
    const { width, height, left, top } = tile.getBoundingClientRect();
    Modal.createDialog(
        GalleryLightbox,
        {
            items,
            initialIndex,
            permalinkCreator,
            thumbnailInfo: { width, height, positionX: left, positionY: top },
        },
        "mx_Dialog_lightbox",
        undefined,
        true,
    );
}
