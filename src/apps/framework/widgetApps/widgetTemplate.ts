/*
 * Haven apps framework - the part of a widget's URL that's the same in every room.
 *
 * A widget's URL has placeholders for its room ("$matrix_room_id") and such, filled in when it's
 * loaded, so copies of a widget in many rooms differ only by the widget id some put in it. Element
 * replaces that one with its own anyway, so without it the URL says what widget it is.
 */

/** Widget types that only make sense in a room: the call they show is the room's. */
const ROOM_ONLY_TYPES = ["jitsi", "m.jitsi", "m.call", "io.element.call"];
const STICKER_PICKER_TYPES = ["m.stickerpicker"];

/** A widget's URL without its widget id. Kept as text, as parsing it would encode its placeholders. */
export function widgetTemplate(url: string): string {
    const hashAt = url.indexOf("#");
    const hash = hashAt >= 0 ? url.slice(hashAt) : "";
    const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
    const queryAt = base.indexOf("?");
    if (queryAt < 0) return url;
    const params = base
        .slice(queryAt + 1)
        .split("&")
        .filter((param) => param && param.split("=")[0] !== "widgetId");
    return base.slice(0, queryAt) + (params.length ? `?${params.join("&")}` : "") + hash;
}

/**
 * What a widget's URL says about which widget it is: the URL without the parameters Element fills
 * in when it's loaded ("$matrix_user_id" and such) or the widget id. Copies of one widget can ask
 * for different ones, as a room's copy may ask for the room and the host's bundled one not.
 */
export function widgetIdentity(url: string): string {
    const hashAt = url.indexOf("#");
    const hash = hashAt >= 0 ? url.slice(hashAt) : "";
    const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
    const queryAt = base.indexOf("?");
    if (queryAt < 0) return url;
    const params = base
        .slice(queryAt + 1)
        .split("&")
        .filter((param) => {
            const [name, value = ""] = param.split("=");
            return param && name !== "widgetId" && !value.includes("$");
        })
        .sort();
    return base.slice(0, queryAt) + (params.length ? `?${params.join("&")}` : "") + hash;
}

/** Whether the widget's URL says which room it's in. */
export function usesRoomId(content: Record<string, unknown>): boolean {
    return typeof content.url === "string" && content.url.includes("$matrix_room_id");
}

/** Whether a widget can't do without a room. */
export function needsRoom(content: Record<string, unknown>): boolean {
    return typeof content.type === "string" && ROOM_ONLY_TYPES.includes(content.type);
}

/** The type a widget runs as without a room: Element trusts some types of account widget with more. */
export function typeWithoutRoom(type: unknown): string {
    return typeof type === "string" && !STICKER_PICKER_TYPES.includes(type) ? type : "m.custom";
}

/** The site a widget is loaded from. */
export function originOf(url: unknown): string | null {
    if (typeof url !== "string") return null;
    try {
        return new URL(url).origin;
    } catch {
        return null;
    }
}
