/*
 * Haven apps framework - multiple accounts: account shortcuts. An account given the shortcut "q"
 * (Manage Accounts, its "..." menu) sends a message typed as "/q Hello" as that account, whoever
 * sends in the room otherwise, and the composer's account button shows it while it's typed.
 *
 * A shortcut can't be the name of a slash command, or another account's shortcut. If a command
 * with its name is added later, the command wins.
 */

import { CommandMap } from "../../../../element-web/apps/web/src/slash-commands/SlashCommands";
import SettingsStore from "../../../../element-web/apps/web/src/settings/SettingsStore";
import type EditorModel from "../../../../element-web/apps/web/src/editor/model";
import { Type } from "../../../../element-web/apps/web/src/editor/parts";
import { MULTI_ACCOUNT_LAB, listAccounts, type StoredAccount } from "./accounts";

const SHORTCUT_PATTERN = /^[\p{L}\p{N}_.-]{1,32}$/u;

/** A shortcut as typed in its dialog, as stored: without its slash, in lower case. */
export function normalizeShortcut(text: string): string {
    return text.trim().replace(/^\/+/, "").toLowerCase();
}

/** Whether a slash command has this name. Every command counts, even those that are off here. */
export function isCommandName(name: string): boolean {
    return CommandMap.has(name.toLowerCase());
}

/** Why `shortcut` (normalized) can't be `userId`'s shortcut, or undefined if it can. */
export function shortcutProblem(shortcut: string, userId: string): string | undefined {
    if (!SHORTCUT_PATTERN.test(shortcut)) {
        return "Use up to 32 letters, numbers, dots, dashes or underscores, with no spaces.";
    }
    if (isCommandName(shortcut)) return `/${shortcut} is already a command.`;
    const other = listAccounts().find((a) => a.userId !== userId && a.shortcut === shortcut);
    if (other) return `/${shortcut} is already the shortcut for ${other.userId}.`;
    return undefined;
}

/** A message's shortcut, and the text to remove for it: "/q " in "/q Hello". */
export interface ShortcutMatch {
    account: StoredAccount;
    prefix: string;
}

/** The account shortcut a message starts with, if any. */
export function matchShortcut(text: string): ShortcutMatch | undefined {
    if (!SettingsStore.getValue(MULTI_ACCOUNT_LAB)) return undefined;
    const match = /^\/([^\s/]+)(?:\s+|$)/u.exec(text);
    if (!match) return undefined;
    const name = match[1].toLowerCase();
    if (isCommandName(name)) return undefined;
    const account = listAccounts().find((a) => a.shortcut === name);
    return account ? { account, prefix: match[0] } : undefined;
}

/** The account shortcut a composer's message starts with, if any. */
export function shortcutIn(model: EditorModel): ShortcutMatch | undefined {
    const first = model.parts[0];
    if (!first || (first.type !== Type.Plain && first.type !== Type.Command)) return undefined;
    // "/q" can be a command part of its own, with the rest of the line in the next part.
    return matchShortcut(first.text);
}

/** A copy of `model` without its shortcut, or the spaces after it. */
export function stripShortcut(model: EditorModel, match: ShortcutMatch): EditorModel {
    const stripped = model.clone();
    stripped.removeText({ index: 0, offset: 0 }, match.prefix.length);
    // When "/q" was a part of its own, the space after it starts the next one.
    while (stripped.parts[0]?.type === Type.Plain && /^\s/.test(stripped.parts[0].text)) {
        const spaces = /^\s+/.exec(stripped.parts[0].text)![0].length;
        stripped.removeText({ index: 0, offset: 0 }, spaces);
    }
    return stripped;
}
