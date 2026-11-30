/*
 * Haven apps framework - right-click menu for the Apps button (see AppsButton).
 */

import React, { type JSX } from "react";
import { SettingsIcon } from "@vector-im/compound-design-tokens/assets/web/icons";

import { type IProps as IContextMenuProps } from "../../../../element-web/apps/web/src/components/structures/ContextMenu";
import IconizedContextMenu, {
    IconizedContextMenuOption,
    IconizedContextMenuOptionList,
} from "../../../../element-web/apps/web/src/components/views/context_menus/IconizedContextMenu";
import { UserTab } from "../../../../element-web/apps/web/src/components/views/dialogs/UserTab";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { type OpenToTabPayload } from "../../../../element-web/apps/web/src/dispatcher/payloads/OpenToTabPayload";

export function AppsButtonContextMenu({ onFinished, ...props }: IContextMenuProps): JSX.Element {
    return (
        <IconizedContextMenu {...props} onFinished={onFinished} className="haven_AppContextMenu" compact>
            <IconizedContextMenuOptionList first>
                <IconizedContextMenuOption
                    icon={<SettingsIcon />}
                    label="App Settings"
                    onClick={() => {
                        onFinished();
                        defaultDispatcher.dispatch<OpenToTabPayload>({
                            action: Action.ViewUserSettings,
                            initialTabId: UserTab.Apps,
                        });
                    }}
                />
            </IconizedContextMenuOptionList>
        </IconizedContextMenu>
    );
}
