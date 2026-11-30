/*
 * Haven apps framework - a widget app's name.
 */

import { type WidgetAppEntry } from "./widgetApps";

/** The widget's name for the apps list: its own, else its title, else a generic one. */
export function widgetAppName(entry: WidgetAppEntry): string {
    const { name, data } = entry.content as { name?: unknown; data?: { title?: unknown } };
    if (typeof name === "string" && name.trim()) return name.trim();
    if (typeof data?.title === "string" && data.title.trim()) return data.title.trim();
    return "Widget";
}
