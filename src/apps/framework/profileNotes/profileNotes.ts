/*
 * Haven apps framework - MSC4441 profile notes: the user's own private note on another user, kept
 * in their account data with everything else MSC4441 calls profile annotations.
 * https://github.com/matrix-org/matrix-spec-proposals/pull/4441
 */

import { type MatrixClient } from "matrix-js-sdk/src/matrix";

import { changeAccountData, readAccountData } from "../accountData";

/** The account data type until MSC4441 is accepted. */
export const PROFILE_ANNOTATIONS_TYPE = "dev.zirco.msc4441.profile_annotations";
/** The type MSC4441 will have once it's accepted, read when the unstable one isn't there. */
export const STABLE_PROFILE_ANNOTATIONS_TYPE = "m.profile_annotations";
export const PROFILE_ANNOTATIONS_TYPES = [PROFILE_ANNOTATIONS_TYPE, STABLE_PROFILE_ANNOTATIONS_TYPE] as const;

/** The note's key in a user's annotations: an MSC1767 text block. */
const TEXT = "m.text";

type Annotations = Record<string, unknown>;

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The text of an HTML body, with its line breaks kept. */
function htmlToText(html: string): string {
    const doc = new DOMParser().parseFromString(html.replace(/<br\s*\/?>/gi, "\n"), "text/html");
    return doc.body.textContent ?? "";
}

/** The plain text of an MSC1767 text block, from its plain representation if it has one. */
export function textOf(block: unknown): string | undefined {
    if (!Array.isArray(block)) return undefined;
    const reps = block.filter(
        (rep): rep is { body: string; mimetype?: unknown } => isObject(rep) && typeof rep.body === "string",
    );
    const plain = reps.find((rep) => rep.mimetype === undefined || rep.mimetype === "text/plain");
    if (plain) return plain.body;
    const html = reps.find((rep) => rep.mimetype === "text/html");
    return html ? htmlToText(html.body) : undefined;
}

/** All of the user's profile annotations, by user ID. */
function readAnnotations(client: MatrixClient): Annotations | undefined {
    return (
        readAccountData(client, PROFILE_ANNOTATIONS_TYPE) ?? readAccountData(client, STABLE_PROFILE_ANNOTATIONS_TYPE)
    );
}

/** The user's note on `userId`, or undefined if they haven't written one. */
export function getProfileNote(client: MatrixClient, userId: string): string | undefined {
    const annotations = readAnnotations(client)?.[userId];
    if (!isObject(annotations)) return undefined;
    const text = textOf(annotations[TEXT]);
    return text?.trim() ? text : undefined;
}

/**
 * Saves the user's note on `userId`, or removes it when `note` is blank. Every other annotation,
 * on that user or anyone else, is kept as it was, as MSC4441 asks of fields a client doesn't know.
 */
export function setProfileNote(client: MatrixClient, userId: string, note: string): Promise<void> {
    const text = note.trim() ? note.replace(/\s+$/, "") : "";
    return changeAccountData(client, PROFILE_ANNOTATIONS_TYPE, (current) => {
        // Notes written before only under the stable type move over with this change.
        const all: Annotations = { ...(current ?? readAccountData(client, STABLE_PROFILE_ANNOTATIONS_TYPE)) };
        const existing = all[userId];
        const annotations: Annotations = isObject(existing) ? { ...existing } : {};
        if (text) {
            annotations[TEXT] = [{ body: text }];
        } else {
            delete annotations[TEXT];
        }
        if (Object.keys(annotations).length) {
            all[userId] = annotations;
        } else {
            delete all[userId];
        }
        return all;
    });
}
