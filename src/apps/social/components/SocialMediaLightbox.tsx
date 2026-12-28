/*
 * Social Overlay - SocialMediaLightbox
 *
 * A picture or video from a profile or group's Media tab (SocialRoomView), in the stock image
 * viewer with the post it's from, and that post's thread, down the right side. Going to the
 * previous or next one brings its post along. Opening a person or another room from the thread
 * closes the viewer first, as does "Go to post", which opens the picture's post on the page.
 */

import React, { type JSX, useEffect, useState } from "react";
import { type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk/src/matrix";
import { useCreateAutoDisposedViewModel, useViewModel } from "@element-hq/web-shared-components";
import { Button } from "@vector-im/compound-web";

import Modal from "../../../../element-web/apps/web/src/Modal";
import ImageView from "../../../../element-web/apps/web/src/components/views/elements/ImageView";
import MatrixClientContext from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { isGifVideoEvent } from "../../../../element-web/apps/web/src/utils/media/gifVideos";
import { type GalleryItem } from "../../framework/gallery/galleryContent";
import { GalleryNavigationViewModel } from "../../framework/gallery/GalleryNavigationViewModel";
import { SocialPostView } from "../views/SocialPostView";

interface Handlers {
    pillsGeneration?: number;
    onViewUser?: (userId: string) => void;
    onOpenUserPanel?: (userId: string, room: Room) => void;
    onNavigateToProfile?: () => void;
    onRoomClick?: (roomId: string) => void;
    /** Opens the post on the page, in place of the viewer. */
    onOpenPost?: (event: MatrixEvent, room: Room) => void;
}

interface Props extends Handlers {
    client: MatrixClient;
    room: Room;
    items: GalleryItem[];
    initialIndex: number;
    thumbnailInfo?: { positionX: number; positionY: number; width: number; height: number };
    onFinished(): void;
}

/** The post a picture or video is from: the room's own copy, as a gallery's file is a stand-in. */
function postOf(room: Room, item: GalleryItem): MatrixEvent {
    return room.findEventById(item.event.getId()!) ?? item.event;
}

export function SocialMediaLightbox({
    client,
    room,
    items,
    initialIndex,
    thumbnailInfo,
    onFinished,
    pillsGeneration,
    onViewUser,
    onOpenUserPanel,
    onNavigateToProfile,
    onRoomClick,
    onOpenPost,
}: Props): JSX.Element {
    const vm = useCreateAutoDisposedViewModel(() => new GalleryNavigationViewModel({ items, initialIndex }));
    const { item, src, name } = useViewModel(vm);
    useEffect(() => vm.start(), [vm]);

    // The thread shows the picture's post, or whichever post in it was clicked since.
    const [focused, setFocused] = useState<{ event: MatrixEvent; room: Room } | null>(null);
    useEffect(() => setFocused(null), [item]);
    const shown = focused ?? { event: postOf(room, item), room };

    // Anything that leaves the thread closes the viewer first.
    const closing =
        <A extends unknown[]>(fn?: (...args: A) => void) =>
        (...args: A): void => {
            onFinished();
            fn?.(...args);
        };

    const thread = (
        <MatrixClientContext.Provider value={client}>
            <SocialPostView
                key={shown.event.getId()}
                event={shown.event}
                room={shown.room}
                onBack={onFinished}
                onFocusEvent={(event) => setFocused({ event, room: shown.room })}
                onNavigateToThread={(event, eventRoom) => setFocused({ event, room: eventRoom })}
                pillsGeneration={pillsGeneration}
                onViewUser={closing(onViewUser)}
                onOpenUserPanel={closing(onOpenUserPanel)}
                onNavigateToProfile={onNavigateToProfile && closing(onNavigateToProfile)}
                onRoomClick={closing(onRoomClick)}
            />
        </MatrixClientContext.Provider>
    );

    return (
        <ImageView
            src={src}
            name={name}
            mxEvent={item.event}
            thumbnailInfo={thumbnailInfo}
            onFinished={onFinished}
            navigation={vm}
            videoControls={!isGifVideoEvent(item.event)}
            sidePanel={<div className="social_Content social_MediaLightbox_thread">{thread}</div>}
            mainFooter={
                onOpenPost && (
                    <Button kind="primary" size="md" onClick={() => closing(onOpenPost)(postOf(room, item), room)}>
                        Go to post
                    </Button>
                )
            }
        />
    );
}

/** Opens the picture or video at `index`, zooming out of its tile. */
export function openSocialMediaLightbox(
    props: Omit<Props, "onFinished" | "thumbnailInfo" | "initialIndex">,
    index: number,
    tile: Element,
): void {
    const { width, height, left, top } = tile.getBoundingClientRect();
    Modal.createDialog(
        SocialMediaLightbox,
        { ...props, initialIndex: index, thumbnailInfo: { width, height, positionX: left, positionY: top } },
        "mx_Dialog_lightbox",
        undefined,
        true,
    );
}
