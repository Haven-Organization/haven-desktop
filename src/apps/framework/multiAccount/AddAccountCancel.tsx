/*
 * Haven apps framework - multiple accounts: on the sign-in screen while adding an account, a way
 * back to the account the user was signed in to.
 */

import React, { type JSX } from "react";
import { logger } from "matrix-js-sdk/src/logger";

import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { addingAccountFrom, cancelAddAccount } from "./accounts";
import { shortUserId } from "./AccountsMenuItem";

export function AddAccountCancel(): JSX.Element | null {
    const from = addingAccountFrom();
    if (!from) return null;
    return (
        <div className="haven_AddAccountCancel">
            <div>Adding an account.</div>
            {/* On a line of its own, kept whole (a very long user ID is shortened, in full on hover). */}
            <AccessibleButton
                kind="link_inline"
                className="haven_AddAccountCancel_link"
                title={shortUserId(from) === from ? undefined : from}
                onClick={() =>
                    void cancelAddAccount().catch((e) => logger.error("Couldn't cancel adding an account", e))
                }
            >
                Cancel and go back to {shortUserId(from)}
            </AccessibleButton>
        </div>
    );
}
