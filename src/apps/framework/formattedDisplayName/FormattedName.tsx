/*
 * Haven - a name, formatted when there's HTML for it (see formattedDisplayName.ts, which makes it safe).
 */

import React, { type JSX } from "react";

import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { FORMATTED_NAMES_SETTING, renderFormattedDisplayName } from "./formattedDisplayName";

interface Props {
    name: string;
    html: string | undefined;
    as?: "span" | "h2";
    className?: string;
}

export function FormattedName({ name, html, as: Tag = "span", className }: Props): JSX.Element {
    if (!html) return <Tag className={className}>{name}</Tag>;
    return <Tag className={className} aria-label={name} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * The formatted name in a user's global profile, as safe HTML, where they're shown as themselves and
 * not as a member of a room. Only when it's of the name they're shown under, and the setting is on.
 */
export function useProfileFormattedNameHtml(
    profile: { formattedDisplayName?: unknown } | null | undefined,
    shownName: string | undefined,
): string | undefined {
    const enabled = useSettingValue(FORMATTED_NAMES_SETTING);
    return enabled ? renderFormattedDisplayName(profile?.formattedDisplayName, shownName) : undefined;
}
