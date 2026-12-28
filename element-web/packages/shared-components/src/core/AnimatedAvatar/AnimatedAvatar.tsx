/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

/*
 * Haven: animated avatars. An avatar is shown from a thumbnail, which the server makes still unless
 * asked for an animated one (`animated=true`, MSC2705). The "Autoplay user avatars" and "Autoplay
 * room avatars" settings ask for it; with one off, that kind of avatar animates while hovered. The
 * app pushes the settings in with setAvatarAutoplay; until it does (as in tests), avatars stay still
 * and animate on hover.
 */

import React, {
    type ComponentProps,
    type JSX,
    type MouseEvent,
    useCallback,
    useState,
    useSyncExternalStore,
} from "react";
import { Avatar } from "@vector-im/compound-web";

/** Which setting an avatar follows. */
export type AvatarKind = "user" | "room";

let autoplay: Readonly<Record<AvatarKind, boolean>> = { user: false, room: false };
const listeners = new Set<() => void>();

/** Sets whether each kind of avatar animates on its own. */
export function setAvatarAutoplay(value: Partial<Record<AvatarKind, boolean>>): void {
    autoplay = { ...autoplay, ...value };
    for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** A user ID's avatar is a user avatar; anything else (a room ID or alias) is a room's. */
export function avatarKindOf(id: string | undefined): AvatarKind {
    return id?.startsWith("@") ? "user" : "room";
}

/**
 * `src` asking the server for an animated thumbnail, or undefined when it isn't a thumbnail URL
 * (an original already plays as it is) or already says.
 */
export function animatedAvatarSrc(src: string | undefined): string | undefined {
    if (!src || !src.includes("/thumbnail/") || /[?&]animated=/.test(src)) return undefined;
    return `${src}${src.includes("?") ? "&" : "?"}animated=true`;
}

/** The URL to show for an avatar, and the hover handlers that animate it when it doesn't autoplay. */
export function useAnimatedAvatar(
    src: string | undefined,
    kind: AvatarKind,
): { src: string | undefined; onMouseEnter?: () => void; onMouseLeave?: () => void } {
    const plays = useSyncExternalStore(
        subscribe,
        () => autoplay[kind],
        () => autoplay[kind],
    );
    const [hovered, setHovered] = useState(false);
    const onMouseEnter = useCallback(() => setHovered(true), []);
    const onMouseLeave = useCallback(() => setHovered(false), []);
    const animated = animatedAvatarSrc(src);
    if (!animated) return { src };
    if (plays) return { src: animated };
    return { src: hovered ? animated : src, onMouseEnter, onMouseLeave };
}

export type AnimatedAvatarProps = ComponentProps<typeof Avatar> & {
    /** Which setting it follows; by default, from its `id`. */
    animationKind?: AvatarKind;
};

/** compound-web's Avatar, animated as the avatar settings say. */
export function AnimatedAvatar({
    animationKind,
    src,
    onMouseEnter,
    onMouseLeave,
    ...props
}: AnimatedAvatarProps): JSX.Element {
    const shown = useAnimatedAvatar(typeof src === "string" ? src : undefined, animationKind ?? avatarKindOf(props.id));
    return (
        <Avatar
            {...props}
            src={typeof src === "string" ? shown.src : src}
            onMouseEnter={(e: MouseEvent<HTMLButtonElement & HTMLSpanElement>) => {
                shown.onMouseEnter?.();
                onMouseEnter?.(e);
            }}
            onMouseLeave={(e: MouseEvent<HTMLButtonElement & HTMLSpanElement>) => {
                shown.onMouseLeave?.();
                onMouseLeave?.(e);
            }}
        />
    );
}
