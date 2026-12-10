/*
 * Social Overlay - RepostOfRepostExample
 *
 * Shown under the "When reposting a repost, repost the original post instead" setting: what the
 * user's repost looks like in the feed when they repost Bob's repost of Alice's post, for the
 * option currently chosen. Static markup reusing the feed's own repost card classes, so it looks
 * like the real thing without needing real events.
 */

import React, { type JSX, useEffect, useState } from "react";

import BaseAvatar from "../../../../element-web/apps/web/src/components/views/avatars/BaseAvatar";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { OwnProfileStore } from "../../../../element-web/apps/web/src/stores/OwnProfileStore";
import { UPDATE_EVENT } from "../../../../element-web/apps/web/src/stores/AsyncStore";
import { MatrixClientPeg } from "../../../../element-web/apps/web/src/MatrixClientPeg";

const ALICE_POST = "Just finished my first marathon! 🏃‍♀️";

function HeaderLine({ name, kind }: { name: string; kind: "post" | "repost" }): JSX.Element {
    return (
        <div className="social_EventTile_replyTo">
            <span className="social_EventTile_replyToBtn social_RepostOfRepostExample_line">
                🔁{" "}
                <span>
                    reposted <strong>{name}</strong>'s {kind}
                </span>
            </span>
        </div>
    );
}

function CardHeader({ name }: { name: string }): JSX.Element {
    return (
        <div className="social_EventTile_repostCard_header">
            <BaseAvatar name={name} idName={`@${name.toLowerCase()}:example.org`} size="24px" />
            <span className="social_EventTile_repostCard_sender">{name}</span>
        </div>
    );
}

function AliceCard({ nested }: { nested?: boolean }): JSX.Element {
    return (
        <div className={`social_EventTile_repostCard${nested ? " social_EventTile_repostCard--nested" : ""}`}>
            <CardHeader name="Alice" />
            <div className="social_EventTile_repostCard_body">{ALICE_POST}</div>
        </div>
    );
}

/** The signed-in user's name and avatar, kept up to date. */
function useOwnProfile(): { userId: string; name: string; avatarUrl?: string } {
    const read = (): { userId: string; name: string; avatarUrl?: string } => {
        const userId = MatrixClientPeg.get()?.getUserId() ?? "";
        return {
            userId,
            name: OwnProfileStore.instance.displayName || userId,
            avatarUrl: OwnProfileStore.instance.getHttpAvatarUrl(48) ?? undefined,
        };
    };
    const [profile, setProfile] = useState(read);
    useEffect(() => {
        const update = (): void => setProfile(read());
        OwnProfileStore.instance.on(UPDATE_EVENT, update);
        return () => {
            OwnProfileStore.instance.off(UPDATE_EVENT, update);
        };
    }, []);
    return profile;
}

export function RepostOfRepostExample(): JSX.Element {
    const mode = useSettingValue("Social.repostOriginalOfRepost");
    const me = useOwnProfile();
    const original = mode !== "never";

    return (
        <div className="social_RepostOfRepostExample">
            <div className="social_RepostOfRepostExample_caption">
                Example: Bob reposted Alice's post, and you repost Bob's repost. Your repost looks like this (quoting it
                works the same way):
            </div>
            <div className="social_RepostOfRepostExample_post">
                <div className="social_EventTile_repostCard_header">
                    <BaseAvatar name={me.name} idName={me.userId} url={me.avatarUrl} size="24px" />
                    <span className="social_EventTile_repostCard_sender">{me.name}</span>
                </div>
                {original ? (
                    <>
                        <HeaderLine name="Alice" kind="post" />
                        <AliceCard />
                    </>
                ) : (
                    <>
                        <HeaderLine name="Bob" kind="repost" />
                        <div className="social_EventTile_repostCard">
                            <CardHeader name="Bob" />
                            <div className="social_EventTile_repostCard_nestedWrap">
                                <HeaderLine name="Alice" kind="post" />
                                <AliceCard nested />
                            </div>
                        </div>
                    </>
                )}
            </div>
            {mode === "verified" && (
                <div className="social_RepostOfRepostExample_caption">
                    If Bob's copy of Alice's post can't be checked, you repost Bob's repost instead. If it doesn't match
                    Alice's post, you're asked what to do.
                </div>
            )}
        </div>
    );
}
