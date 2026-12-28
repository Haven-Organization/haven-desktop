/*
 * Social Overlay - postAuthorName
 *
 * The name a post's author is shown under outside its own card (the reply dialog's title, the
 * preview of the post being replied to or quoted), with their MSC4589 formatted name when there's
 * one of that name and the formatted names setting is on. As the post's card names them: the post's
 * MSC4144 per-message profile name when it has one, otherwise the sender's room name.
 */

import { type MatrixEvent } from "matrix-js-sdk/src/matrix";

import { getPerMessageProfile } from "../../../../element-web/apps/web/src/utils/PerMessageProfile";
import {
    getFormattedDisplayNameHtml,
    getMemberFormattedDisplayNameHtml,
} from "../../framework/formattedDisplayName/formattedDisplayName";

export interface PostAuthorName {
    name: string;
    /** Safe HTML for the formatted name, when there is one to show in place of `name`. */
    html?: string;
}

export function postAuthorName(event: MatrixEvent): PostAuthorName {
    const profile = getPerMessageProfile(event);
    if (profile?.displayname) {
        return {
            name: profile.displayname,
            html: getFormattedDisplayNameHtml(profile as unknown as Record<string, unknown>, profile.displayname),
        };
    }
    const member = event.sender;
    const name = member?.name || event.getSender() || "";
    // Not for a name js-sdk disambiguated ("Name (@user:server)"): that would drop the user ID.
    const html =
        member && member.name === member.rawDisplayName ? getMemberFormattedDisplayNameHtml(member) : undefined;
    return { name, html };
}
