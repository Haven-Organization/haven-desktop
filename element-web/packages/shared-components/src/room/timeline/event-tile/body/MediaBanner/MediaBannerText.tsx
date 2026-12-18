/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React, { type JSX } from "react";

import styles from "./MediaBannerText.module.css";

/**
 * Splits a media banner label such as "clip_from_the_game...mp4 (3.1 MB)" into the part of the
 * name that may be cut short and the end that must stay readable: the extension and the size.
 */
export function splitBannerLabel(label: string): { head: string; tail: string; shortened: boolean } {
    let rest = label;
    const size = /\s\([^()]*\)$/.exec(rest)?.[0] ?? "";
    // Without a size there's nothing that must stay readable, so the label is cut short as one piece.
    if (!size) return { head: label, tail: "", shortened: false };
    rest = rest.slice(0, rest.length - size.length);
    const ext = /(?:\.\.\.|\.)[^.\s/]{1,8}$/.exec(rest)?.[0] ?? "";
    // A label that's only an extension and size has no name to cut.
    if (rest.length === ext.length) return { head: label, tail: "", shortened: false };
    return { head: rest.slice(0, rest.length - ext.length), tail: ext + size, shortened: ext.startsWith("...") };
}

/**
 * Haven: the text of the file name banner over hovered media. When it doesn't fit, the start of
 * the name gives way first, so the extension and file size always show.
 */
export function MediaBannerText({ label }: Readonly<{ label: string }>): JSX.Element {
    const { head, tail, shortened } = splitBannerLabel(label);
    if (!tail) return <span className={styles.head}>{label}</span>;
    return (
        <>
            {/* An already shortened name ends in "...", so it's clipped rather than given a second ellipsis. */}
            <span className={shortened ? styles.headClipped : styles.head}>{head}</span>
            <span className={styles.tail}>{tail}</span>
        </>
    );
}
