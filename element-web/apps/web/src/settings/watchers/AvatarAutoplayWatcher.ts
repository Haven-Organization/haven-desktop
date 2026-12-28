/*
Copyright 2026 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { setAvatarAutoplay } from "@element-hq/web-shared-components";

import SettingsStore from "../SettingsStore";
import type IWatcher from "./Watcher";

/**
 * Haven: pushes "Autoplay user avatars" and "Autoplay room avatars" out to shared-components'
 * AnimatedAvatar, which every avatar renders through (BaseAvatar here, and the shared views), so
 * none of them has to watch the settings itself.
 */
export class AvatarAutoplayWatcher implements IWatcher {
    private watcherRefs: string[] = [];

    public start(): void {
        this.update();
        this.watcherRefs = [
            SettingsStore.watchSetting("Haven.autoplayUserAvatars", null, this.update),
            SettingsStore.watchSetting("Haven.autoplayRoomAvatars", null, this.update),
        ];
    }

    public stop(): void {
        for (const ref of this.watcherRefs) SettingsStore.unwatchSetting(ref);
        this.watcherRefs = [];
    }

    private update = (): void => {
        setAvatarAutoplay({
            user: SettingsStore.getValue("Haven.autoplayUserAvatars"),
            room: SettingsStore.getValue("Haven.autoplayRoomAvatars"),
        });
    };
}
