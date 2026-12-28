/*
 * Social Overlay - ClickableBanner
 *
 * A room or user banner in the right panel that opens full size in the stock image viewer when
 * clicked, the same way the avatar under it does.
 */

import React, { type JSX, type KeyboardEvent } from "react";

import Modal from "../../../../element-web/apps/web/src/Modal";
import ImageView from "../../../../element-web/apps/web/src/components/views/elements/ImageView";

interface Props {
    /** Full-size http(s) URL of the banner image. */
    src: string;
    className: string;
    /** Room or user name, shown in the lightbox header. */
    name?: string;
}

/**
 * Stays a bare <img> so sibling selectors like `.banner + .avatar` keep matching.
 */
export function ClickableBanner({ src, className, name }: Props): JSX.Element {
    const open = (): void => {
        Modal.createDialog(ImageView, { src, name }, "mx_Dialog_lightbox", undefined, true);
    };
    const onKeyDown = (ev: KeyboardEvent<HTMLImageElement>): void => {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        open();
    };

    return (
        <img
            src={src}
            className={`${className} social_ClickableBanner`}
            alt="View banner"
            role="button"
            tabIndex={0}
            onClick={open}
            onKeyDown={onKeyDown}
        />
    );
}
