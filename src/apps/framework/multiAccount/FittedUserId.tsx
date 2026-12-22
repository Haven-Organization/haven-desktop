/*
 * Haven apps framework - multiple accounts: a user ID shortened to the space it's in. The localpart
 * loses its middle first, then the server.
 */

import React, { type JSX, useLayoutEffect, useState } from "react";

import { middleEllipsis } from "./AccountsMenuItem";

const MIN_LOCALPART = 5;
const MIN_SERVER = 7;

/** The longest form of `userId` that `fits`, or the shortest there is. */
export function fitUserId(userId: string, fits: (text: string) => boolean): string {
    const colon = userId.indexOf(":");
    if (colon < 0 || fits(userId)) return userId;
    const localpart = userId.slice(1, colon);
    const server = userId.slice(colon + 1);
    let shortLocalpart = localpart;
    for (let max = localpart.length - 1; max >= MIN_LOCALPART; max--) {
        shortLocalpart = middleEllipsis(localpart, max);
        const text = `@${shortLocalpart}:${server}`;
        if (fits(text)) return text;
    }
    let shortServer = server;
    for (let max = server.length - 1; max >= MIN_SERVER; max--) {
        shortServer = middleEllipsis(server, max);
        const text = `@${shortLocalpart}:${shortServer}`;
        if (fits(text)) return text;
    }
    return `@${shortLocalpart}:${shortServer}`;
}

let canvas: HTMLCanvasElement | undefined;

/** Whether one line of `text` fits in `element`, in its font. True when that can't be measured. */
export function textFits(element: HTMLElement, text: string): boolean {
    const style = getComputedStyle(element);
    const width = element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
    canvas ??= document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context || width <= 0) return true;
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing || "0px";
    return context.measureText(text).width <= width;
}

/** `userId`, shortened for `before` + it + `after` to fit on one line of `element`, as that resizes. */
export function useFittedUserId(element: HTMLElement | null, userId: string, before = "", after = ""): string {
    const [short, setShort] = useState(userId);

    useLayoutEffect(() => {
        if (!element) return;
        const fit = (): void => setShort(fitUserId(userId, (text) => textFits(element, before + text + after)));
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(element);
        return () => observer.disconnect();
    }, [element, userId, before, after]);

    return short;
}

/** A line with `before` and the user ID, shortened to the line's width (in full on hover). */
export function FittedUserId({
    userId,
    before = "",
    className,
}: {
    userId: string;
    before?: string;
    className?: string;
}): JSX.Element {
    const [line, setLine] = useState<HTMLSpanElement | null>(null);
    const short = useFittedUserId(line, userId, before);

    return (
        <span ref={setLine} className={className} title={short === userId ? undefined : userId}>
            {before}
            {short}
        </span>
    );
}
