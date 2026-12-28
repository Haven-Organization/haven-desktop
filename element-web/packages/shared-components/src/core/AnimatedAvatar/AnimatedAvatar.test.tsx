/*
 * Copyright 2026 Element Creations Ltd.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, fireEvent, render } from "@test-utils";

import { AnimatedAvatar, animatedAvatarSrc, avatarKindOf, setAvatarAutoplay } from "./AnimatedAvatar";

const THUMB = "https://hs.example/_matrix/media/v3/thumbnail/hs.example/abc?width=64&height=64&method=crop";
const ANIMATED = `${THUMB}&animated=true`;

describe("AnimatedAvatar", () => {
    afterEach(() => setAvatarAutoplay({ user: false, room: false }));

    const img = (container: HTMLElement): string | null | undefined =>
        container.querySelector("img")?.getAttribute("src");

    it("asks only a thumbnail for animation, once", () => {
        expect(animatedAvatarSrc(THUMB)).toBe(ANIMATED);
        expect(animatedAvatarSrc("https://hs.example/_matrix/media/v3/thumbnail/hs.example/abc")).toBe(
            "https://hs.example/_matrix/media/v3/thumbnail/hs.example/abc?animated=true",
        );
        expect(animatedAvatarSrc(ANIMATED)).toBeUndefined();
        expect(animatedAvatarSrc("https://hs.example/_matrix/media/v3/download/hs.example/abc")).toBeUndefined();
        expect(animatedAvatarSrc(undefined)).toBeUndefined();
    });

    it("tells user avatars from room avatars by their ID", () => {
        expect(avatarKindOf("@alice:example.org")).toBe("user");
        expect(avatarKindOf("!room:example.org")).toBe("room");
        expect(avatarKindOf("#alias:example.org")).toBe("room");
        expect(avatarKindOf(undefined)).toBe("room");
    });

    it("plays on its own when its kind autoplays", () => {
        setAvatarAutoplay({ user: true });
        const { container, rerender } = render(<AnimatedAvatar id="@alice:example.org" name="Alice" src={THUMB} />);
        expect(img(container)).toBe(ANIMATED);

        rerender(<AnimatedAvatar id="!room:example.org" name="Room" src={THUMB} />);
        expect(img(container)).toBe(THUMB);

        act(() => setAvatarAutoplay({ room: true }));
        expect(img(container)).toBe(ANIMATED);
    });

    it("otherwise plays while hovered", () => {
        const { container } = render(<AnimatedAvatar id="@alice:example.org" name="Alice" src={THUMB} />);
        const avatar = container.firstElementChild!;
        expect(img(container)).toBe(THUMB);
        fireEvent.mouseEnter(avatar);
        expect(img(container)).toBe(ANIMATED);
        fireEvent.mouseLeave(avatar);
        expect(img(container)).toBe(THUMB);
    });

    it("follows the kind it's given over its ID", () => {
        setAvatarAutoplay({ user: true });
        const { container } = render(
            <AnimatedAvatar id="!profile:example.org" name="Profile" src={THUMB} animationKind="user" />,
        );
        expect(img(container)).toBe(ANIMATED);
    });
});
