/*
Copyright 2024 New Vector Ltd.
Copyright 2021 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { createRef, type JSX, useEffect } from "react";
import { logger } from "matrix-js-sdk/src/logger";
import { type IContent } from "matrix-js-sdk/src/matrix";
import { type MediaEventContent } from "matrix-js-sdk/src/types";
import { AudioPlayerView, useCreateAutoDisposedViewModel } from "@element-hq/web-shared-components";

import { type Playback } from "../../../audio/Playback";
import InlineSpinner from "../elements/InlineSpinner";
import { _t } from "../../../languageHandler";
import { type IBodyProps } from "./IBodyProps";
import { PlaybackManager } from "../../../audio/PlaybackManager";
import RoomContext, { TimelineRenderingType } from "../../../contexts/RoomContext";
import MediaProcessingError from "./shared/MediaProcessingError";
import { AudioPlayerViewModel } from "../../../viewmodels/room/timeline/event-tile/body/AudioPlayerViewModel";
import { FileBodyFactory, renderMBody } from "./MBodyFactory";
import { presentableTextForFile } from "../../../utils/FileUtils";
import { MediaPipButtons, type PipHandoff } from "../elements/MediaPipButtons";
import { watchAutoPip } from "../../../utils/autoPip";
import { pipOriginOf } from "../../../stores/MediaPipStore";

interface IState {
    error?: boolean;
    playback?: Playback;
}

export default class MAudioBody extends React.PureComponent<IBodyProps, IState> {
    public static contextType = RoomContext;
    declare public context: React.ContextType<typeof RoomContext>;

    public state: IState = {};

    public async componentDidMount(): Promise<void> {
        let buffer: ArrayBuffer;
        try {
            try {
                const blob = await this.props.mediaEventHelper!.sourceBlob.value;
                buffer = await blob.arrayBuffer();
            } catch (e) {
                this.setState({ error: true });
                logger.warn("Unable to decrypt audio message", e);
                return; // stop processing the audio file
            }
        } catch (e) {
            this.setState({ error: true });
            logger.warn("Unable to decrypt/download audio message", e);
            return; // stop processing the audio file
        }

        // We should have a buffer to work with now: let's set it up

        // Note: we don't actually need a waveform to render an audio event, but voice messages do.
        const content = this.props.mxEvent.getContent<MediaEventContent & IContent>();
        const waveform = content?.["org.matrix.msc1767.audio"]?.waveform?.map((p: number) => p / 1024);

        // We should have a buffer to work with now: let's set it up
        const playback = PlaybackManager.instance.createPlaybackInstance(buffer, waveform);
        playback.clockInfo.populatePlaceholdersFrom(this.props.mxEvent);
        this.setState({ playback });

        this.onMount(playback);
        // Note: the components later on will handle preparing the Playback class for us
    }

    protected onMount(playback: Playback): void {}

    /**
     * Haven: hands the file over to picture-in-picture or a pop-out window, from where it was. It
     * plays on here until the new player can take over, so the sound doesn't break (see
     * PipPlayback.live), and stops then, even if this message has gone by then.
     */
    private getPipHandoff = async (): Promise<PipHandoff | null> => {
        const playback = this.state.playback;
        const helper = this.props.mediaEventHelper;
        if (!playback || !helper) return null;
        const time = playback.timeSeconds;
        // Set before waiting, so an unmount meanwhile leaves the playback to the handover.
        this.handingOver.add(playback);
        const stop = (): void => {
            if (!this.handingOver.delete(playback)) return;
            if (this.unmounted) playback.destroy();
            else if (playback.isPlaying) void playback.pause();
        };
        let blob: Blob;
        try {
            blob = await helper.sourceBlob.value;
        } catch (e) {
            stop();
            throw e;
        }
        const title = presentableTextForFile(
            this.props.mxEvent.getContent<MediaEventContent>(),
            undefined,
            false,
        ).trim();
        return {
            source: { kind: "audio", src: "", blob, title, origin: pipOriginOf(this.props.mxEvent) },
            playback: { time, live: { currentTime: () => playback.timeSeconds, stop } },
        };
    };

    /** Haven: playbacks still playing while picture-in-picture takes over from them. */
    private handingOver = new Set<Playback>();
    private unmounted = false;

    /** Haven: the player on screen, watched for the user scrolling it away (see watchAutoPip). */
    private playerRef = createRef<HTMLSpanElement>();
    private stopAutoPip?: () => void;

    public componentDidUpdate(): void {
        // Haven: once the player is on screen.
        if (this.stopAutoPip || !this.playerRef.current || this.props.inhibitInteraction) return;
        this.stopAutoPip = watchAutoPip(this.playerRef.current, {
            isPlaying: () => !!this.state.playback?.isPlaying,
            getHandoff: this.getPipHandoff,
        });
    }

    public componentWillUnmount(): void {
        // Haven: before the playback goes, so it can be handed over if it's still playing. One being
        // handed over plays on until the new player takes over, which destroys it then.
        this.unmounted = true;
        this.stopAutoPip?.();
        const playback = this.state.playback;
        if (playback && !this.handingOver.has(playback)) playback.destroy();
    }

    protected get showFileBody(): boolean {
        return (
            this.context.timelineRenderingType !== TimelineRenderingType.Room &&
            this.context.timelineRenderingType !== TimelineRenderingType.Pinned &&
            this.context.timelineRenderingType !== TimelineRenderingType.Search
        );
    }

    public render(): React.ReactNode {
        if (this.state.error) {
            return (
                <MediaProcessingError className="mx_MAudioBody">
                    {_t("timeline|m.audio|error_processing_audio")}
                </MediaProcessingError>
            );
        }

        if (this.props.forExport) {
            const content = this.props.mxEvent.getContent();
            // During export, the content url will point to the MSC, which will later point to a local url
            const contentUrl = content.file?.url || content.url;
            return (
                <span className="mx_MAudioBody">
                    <audio src={contentUrl} controls />
                </span>
            );
        }

        if (!this.state.playback) {
            return (
                <span className="mx_MAudioBody">
                    <InlineSpinner />
                </span>
            );
        }

        // At this point we should have a playable state
        return (
            <span className="mx_MAudioBody">
                {/* Haven: with Picture in picture and Pop out under it */}
                <span className="mx_MAudioBody_player" ref={this.playerRef}>
                    <AudioPlayer
                        playback={this.state.playback}
                        mediaName={presentableTextForFile(
                            this.props.mxEvent.getContent<MediaEventContent>(),
                            undefined,
                            false,
                        )}
                    />
                    {!this.props.inhibitInteraction && (
                        <span className="mx_MAudioBody_pipBar">
                            <MediaPipButtons variant="bar" getHandoff={this.getPipHandoff} />
                        </span>
                    )}
                </span>
                {this.showFileBody && renderMBody({ ...this.props, showFileInfo: false }, FileBodyFactory)}
            </span>
        );
    }
}

interface AudioPlayerProps {
    /**
     * The playback instance to control audio playback.
     */
    playback: Playback;
    /**
     * The name of the media being played
     */
    mediaName: string;
}

/**
 * AudioPlayer component that initializes the AudioPlayerViewModel and renders the AudioPlayerView.
 */
function AudioPlayer({ playback, mediaName }: AudioPlayerProps): JSX.Element {
    const vm = useCreateAutoDisposedViewModel(() => new AudioPlayerViewModel({ playback, mediaName }));
    useEffect(() => {
        vm.setProps({ playback, mediaName });
    }, [playback, mediaName, vm]);

    return <AudioPlayerView vm={vm} />;
}
