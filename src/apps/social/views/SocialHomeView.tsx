/*
 * Social Overlay — SocialHomeView
 *
 * Top-level social experience. Replaces both the room list and the room view
 * when the Social Feed button is active in the spaces panel.
 *
 * Layout: left nav sidebar (Feed / Groups / Profile) + main content area.
 * Navigating to a specific group or profile room shows SocialRoomView inline.
 */

import React, {
    type JSX,
    useCallback,
    useContext,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
} from "react";
import {
    type MatrixEvent,
    type Room,
    type MatrixClient,
    KnownMembership,
    M_POLL_START,
    RelationType,
    EventType,
} from "matrix-js-sdk/src/matrix";
import { type ICompletion } from "../../../../element-web/apps/web/src/autocomplete/Autocompleter";
import {
    PublicIcon,
    GroupIcon,
    SearchIcon,
    UserProfileSolidIcon,
    FilterIcon,
    ArrowLeftIcon,
    ComposeIcon,
    PopOutIcon,
} from "@vector-im/compound-design-tokens/assets/web/icons";
import { Tooltip } from "@vector-im/compound-web";
import { Resizable } from "re-resizable";
import { Virtuoso, type VirtuosoHandle, type StateSnapshot } from "react-virtuoso";
import { useSetUserMenuPortalTarget } from "../../framework/UserMenuPortalContext";

import { useMatrixClientContext } from "../../../../element-web/apps/web/src/contexts/MatrixClientContext";
import { SDKContext } from "../../../../element-web/apps/web/src/contexts/SDKContext";
import { GroupTile } from "../components/GroupTile";
import { SocialSearchPane } from "./SocialSearchPane";
import Spinner from "../../../../element-web/apps/web/src/components/views/elements/Spinner";
import RightPanel from "../../../../element-web/apps/web/src/components/structures/RightPanel";
import NotificationPanel from "../../../../element-web/apps/web/src/components/structures/NotificationPanel";
import MainSplit from "../../../../element-web/apps/web/src/components/structures/MainSplit";
import Modal from "../../../../element-web/apps/web/src/Modal";
import AccessibleButton from "../../../../element-web/apps/web/src/components/views/elements/AccessibleButton";
import { AppPopoutContext } from "../../framework/appPopout/AppPopoutContext";
import { AppPopoutStore } from "../../framework/appPopout/AppPopoutStore";
import { popOutApp } from "../../framework/appPopout/popOutApp";
import { socialApp } from "../app";
import { RightPanelPhases } from "../../../../element-web/apps/web/src/stores/right-panel/RightPanelStorePhases";
import defaultDispatcher from "../../../../element-web/apps/web/src/dispatcher/dispatcher";
import { Action } from "../../../../element-web/apps/web/src/dispatcher/actions";
import { stampSocialOrigin } from "../utils/socialHistoryOrigin";
import { replyCountFor, gatherRoomEvents, buildDirectReplyCounts } from "../utils/thread-relations";
import { consumePendingFeedThread } from "../utils/pendingFeedThread";
import { useDispatcher } from "../../../../element-web/apps/web/src/hooks/useDispatcher";
import { useSettingValue } from "../../../../element-web/apps/web/src/hooks/useSettings";
import { UPDATE_EVENT } from "../../../../element-web/apps/web/src/stores/AsyncStore";
import { OwnProfileStore } from "../../../../element-web/apps/web/src/stores/OwnProfileStore";
import { mediaFromMxc } from "../../../../element-web/apps/web/src/customisations/Media";
import { BackdropPanel } from "../../../../element-web/apps/web/src/components/views/rooms/BackdropPanel";
import { getMyReactions } from "../../../../element-web/apps/web/src/components/views/rooms/EventTile/ReactionsRowAdapter";
import { RoomPermalinkCreator } from "../../../../element-web/apps/web/src/utils/permalinks/Permalinks";
import { NotificationsButton } from "../components/NotificationsButton";
import { PostComposerButtons } from "../components/PostComposerButtons";
import { AttachmentShelf } from "../components/AttachmentShelf";
import { usePendingAttachment } from "../utils/postAttachment";
import { handleComposerPaste } from "../utils/pasteFile";
import { RoomPickerButton } from "../components/RoomPickerButton";
import { SocialEventTile, resolveAndOpenPost, showPrivateProfileModal } from "../components/SocialEventTile";
import { SocialScrollToTopButton } from "../components/SocialScrollToTopButton";
import { SlashCommandAutocomplete, type SlashCommandAutocompleteHandle } from "../components/SlashCommandAutocomplete";
import { ComposerAutocomplete, type ComposerAutocompleteHandle } from "../components/ComposerAutocomplete";
import { EmojiRenderingTextarea } from "../components/EmojiRenderingTextarea";
import { FeedFilterDialog } from "../components/FeedFilterDialog";
import { useWindowFileDrop } from "../utils/useWindowFileDrop";
import { SocialPostView } from "./SocialPostView";
import { PostDialog } from "../components/PostDialog";
import { consumePendingViewUserId, peekPendingViewUserId } from "../utils/pendingViewUser";
import { consumePendingViewPost, peekPendingViewPost } from "../utils/pendingViewPost";
import { clearPendingFocusEvent, setPendingFocusEvent } from "../utils/pendingFocusEvent";
import { peekPendingSocialSection, clearPendingSocialSection } from "../utils/pendingSocialSection";
import { saveLastSocialViewState, peekLastSocialViewState } from "../utils/lastSocialViewState";
import { type FirstItemIndexState, nextFirstItemIndex } from "../utils/feedFirstItemIndex";
import { adjustFeedSnapshot, type SavedFeedScroll } from "../utils/feedScrollSnapshot";
import { FEED_COMPOSER_DRAFT_KEY, useComposerDraft } from "../utils/composerDrafts";
import { writeSocialScreen } from "../utils/socialScreen";
import { clearPendingSocialScreen } from "../utils/pendingSocialScreen";
import { consumePendingPostModal } from "../utils/pendingPostModal";
import {
    isGroupRoom,
    isProfileRoom,
    getProfileOwnerUserId,
    isSocialPostEventType,
    isMarkedProfileRoomOf,
    MSC4501_PROFILE_USER_ID_KEY,
} from "../utils/room-classifier";
import { isSocialChatMessage } from "../utils/socialChat";
import {
    type SocialFeedFilter,
    loadSocialFeedFilter,
    roomCountsForFeed,
    senderExcludedFromFeed,
} from "../utils/socialFeedFilter";
import { useBackfillSocialRooms } from "../utils/useBackfillSocialRooms";
import { useProfileRoomLink } from "../utils/useProfileRoomLink";
import {
    sendLike,
    undoLike,
    sendComment,
    sendPost,
    canPostIn,
    getProfileRoomLink,
    resolveProfileRoom,
    withTimeout,
    linkExistingProfileRoom,
} from "../utils/social-actions";
import { RoomPickerModal } from "../components/RoomPickerModal";
import ErrorDialog from "../../../../element-web/apps/web/src/components/views/dialogs/ErrorDialog";
import { processSlashCommand } from "../utils/socialSlashCommands";
import { openCreateGroupDialog, openCreateProfileDialog } from "../utils/createSocialRoom";
import { SocialRoomView } from "./SocialRoomView";
import { SocialUserProfileView } from "./SocialUserProfileView";
import { SocialProfilePreview } from "./SocialProfilePreview";

import { SOCIAL_HOME_ACTION } from "../homeAction";
import RoomContext from "../../../../element-web/apps/web/src/contexts/RoomContext";
import { ScopedRoomContextProvider } from "../../../../element-web/apps/web/src/contexts/ScopedRoomContext";
export { SOCIAL_HOME_ACTION } from "../homeAction";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Past this many pixels of scroll, "scroll to top" jumps instantly instead of animating - a
 *  smooth scroll over a very long feed takes a noticeably long time to finish, which reads as
 *  sluggish rather than helpful. Shared value with SocialRoomView.tsx's own identical button. */
const SCROLL_TO_TOP_INSTANT_THRESHOLD = 4000;

// Sidebar (Feed/Groups/Profile nav) resize bounds — max matches the fixed width it used to have;
// min is just enough for a centered 24px icon plus its own button padding, matching the collapsed
// icon-only look the space panel's own apps use.
const SIDEBAR_MAX_WIDTH = 240;
const SIDEBAR_MIN_WIDTH = 72;
// Below this, treat the sidebar as "collapsed" (icon-only) rather than showing a squeezed label —
// a bit above the hard minimum so it snaps into icon-only mode before the label gets uncomfortably
// clipped while still dragging.
const SIDEBAR_COLLAPSE_THRESHOLD = 120;
const SIDEBAR_WIDTH_STORAGE_KEY = "social_sidebar_width";

function loadSidebarWidth(): number {
    const stored = parseInt(window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY) ?? "", 10);
    if (isNaN(stored)) return SIDEBAR_MAX_WIDTH;
    return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, stored));
}

export type SocialSection = "feed" | "groups" | "profile" | "search";

export interface SocialNav {
    section: SocialSection;
    roomId?: string;
    /** Set when viewing a user whose linked profile room can't be resolved to a real Room object —
     *  either they have none at all (or an invalid one), it's invite-only/private, or resolving it
     *  failed outright (e.g. a federated getRoomSummary/peekInRoom call to an unresponsive remote
     *  homeserver timed out - see handleViewUser). Shows a profile-shaped placeholder page for that
     *  user (their own live avatar/displayname, no posts) instead of a real room. `reason`
     *  distinguishes these cases so the placeholder can say the right thing. Mutually exclusive with
     *  roomId/roomPreview in practice; kept separate so this is unambiguous from "room not found". */
    viewUserId?: string;
    viewUserReason?: "no_profile" | "private" | "error";
    /** Set when the user's profile room is public-or-knockable but couldn't be (fully) peeked —
     *  no Room object exists, just what its public summary revealed. Shows a lighter, summary-only
     *  profile page with a Follow/Request Follow call to action instead of SocialRoomView's full
     *  rendering (which needs a real Room). Mutually exclusive with roomId/viewUserId. */
    roomPreview?: {
        userId: string;
        roomId: string;
        joinRule: "public" | "knock";
        name?: string;
        avatarUrl?: string;
        topic?: string;
        roomType?: string;
        /** Servers to join or knock through - see SocialProfilePreview's own `via`. */
        via?: string[];
    };
}

interface SocialPost {
    event: MatrixEvent;
    room: Room;
    /** This user's own 👍 reaction event id on this post, if any — undefined when not liked. */
    myLikeEventId: string | undefined;
    /** This user's own 🔁 reaction event id on this post, if any — undefined when not reposted. */
    myRepostEventId: string | undefined;
    replyCount: number;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SOCIAL_ROOM_EVENT_TYPES = new Set(["m.room.message", "m.sticker", M_POLL_START.name, M_POLL_START.altName]);

function isFeedEvent(event: MatrixEvent, room: Room, filter: SocialFeedFilter): boolean {
    // getWireContent(), not getContent() - the latter substitutes an edited event's body with
    // its latest replacement content, which drops the original m.relates_to entirely (m.new_content
    // never carries relation data), so relation checks must always read the untouched wire content.
    const relates = event.getWireContent()?.["m.relates_to"];
    // Reactions/likes (m.annotation) are never posts, but thread replies now show as their own
    // feed entries too — RepliedToIndicator (driven by the same event's m.in_reply_to fallback)
    // already renders "Reply to: ..." for them, same as it does in the standalone thread view.
    if (relates?.rel_type === "m.annotation") return false;
    // An edit (m.replace) is never its own post either — MatrixEvent.getContent() already
    // transparently substitutes the target event's displayed body with the latest edit, so
    // showing the raw edit event too would just duplicate that same content as a second entry.
    // isRelation() reads the wire content, so this is reliable even for an edit that's itself
    // been superseded by a later edit.
    if (event.isRelation(RelationType.Replace)) return false;
    // A deleted post has no content left, so its tile renders nothing - and a zero-height item
    // stalls the Feed's Virtuoso list. Confirmed live: with a deleted post as the newest entry,
    // the Feed showed nothing below the composer.
    if (event.isRedacted()) return false;
    if (senderExcludedFromFeed(event.getSender() ?? null, filter)) return false;
    // A profile or group's chat stays out of the Feed (socialChat.ts).
    if (isSocialChatMessage(room, event)) return false;

    const type = event.getType();
    if (isSocialPostEventType(type)) return true;
    // Stickers, polls (and plain messages, e.g. sent via the stock Upload button) sent from the
    // composer button row are real independent Matrix events, not m.room.message wrapped in our
    // own post schema — still feed-worthy if they landed in a room the feed filter includes.
    if (SOCIAL_ROOM_EVENT_TYPES.has(type) && roomCountsForFeed(room, filter)) return true;
    return false;
}

/** Starting value for the Feed's Virtuoso firstItemIndex (see FeedPane's own doc on it) - lowered
 *  by one for every post that arrives above the current first one, so it just has to stay
 *  positive for the life of a FeedPane mount. */
const FEED_FIRST_ITEM_INDEX_BASE = 1_000_000;

function aggregatePosts(rooms: Room[], myUserId: string, filter: SocialFeedFilter): SocialPost[] {
    const posts: SocialPost[] = [];
    // Each event's position within its OWN room's gatherRoomEvents() result - the room's true
    // timeline/DAG order, independent of its claimed origin_server_ts. Used below as a tiebreaker
    // when getTs() is equal (e.g. a bridge backfilling several posts in the same room with one
    // shared batch timestamp - see the "reposted X's post" identical-timestamp bug this fixes).
    const timelineIndex = new Map<string, number>();

    for (const room of rooms) {
        if (room.getMyMembership() !== KnownMembership.Join) continue;
        if (!roomCountsForFeed(room, filter)) continue;

        const events = gatherRoomEvents(room);
        events.forEach((e, i) => {
            const id = e.getId();
            if (id) timelineIndex.set(id, i);
        });
        // Built once per room rather than letting replyCountFor rescan `events` from scratch for
        // every single post below - see buildDirectReplyCounts's own doc for why that matters once
        // backfill has pulled real history into a room's event pool.
        const directReplyCounts = buildDirectReplyCounts([events]);

        for (const event of events) {
            if (!isFeedEvent(event, room, filter)) continue;
            const eid = event.getId()!;
            // Read my own like/repost state via the room's own relations aggregation
            // (room.relations.getChildEventsForEvent), not by scanning `events` for annotations
            // pointing at eid - reaction events aren't reliably present in a plain room-events scan
            // the way the main timeline's own messages are (Synapse can aggregate/report a
            // reaction's *count* without that specific reaction event ever landing in a synced
            // timeline window), which is why a like/repost sent in an earlier session stopped
            // showing as "mine" here after navigating away and back, despite the reaction pill's
            // own count (built from this same relations aggregation) still showing correctly.
            const reactions = room.relations.getChildEventsForEvent(eid, RelationType.Annotation, EventType.Reaction);
            const myReactions = getMyReactions(reactions, myUserId) ?? [];
            const myLikeEventId = myReactions.find((e) => e.getContent()?.["m.relates_to"]?.key === "👍")?.getId();
            const myRepostEventId = myReactions.find((e) => e.getContent()?.["m.relates_to"]?.key === "🔁")?.getId();
            posts.push({
                event,
                room,
                myLikeEventId,
                myRepostEventId,
                // Direct replies only, through the same replyCountFor Room view and the opened
                // thread view use, so the same event shows the same number everywhere.
                replyCount: replyCountFor(event, [events], directReplyCounts),
            });
        }
    }

    return posts.sort((a, b) => {
        const tsDiff = b.event.getTs() - a.event.getTs();
        if (tsDiff !== 0) return tsDiff;
        return (timelineIndex.get(b.event.getId()!) ?? 0) - (timelineIndex.get(a.event.getId()!) ?? 0);
    });
}

/** True when `room` has a resolvable profile owner at all (any post in it hides its own room-name
 *  badge - see this function's own call site - since a profile room's own name is already shown
 *  by whatever screen got the viewer here, regardless of which of that profile owner's
 *  followers/replies actually sent this particular post). Uses the room's true owner (see
 *  getProfileOwnerUserId), not just m.room.create's creator, since a bridge-provisioned profile
 *  room's creator isn't always the actual owner. Distinct from the imported isProfileRoom (a room-
 *  *type* check) - this one resolves an actual owner id, the same test the room-name-hiding logic
 *  always used even before it stopped caring who specifically sent a given post. */
function hasProfileOwner(room: Room): boolean {
    return !!getProfileOwnerUserId(room);
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * Haven: Social can pop out into its own window (framework/appPopout). The main
 * window then shows where it went instead, and the window shows SocialHomeViewInner.
 */
export function SocialHomeView(): JSX.Element {
    const inPopout = useContext(AppPopoutContext);
    const popoutStore = AppPopoutStore.instance;
    const poppedOut = useSyncExternalStore(popoutStore.subscribe, () => popoutStore.isPoppedOut("social"));
    if (poppedOut && !inPopout) {
        return (
            <div className="haven_WidgetPoppedOut social_PoppedOut">
                <PopOutIcon className="haven_WidgetPoppedOut_icon" aria-hidden />
                <p>Social is open in its own window.</p>
                <div className="haven_WidgetPoppedOut_buttons">
                    <AccessibleButton kind="primary_sm" onClick={() => popoutStore.focus()}>
                        Show window
                    </AccessibleButton>
                    <AccessibleButton kind="link_sm" onClick={() => popoutStore.popIn()}>
                        Bring back here
                    </AccessibleButton>
                </div>
            </div>
        );
    }
    return <SocialHomeViewInner />;
}

function SocialHomeViewInner(): JSX.Element {
    const inPopout = useContext(AppPopoutContext);
    const client = useMatrixClientContext();
    const myUserId = client.getUserId() ?? "";
    const sdkContext = useContext(SDKContext);
    // RoomContext's defaults, as Social isn't inside a room view (see the right panel below).
    const defaultRoomContext = useContext(RoomContext);
    const profileRoomId = useProfileRoomLink(client, myUserId);
    // .social_Content itself persists across Feed <-> thread-view transitions (only its children
    // get swapped/unmounted) - see FeedPane's own use of this for scroll-position save/restore.
    const contentRef = useRef<HTMLElement>(null);
    // Window-level drag-and-drop for the whole app - see useWindowFileDrop's own doc. Mounted once
    // here (SocialHomeView is the root of the whole Social app) rather than per-composer.
    const isDraggingFile = useWindowFileDrop();
    // haven apps-framework patch: when the spaces bar is hidden, its own Home meta-space button
    // isn't visible either, so there'd be no way back to the regular (non-app) view without this.
    const showSpacesBar = useSettingValue("Haven.showSpacesBar");
    // Captured once, on mount - whichever room (if any) was open in stock Element's chat view right
    // before switching to Social, so the sidebar's "Chat" button can return there instead of always
    // landing on the generic home screen. A lazy initializer (not a mount effect) specifically so
    // this reads RoomViewStore's state before anything Social does on mount (e.g. its own internal
    // room navigation for profile/group posts) has a chance to move it - captured once here, then
    // never re-read, so Social's own subsequent room views don't overwrite what "back" means.
    const [returnToRoomId] = useState(() => sdkContext.roomViewStore.getRoomId());
    const [feedFilter, setFeedFilter] = useState<SocialFeedFilter>(() => loadSocialFeedFilter(client));

    // Lazy initializer (not a plain { section: "feed" }): a "social/groups" or "social/profile"
    // deep link (see permalinkRouting.ts's tryRouteSocialHashScreen) sets this before dispatching
    // SOCIAL_HOME_ACTION to mount this component in the first place - see pendingSocialSection.ts
    // for why the initializer (not a mount effect) is what has to read it. Falls back to wherever
    // Social was last left (see lastSocialViewState.ts's own doc) rather than always defaulting to
    // Feed - covers the plain "click Home/a Space, then click Social again" round trip, which has
    // no deep link of its own to carry a destination.
    const [nav, setNav] = useState<SocialNav>(() => {
        const section = peekPendingSocialSection();
        if (section) return { section };
        return peekLastSocialViewState()?.nav ?? { section: "feed" };
    });
    // Seeded once, alongside nav above - only meaningful when nav itself was restored from
    // lastSocialViewState (a deep link has no scroll position of its own to restore). Consumed by
    // the contentIdentity restore effect further down, which nulls this out once applied so later,
    // genuinely new navigations within this same mount still reset to the top as usual.
    //
    // Haven: likewise skipped when this mount is for an explicit destination - a room/post
    // (pendingViewPost: Ctrl+K/Spotlight, a matrix.to link) or a user (pendingViewUser: "View
    // Profile") - not just a section link. Otherwise the previous visit's scroll offset was applied
    // first and survived the switch to the actual destination; opening the same profile you were
    // last on in Social, scrolled down, landed far down it instead of at the top.
    const [pendingScrollRestore] = useState<number | null>(() => {
        if (peekPendingSocialSection() || peekPendingViewPost() || peekPendingViewUserId()) return null;
        return peekLastSocialViewState()?.scrollTop ?? null;
    });
    const pendingScrollRestoreRef = useRef(pendingScrollRestore);

    // Captures wherever the user ends up in Social - which page (nav) and its scroll offset -
    // right as they leave it entirely (this whole component unmounting), for the initializers
    // above to restore on the next visit. Reads nav via a ref (not the nav variable directly)
    // since this effect's cleanup must see whatever nav most recently was, not whatever it was on
    // the render this effect itself was set up on - an empty dep array means this only ever sets up
    // once, so a plain closure over `nav` here would stay stuck on its very first value forever.
    const navRef = useRef(nav);
    navRef.current = nav;
    // Tracked continuously via a scroll listener rather than read from contentRef.current.scrollTop
    // directly inside the unmount cleanup below - confirmed live (2026-08) that by the time this
    // effect's cleanup actually runs, it reads back 0 even immediately after manually confirming
    // the real scrollTop was, say, 800: this is a plain (passive) useEffect, so its cleanup is
    // deferred until after React has already committed and painted whatever replaced this whole
    // component (the new page navigated to), by which point .social_Content has already been
    // detached from the document - a detached element's scrollTop reads as 0 regardless of what it
    // was before removal. Keeping our own independently-updated copy sidesteps that entirely.
    const lastKnownScrollTopRef = useRef(0);
    useEffect(() => {
        const el = contentRef.current;
        if (!el) return;
        lastKnownScrollTopRef.current = el.scrollTop;
        const onScroll = (): void => {
            lastKnownScrollTopRef.current = el.scrollTop;
        };
        el.addEventListener("scroll", onScroll, { passive: true });
        return () => el.removeEventListener("scroll", onScroll);
    }, [contentRef]);
    useEffect(() => {
        return () => {
            saveLastSocialViewState(navRef.current, lastKnownScrollTopRef.current);
        };
    }, []);

    // Clears the bridge read above - see pendingSocialSection.ts for why this is safe to do from a
    // plain mount effect (unlike consuming it directly in the initializer) despite StrictMode
    // double-invoking mount effects. Without this, closing Social and reopening it later with no
    // new deep link would incorrectly reapply a stale section from a much earlier link click.
    useEffect(() => {
        clearPendingSocialSection();
    }, []);

    // "#/social?post=1[&body=...]" (see tryRouteSocialHashScreen) opens the Post composer directly,
    // optionally prefilled, once mounted - pendingPostModal.ts explains why a destructive consume is
    // safe here specifically (unlike pendingViewUserId's identical-looking but state-setting
    // consume below), since this only ever triggers a Modal.createDialog call.
    useEffect(() => {
        const pending = consumePendingPostModal();
        if (pending) {
            Modal.createDialog(PostDialog, { client, initialBody: pending.body }, "social_PostDialog_wrapper");
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // A "View Profile" click from the stock member RightPanel (see the mount effect below) mounts
    // this component fresh with a pending userId waiting to be resolved - nav's own default above is
    // unconditionally "feed", so without this, Feed would render for the entire (real network round
    // trip - getProfileRoomLink then resolveProfileRoom) stretch before handleViewUser's resolution
    // finally lands and switches nav away from its default. Peeked (not consumed) here since the
    // mount effect still needs to consume it exactly once for the actual resolution; cleared for
    // good once handleViewUser's resolution completes (see there), so a later, ordinary visit to the
    // Feed tab (nav genuinely back to its all-default shape) never gets misread as still-resolving.
    const [resolvingPendingUser, setResolvingPendingUser] = useState(() => peekPendingViewUserId() !== null);

    // URL-bar sync for nav states no more specific component owns the hash for: FeedPane
    // (nav.section === "feed") and SocialRoomView (nav.roomId set, or nav.section === "profile"
    // once ProfilePane resolves an actual profile room) each write their own, more specific
    // "social/room/!id[/$eventId]" hash via their own identical effect - writing here too for those
    // same states would race it (React runs child effects before parent ones on the same commit,
    // so this one would run *after* and clobber whatever the child just wrote). Groups gets its own
    // distinct "social/groups" (see tryRouteSocialHashScreen); Profile gets "social/profile" only
    // while still unresolved (profileRoomId falsy) - once it resolves to a real room, SocialRoomView
    // (via ProfilePane) takes over with the room's own more specific hash, same deferral as above.
    // Everything else (viewing a user's placeholder profile, a room preview) has no more specific
    // hash of its own - "social" is the correct, generic one.
    useEffect(() => {
        if (nav.roomId || nav.section === "feed") return;
        if (nav.section === "profile") {
            if (profileRoomId) return;
            writeSocialScreen("social/profile");
            return;
        }
        if (nav.section === "groups") {
            writeSocialScreen("social/groups");
            return;
        }
        if (nav.section === "search") {
            writeSocialScreen("social/search");
            return;
        }
        writeSocialScreen("social");
    }, [nav.roomId, nav.section, profileRoomId]);

    const [rooms, setRooms] = useState<Room[]>(() => client.getRooms());
    const [sidebarWidth, setSidebarWidth] = useState(loadSidebarWidth);
    // haven apps-framework patch: BackdropPanel's blurred-avatar background (rendered just below,
    // inside social_Sidebar_resizeWrapper) - mirrors LoggedInView.tsx's own refreshBackgroundImage
    // exactly (RoomList.backgroundImage override, falling back to the user's own avatar) so it stays
    // in sync with whatever the room list's own backdrop is showing. No width/resize plumbing is
    // needed here at all: BackdropPanel is a plain sibling inside the *actual* resizable element
    // (social_Sidebar_resizeWrapper, which react-resizable-panels sets width on directly), so it
    // tracks drags for free via normal CSS layout - see that rule's own doc in _SpacePanel.pcss for
    // why an earlier version of this drove a CSS custom property from a resize handler instead
    // (it worked, but re-computing style on every drag frame made dragging noticeably laggy).
    const roomListBackgroundImageOverride = useSettingValue("RoomList.backgroundImage");
    const [ownAvatarUrl, setOwnAvatarUrl] = useState(() => OwnProfileStore.instance.getHttpAvatarUrl());
    useEffect(() => {
        const update = (): void => setOwnAvatarUrl(OwnProfileStore.instance.getHttpAvatarUrl());
        OwnProfileStore.instance.on(UPDATE_EVENT, update);
        return () => {
            OwnProfileStore.instance.off(UPDATE_EVENT, update);
        };
    }, []);
    const backdropImage =
        (roomListBackgroundImageOverride ? mediaFromMxc(roomListBackgroundImageOverride).srcHttp : ownAvatarUrl) ??
        undefined;
    const setUserMenuPortalTarget = useSetUserMenuPortalTarget();
    const sidebarCollapsed = sidebarWidth < SIDEBAR_COLLAPSE_THRESHOLD;
    // re-resizable's `delta` is cumulative from resize start, not incremental per event — track the
    // width resizing began at so each callback computes an absolute width instead of drifting by
    // re-adding an already-cumulative delta on top of a value it was previously used to derive.
    const resizeStartWidthRef = useRef(sidebarWidth);

    // Clicking a sender anywhere in the feed opens Element's real stock member-info right panel
    // (the same RightPanelStore + <RightPanel> used by normal rooms), scoped to the room the
    // clicked post came from — not a bespoke overlay. RightPanelStore keys its state per room id
    // (see isOpenForRoom/setCards), so we track which room's panel is current ourselves; Social
    // Feed has no single "current room" the way RoomView does.
    //
    // Notifications is deliberately NOT routed through RightPanelStore at all (earlier attempts
    // used a sentinel "room id" so RightPanelStore's isPhaseValid() wouldn't reject a roomless
    // phase — see git history) — that approach corrupted the *shared, per-account* RightPanelStore
    // singleton: emitAndUpdateSettings() persists/reads relative to `viewedRoomId`, and any
    // ambient (no-explicit-roomId) call elsewhere — e.g. a normal room's own avatar-click opening
    // MemberInfo via showOrHidePhase() — resolves its target room id from that same
    // `viewedRoomId`. If it was ever left pointing at our sentinel, clicks in a REAL room after
    // leaving Social silently wrote into the sentinel's bucket instead of the real room's,
    // reproducing exactly as "stuck showing Notifications, can't open anything else" once back in
    // a normal room. NotificationPanel only ever needed an `onClose` prop (see its own IProps) —
    // rendering it directly, wrapped in the same plain markup RightPanel.tsx itself uses, avoids
    // RightPanelStore entirely for this case and can't leak into real rooms' state.
    const [rightPanelRoomId, setRightPanelRoomId] = useState<string | null>(null);
    const [notificationsOpen, setNotificationsOpen] = useState(false);
    // Bumped on every right panel change, so a profile or group page's bar shows which card is
    // open even when only the card changes, not the room (SocialRoomBar).
    const [, setRightPanelChanges] = useState(0);
    // Whether the page has a bar with its own notifications button (a profile or group page's,
    // or a post page's), in place of the one floating over the page.
    const [roomBarShown, setRoomBarShown] = useState(false);

    useEffect(() => {
        const onRightPanelStoreUpdate = (): void => {
            setRightPanelRoomId((cur) => (cur !== null && sdkContext.rightPanelStore.isOpenForRoom(cur) ? cur : null));
            setRightPanelChanges((n) => n + 1);
        };
        sdkContext.rightPanelStore.on(UPDATE_EVENT, onRightPanelStoreUpdate);
        return () => {
            sdkContext.rightPanelStore.off(UPDATE_EVENT, onRightPanelStoreUpdate);
        };
    }, [sdkContext]);

    const openRightPanelForRoom = useCallback(
        (room: Room, phase: RightPanelPhases, state: Record<string, unknown> = {}) => {
            setNotificationsOpen(false);
            // Visibility here is entirely gated by rightPanelRoomId (see rightPanelRoom below,
            // which decides whether <RightPanel> even mounts) rather than rightPanelStore's own
            // isOpen/togglePanel - setCards always forces isOpen: true unconditionally, so calling
            // it again for the same room+phase just kept it open instead of closing it. Toggle by
            // clearing rightPanelRoomId when the same room+phase is already showing.
            const alreadyShowingThis =
                rightPanelRoomId === room.roomId &&
                sdkContext.rightPanelStore.currentCardForRoom(room.roomId)?.phase === phase;
            if (alreadyShowingThis) {
                setRightPanelRoomId(null);
                return;
            }
            sdkContext.rightPanelStore.setCards([{ phase, state }], true, room.roomId);
            setRightPanelRoomId(room.roomId);
        },
        [sdkContext, rightPanelRoomId],
    );

    const viewRoom = useCallback((roomId: string) => {
        // A plain "go to this room" - not "go to this room, focused on this specific post". Clear
        // any leftover focus target from an earlier, unrelated navigation (see
        // clearPendingFocusEvent's own doc) so SocialRoomView opens at the top, not an old thread.
        clearPendingFocusEvent();
        setNav((prev: SocialNav) => ({ section: prev.section, roomId }));
        // Clicking a post's own room-name badge while already viewing that exact room (the common
        // case: every tile in SocialRoomView's own thread sub-view is in that same room, per
        // SocialPostView's own comment on this) leaves nav.roomId unchanged, so SocialRoomView
        // never remounts (same `key`) and its local threadEvent state - invisible to nav, exactly
        // like FeedPane's own threadView - would otherwise keep showing the thread instead of
        // returning to the room's plain feed. Bumping this every time (not just when the room
        // actually changes) is what closeThreadToken exists for - see its own doc - and is a no-op
        // when nothing was open to close.
        setCloseThreadToken((t) => t + 1);
    }, []);

    // Never opens the stock member-info right panel — clicking a user anywhere in Social always
    // attempts to go straight to their Social profile instead. If they've linked a profile room
    // (org.matrix.msc4501.social.profile_room_id), navigate to it directly; otherwise show a
    // profile-shaped placeholder page for that user (their own live avatar/displayname, no posts —
    // see SocialUserProfileView) rather than falling back to the right panel.
    const handleViewUser = useCallback(
        (userId: string) => {
            // getProfileRoomLink and resolveProfileRoom's own individual network calls are each
            // timeout-bounded (see withTimeout in social-actions.ts) - up to ~15s + ~30s worst case
            // (resolveProfileRoom can make two sequential calls). This outer withTimeout is a hard
            // backstop on top of that, not a replacement for it: it guarantees the UI can't get stuck
            // forever even if some other await in here (present or added later) turns out to be
            // unbounded too - safer than relying on every individual call being correctly wrapped.
            // The .catch() below is still required even with every call timeout-bounded: without it,
            // any rejection (a timeout, or a genuinely unexpected error e.g. from setNav/viewRoom
            // themselves) would leave resolvingPendingUser stuck true forever with no recovery - the
            // "still resolving" spinner would show indefinitely instead of ever reaching a real
            // outcome.
            void withTimeout(
                getProfileRoomLink(client, userId).then(async (profileRoomId) => {
                    const resolution = await resolveProfileRoom(client, profileRoomId);
                    switch (resolution.kind) {
                        case "room":
                            // profileRoomId is non-null here — "room" is only returned once
                            // client.getRoom(profileRoomId) succeeds (already joined, or just peeked).
                            viewRoom(profileRoomId!);
                            break;
                        case "preview":
                            setNav((prev: SocialNav) => ({
                                section: prev.section,
                                roomPreview: {
                                    userId,
                                    roomId: profileRoomId!,
                                    joinRule: resolution.joinRule,
                                    name: resolution.name,
                                    avatarUrl: resolution.avatarUrl,
                                    topic: resolution.topic,
                                    roomType: resolution.roomType,
                                },
                            }));
                            break;
                        case "private":
                            setNav((prev: SocialNav) => ({
                                section: prev.section,
                                viewUserId: userId,
                                viewUserReason: "private",
                            }));
                            break;
                        case "invalid":
                            setNav((prev: SocialNav) => ({
                                section: prev.section,
                                viewUserId: userId,
                                viewUserReason: "no_profile",
                            }));
                            break;
                    }
                }),
                45_000,
            )
                .catch((err: unknown) => {
                    // eslint-disable-next-line no-console
                    console.error("handleViewUser: resolving profile room failed", err);
                    setNav((prev: SocialNav) => ({
                        section: prev.section,
                        viewUserId: userId,
                        viewUserReason: "error",
                    }));
                })
                .finally(() => {
                    // No-op for every caller except the pending-user mount case above - see
                    // resolvingPendingUser's own doc for why this needs clearing once resolved.
                    setResolvingPendingUser(false);
                    // FeedPane's own thread view (its `threadView` local state, see closeThreadToken's
                    // own doc there) is invisible to `nav` - every branch above already updated `nav`
                    // correctly, but clicking a sender's name *from inside* FeedPane's thread panel left
                    // that panel showing regardless, since nothing had ever told it to close. Bumping the
                    // same token used for hash-driven resets closes it here too, whichever outcome this
                    // call landed on, including the error case above. Harmless when this call didn't
                    // originate from FeedPane's thread view at all (a currently-unmounted or
                    // already-closed FeedPane just ignores it).
                    setCloseThreadToken((t) => t + 1);
                });
        },
        [client, viewRoom],
    );

    // Clicking a post's own avatar opens the stock member-info RightPanel instead - the same
    // distinction stock Element draws between clicking a name (navigate) vs. an avatar (member
    // card). Needs a real matrix-js-sdk RoomMember (not just a userId) - see the MemberList dispatch
    // fix above for why a plain DTO object won't do for this same MemberInfo card.
    const handleOpenUserPanel = useCallback(
        (userId: string, targetRoom: Room) => {
            const member = targetRoom.getMember(userId);
            if (member) openRightPanelForRoom(targetRoom, RightPanelPhases.MemberInfo, { member });
        },
        [openRightPanelForRoom],
    );

    // Picks up a Profile-button click from the stock member RightPanel (see
    // SocialProfileButton.tsx / pendingViewUser.ts) — that button dispatches SOCIAL_HOME_ACTION to
    // get here in the first place, so by the time this mounts the click has already happened and
    // there's no dispatch left to listen for; this plain module value is what survives the trip.
    useEffect(() => {
        const pending = consumePendingViewUserId();
        if (pending) handleViewUser(pending);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Same hand-off as pendingViewUserId above, but for a matrix.to/matrix: link to a room that
    // turned out to be a Social profile/group - see permalinkRouting.ts. With an event ID, reuses
    // the exact same peek/join/knock/private resolution a repost/cross-reply header line's click
    // already needs (resolveAndOpenPost) - once resolved, the event to focus is handed off again
    // (pendingFocusEvent.ts) for SocialRoomView to pick up on its own mount, since it owns the
    // room-level thread view state itself, not SocialHomeView. Without an event ID (a bare room
    // link), resolveProfileRoom's own already-generic room/preview/private/invalid resolution (the
    // same thing handleViewUser uses) decides between going straight to the room, a
    // follow-to-see preview page, or a private notice.
    //
    // Pulled out to its own function (rather than inline in the mount effect below) because it also
    // needs to run every time SOCIAL_HOME_ACTION is dispatched while already mounted, not just once
    // on mount - browser back/forward onto a "social/room/!id[/$eventId]" hash (see routing.ts's
    // tryRouteSocialHashScreen) sets this exact same pendingViewPost bridge and re-dispatches
    // SOCIAL_HOME_ACTION, but if Social is already the active app, that dispatch doesn't cause a
    // remount - nothing would ever consume the newly-set pending post without this also being
    // wired into the always-on useDispatcher below.
    const consumePendingPost = useCallback(() => {
        const pending = consumePendingViewPost();
        if (!pending) return false;
        const { roomId, eventId } = pending;
        if (eventId) {
            resolveAndOpenPost(client, roomId, eventId, undefined, (event, room) => {
                // viewRoom() itself clears any pending focus event - set this one after, not
                // before, so it isn't immediately wiped out by that same clear.
                viewRoom(room.roomId);
                setPendingFocusEvent(event);
                setFocusEventToken((t) => t + 1);
            });
            return true;
        }
        void resolveProfileRoom(client, roomId).then((resolution) => {
            switch (resolution.kind) {
                case "room":
                    viewRoom(roomId);
                    break;
                case "preview":
                    setNav((prev: SocialNav) => ({
                        section: prev.section,
                        roomPreview: {
                            userId: "",
                            roomId,
                            joinRule: resolution.joinRule,
                            name: resolution.name,
                            avatarUrl: resolution.avatarUrl,
                            topic: resolution.topic,
                            roomType: resolution.roomType,
                        },
                    }));
                    break;
                case "private":
                case "invalid":
                    showPrivateProfileModal();
                    break;
            }
            // Anything but "room" never reaches the destination's own page, so nothing would ever
            // write (and so clear) the pending destination URL - see pendingSocialScreen.ts.
            if (resolution.kind !== "room") clearPendingSocialScreen();
        });
        return true;
    }, [client, viewRoom]);

    useEffect(() => {
        consumePendingPost();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Search section: open a post from the Posts tab the same way a link to it would
    const openPost = useCallback(
        (event: MatrixEvent, room: Room) => {
            resolveAndOpenPost(client, room.roomId, event.getId()!, event, (resolved, resolvedRoom) => {
                viewRoom(resolvedRoom.roomId);
                setPendingFocusEvent(resolved);
                setFocusEventToken((t) => t + 1);
            });
        },
        [client, viewRoom],
    );

    // Search section: open a group found in a room directory, which you may not be in yet - same
    // room/preview/private outcomes as a link to it, routed through the directory's server
    const viewDirectoryGroup = useCallback(
        (roomId: string, via: string[]) => {
            void resolveProfileRoom(client, roomId, via).then((resolution) => {
                switch (resolution.kind) {
                    case "room":
                        viewRoom(roomId);
                        break;
                    case "preview":
                        setNav((prev: SocialNav) => ({
                            section: prev.section,
                            roomPreview: {
                                userId: "",
                                roomId,
                                joinRule: resolution.joinRule,
                                name: resolution.name,
                                avatarUrl: resolution.avatarUrl,
                                topic: resolution.topic,
                                roomType: resolution.roomType,
                                via,
                            },
                        }));
                        break;
                    case "private":
                    case "invalid":
                        showPrivateProfileModal();
                        break;
                }
            });
        },
        [client, viewRoom],
    );

    // Forces FeedPane to close any open thread view when a hash-driven navigation to bare "social"
    // (no room) lands while Social is already mounted - see closeThreadToken's own doc on FeedPane's
    // props. Bumped (not booleaned) so two consecutive resets each still register as a change even
    // if nothing else about the props differs.
    const [closeThreadToken, setCloseThreadToken] = useState(0);

    // Bumped every time consumePendingPost below sets a new pendingFocusEvent - see
    // focusEventToken's own doc on SocialRoomView's Props for why `room` alone isn't a reliable
    // enough dependency for that component's own consuming effect to react to.
    const [focusEventToken, setFocusEventToken] = useState(0);

    // Set once a pendingFeedThread resolves (see below) - passed down to FeedPane so it can reopen
    // its own thread panel for this exact post, the same way clicking it there would. A plain object
    // (not a token) since FeedPane's own effect keys off the resolved event's identity directly.
    const [openThreadTarget, setOpenThreadTarget] = useState<{ event: MatrixEvent; room: Room } | null>(null);

    // Handles SOCIAL_HOME_ACTION re-dispatched while Social is already the active app - critically,
    // this is the *only* time a plain page_type switch (LoggedInView.tsx) wouldn't itself cause
    // SocialHomeView to remount and pick up a fresh pendingViewPost/pendingViewUserId via the mount
    // effect above. Four cases, checked in order: a pendingViewUserId (a "View Profile" RightPanel
    // click - see below) is consumed the same way the mount effect does; a pendingFeedThread
    // (browser back/forward onto a "social/room/!id/$eventId" hash whose history entry was stamped
    // "feed" - see socialHistoryOrigin.ts) means reopening that post in FeedPane's own thread panel,
    // not the dedicated room page; a plain pendingViewPost (everything else that ever sets one) is
    // also consumed the same way the mount effect does; nothing pending at all (bare "social") means
    // reset to the feed and close whatever thread might be open.
    useDispatcher(defaultDispatcher, (payload) => {
        if (payload.action !== SOCIAL_HOME_ACTION) return;
        // Haven: popped out, Social still hears the main window opening Social (its button in the
        // space bar, say), which there only shows where Social went. Going somewhere particular
        // (a profile, a post) happens here, with this window brought forward; a plain open
        // leaves this window as it is, rather than resetting it to the top of the feed.
        const bringForward = (): void => {
            if (inPopout) AppPopoutStore.instance.focus();
        };
        // A "View Profile" click from the stock member RightPanel (see SocialProfileButton.tsx)
        // dispatches this same action, same as when Social isn't mounted yet - but if Social is
        // already the active app (e.g. the RightPanel was opened via a post's own avatar - see
        // onOpenUserPanel), this handler runs instead of the one-time mount effect above, which is
        // the only other place that ever consumes a pending view-user. Missing this check here meant
        // the click silently did nothing (fell through to the bare "social" case below, resetting to
        // Feed) instead of actually navigating anywhere.
        const pendingUser = consumePendingViewUserId();
        if (pendingUser) {
            bringForward();
            handleViewUser(pendingUser);
            return;
        }
        const feedThread = consumePendingFeedThread();
        if (feedThread) {
            bringForward();
            setNav({ section: "feed" });
            resolveAndOpenPost(client, feedThread.roomId, feedThread.eventId, undefined, (event, room) => {
                setOpenThreadTarget({ event, room });
            });
            return;
        }
        if (consumePendingPost()) {
            bringForward();
            return;
        }
        // Same reasoning as pendingSection just below, for a "#/social?post=1[&body=...]" deep
        // link re-dispatching this action while Social is already open - the mount effect that
        // normally consumes this never runs again for an already-mounted component.
        const pendingModal = consumePendingPostModal();
        if (pendingModal) {
            bringForward();
            Modal.createDialog(PostDialog, { client, initialBody: pendingModal.body }, "social_PostDialog_wrapper");
            return;
        }
        // A "social/groups"/"social/profile" deep link (see tryRouteSocialHashScreen) re-dispatches
        // this same action while Social is already the active app - the mount-time lazy initializer
        // that normally reads this bridge (see nav's own useState above) never runs again for an
        // already-mounted component, so without this check here too it fell through to the bare
        // "social" case just below, resetting to Feed instead of actually switching tabs.
        const pendingSection = peekPendingSocialSection();
        if (pendingSection) {
            bringForward();
            clearPendingSocialSection();
            setNav({ section: pendingSection });
            return;
        }
        if (inPopout) return;
        setNav({ section: "feed" });
        setCloseThreadToken((t) => t + 1);
    });

    // User pills (matrix.to user mentions) inside post bodies dispatch the same stock
    // Action.ViewUser that clicking a sender's name in the normal room timeline does (see
    // usePermalink.ts) — normally caught by RoomView.tsx, which Social never renders, so nothing
    // would otherwise handle it. Reroute it through the exact same handleViewUser logic used for
    // the post header's own sender-name click. Only fires for a pill whose RoomMember actually
    // resolved (see usePermalink.ts) and stopped the event there — an unresolved pill's click still
    // bubbles to SocialEventTile's own handleBodyClick, which calls onViewUser directly instead.
    //
    // Clicking a member row in the stock MemberList (opened via the Followers/Members pill — see
    // SocialRoomView.tsx) dispatches this exact same action (see MemberTileViewModel.tsx), with no
    // way to tell the two sources apart from the payload alone. RoomView.tsx would normally turn
    // that into a MemberInfo card push; unlike the pill case, that raw member card (verification
    // status, admin tools, etc.) is what a MemberList click should still show — redirecting it into
    // a Social profile instead would make Browse-the-member-list useless for anything but that.
    // Detected by checking whether the RightPanel is currently showing MemberList for this member's
    // room, and if so, replicate RoomView.tsx's own push instead of calling handleViewUser.
    //
    // payload.member is only a real matrix-js-sdk RoomMember class instance for the pill case
    // (usePermalinkMember.ts always constructs or fetches one) - MemberTileViewModel.tsx dispatches
    // a plain object matching Element's own newer models/rooms/RoomMember *type* instead (a
    // lightweight DTO, not a class), so `instanceof RoomMember` never matched a MemberList click and
    // this whole handler silently did nothing for it. Checked by shape (both have userId/roomId)
    // instead, then re-resolved into a real RoomMember from the room before pushing MemberInfo,
    // since that stock card expects the real class (getMxcAvatarUrl, powerLevel, etc.), not the DTO.
    useDispatcher(defaultDispatcher, (payload) => {
        if (payload.action !== Action.ViewUser) return;
        const member = payload.member as { userId?: string; roomId?: string } | undefined;
        if (!member?.userId) return;

        const roomId = member.roomId;
        if (roomId && sdkContext.rightPanelStore.currentCardForRoom(roomId).phase === RightPanelPhases.MemberList) {
            const realMember = client.getRoom(roomId)?.getMember(member.userId);
            if (realMember) {
                sdkContext.rightPanelStore.pushCard(
                    { phase: RightPanelPhases.MemberInfo, state: { member: realMember } },
                    true,
                    roomId,
                );
            }
            return;
        }

        // A pill for a member of whatever room is currently open (nav.roomId - set whether
        // SocialRoomView is showing an ordinary chat room, a profile, or a group) - stay right
        // where the viewer already is and open the member-info panel scoped to THIS room, exactly
        // like RoomView.tsx's own Action.ViewUser handler does for a pill clicked in a stock
        // (non-Social) room, instead of falling through to handleViewUser's cross-app "go to their
        // Social profile" navigation below - that one abandons the room the pill was actually
        // clicked in (jumping to the mentioned user's own profile room, or nowhere at all if they
        // don't have one), which is only the right call for a pill whose member isn't from the room
        // being viewed at all (e.g. an aggregated Feed post pulled in from elsewhere).
        if (roomId && roomId === nav.roomId) {
            const targetRoom = client.getRoom(roomId);
            if (targetRoom) {
                handleOpenUserPanel(member.userId, targetRoom);
                return;
            }
        }

        handleViewUser(member.userId);
    });

    // Stock Element loads a room's membership (room.loadMembersIfNeeded()) as a side effect of
    // opening it via RoomView/MessageComposer — see loadMembersIfNeeded's other call sites. Social
    // replaces that navigation UI entirely, and useBackfillSocialRooms only loads membership for
    // rooms that qualify for the feed, so any other joined room (e.g. ordinary chat rooms, bridged
    // rooms) never gets its membership loaded at all anymore. NotificationPanel aggregates
    // notifications from every joined room via a real EventTile-based TimelinePanel, which resolves
    // a sender's avatar from that same membership data — without it, most notification rows render
    // with no avatar at all. Load membership for every joined room once, the first time
    // Notifications is actually opened (not eagerly on mount, since this can be dozens of rooms).
    const loadedAllMembersRef = useRef(false);
    const toggleNotifications = useCallback(() => {
        setNotificationsOpen((wasOpen) => {
            if (!wasOpen) {
                setRightPanelRoomId(null);
                if (!loadedAllMembersRef.current) {
                    loadedAllMembersRef.current = true;
                    for (const room of client.getRooms()) {
                        void room.loadMembersIfNeeded();
                    }
                }
            }
            return !wasOpen;
        });
    }, [client]);

    const rightPanelRoom = rightPanelRoomId ? client.getRoom(rightPanelRoomId) : null;
    // The right panel card open for a room, if any, for a profile or group page's bar.
    const openPanelPhaseFor = (roomId: string): RightPanelPhases | null =>
        rightPanelRoomId === roomId && !notificationsOpen
            ? (sdkContext.rightPanelStore.currentCardForRoom(roomId)?.phase ?? null)
            : null;
    const rightPanel = notificationsOpen ? (
        <aside className="mx_RightPanel" id="mx_RightPanel" data-testid="right-panel">
            <NotificationPanel onClose={() => setNotificationsOpen(false)} />
        </aside>
    ) : rightPanelRoom ? (
        // Haven: the room context the regular room view gives its right panel, which some cards
        // need, like the chat (TimelineCard) watching the room view store. Without it they got
        // RoomContext's default, which has no store, and crashed.
        <ScopedRoomContextProvider
            {...defaultRoomContext}
            room={rightPanelRoom}
            roomId={rightPanelRoom.roomId}
            roomViewStore={sdkContext.roomViewStore}
            roomLoading={false}
            membersLoaded
            matrixClientIsReady
            canSendMessages={rightPanelRoom.maySendMessage()}
            canReact={rightPanelRoom.currentState.maySendEvent(EventType.Reaction, client.getSafeUserId())}
            canSelfRedact={rightPanelRoom.currentState.maySendEvent(EventType.RoomRedaction, client.getSafeUserId())}
            showUrlPreview
            // What's sent from here is the room's chat, not posts (socialChat.ts).
            socialChat
        >
            <RightPanel
                room={rightPanelRoom}
                resizeNotifier={sdkContext.resizeNotifier}
                permalinkCreator={new RoomPermalinkCreator(rightPanelRoom)}
            />
        </ScopedRoomContextProvider>
    ) : undefined;

    // Social rooms are never opened via the normal RoomView, so nothing else
    // ever paginates their timelines beyond the initial sync window — backfill
    // them here so the feed has real history instead of large gaps. Also loads
    // room membership (see hook doc) so user pills can resolve avatars/names;
    // pillsGeneration is threaded down as a prop and used only to key the small
    // pill-bearing body div inside SocialEventTile (see its Props doc) — not the
    // whole tile/room view, so remounting to refresh pills never interrupts
    // playing media or resets any other tile/composer state.
    const {
        generation: pillsGeneration,
        hasMore: hasMoreHistory,
        loadMore: loadMoreHistory,
        inFlight: backfillInFlight,
    } = useBackfillSocialRooms(rooms, client, feedFilter);

    // A background rooms refresh (someone else liking/reposting/replying anywhere, or a room's
    // history backfilling in) rebuilds every pane's posts from scratch - matrix-js-sdk's own
    // timeline windowing during a backfill-in-progress can genuinely show fewer events for one
    // intermediate render before growing back to the full set. If that transient shrink drops the
    // scrollable height below the current scroll position, the browser clamps scrollTop down to
    // fit - usually all the way to 0 - discarding the user's actual scroll position (see
    // SocialRoomView.tsx's own identical fix/comment for the profile/group-page half of this same
    // bug - "the scroll-to-top button shows briefly then disappears"). Snapshot/restore scrollTop
    // around every refresh so a transient shrink never loses it - useLayoutEffect so the restore
    // applies before the browser paints the shrunk-then-regrown content.
    const preRoomsRefreshScrollTop = useRef<number | null>(null);
    useLayoutEffect(() => {
        if (preRoomsRefreshScrollTop.current !== null && contentRef.current) {
            contentRef.current.scrollTop = preRoomsRefreshScrollTop.current;
            preRoomsRefreshScrollTop.current = null;
        }
    }, [rooms]);

    useEffect(() => {
        // Room.timeline fires once per event, and a single loadMore() backfill page injects up to
        // 100 events (see useBackfillSocialRooms's PAGE_SIZE) per room, often several rooms at
        // once. Calling setRooms() synchronously on every one of those - each allocating a brand
        // new array - re-triggers aggregatePosts() over every room and re-identifies loadMore's own
        // useCallback (whose deps include `rooms`), which in turn tears down and rebuilds
        // useLoadMoreSentinel's IntersectionObserver every time. That storm of renders during a
        // scroll-triggered backfill is what froze the Feed. Coalesce a burst of these events into
        // one setRooms() call instead of one per event.
        let pending: ReturnType<typeof setTimeout> | null = null;
        const refresh = (): void => {
            if (pending === null) {
                preRoomsRefreshScrollTop.current = contentRef.current?.scrollTop ?? null;
            }
            if (pending !== null) clearTimeout(pending);
            pending = setTimeout(() => {
                pending = null;
                // Haven: a loadMore() (or the initial mount sweep) backfills several rooms at once
                // (useBackfillSocialRooms's BACKFILL_CONCURRENCY), each completing - and firing its
                // own burst of Room.timeline events - at its own network-latency-dependent pace.
                // Without this check, each room's completion landed here as its own separate
                // setRooms(), each one re-sorting the whole merged Feed (aggregatePosts does a full
                // cross-room re-sort on every `rooms` change) with only a partial slice of the
                // batch's new posts - visibly inserting that one room's posts near the user's
                // current scroll position, then shifting again moments later as the next room's
                // page landed, and again after that. The likely residual cause of a reported "huge
                // jumps while scrolling the Feed, repeatable after a cache clear" (a cold cache
                // means every room backfills from scratch, maximizing how many of these partial
                // re-sorts land back to back) - distinct from the pop-in/image-layout-shift causes
                // already fixed (see git log). Deferring until the whole batch has actually
                // settled, rather than dropping the refresh outright, means it still happens on its
                // own as soon as backfillInFlight clears even if no further Room.timeline event
                // fires afterwards to re-trigger it.
                if (backfillInFlight.current > 0) {
                    refresh();
                    return;
                }
                setRooms(client.getRooms());
            }, 150);
        };
        client.on("Room" as any, refresh);
        client.on("Room.myMembership" as any, refresh);
        client.on("Room.timeline" as any, refresh);
        return () => {
            if (pending !== null) clearTimeout(pending);
            client.off("Room" as any, refresh);
            client.off("Room.myMembership" as any, refresh);
            client.off("Room.timeline" as any, refresh);
        };
        // backfillInFlight is a ref (stable identity, never changes) - listed for exhaustive-deps
        // correctness only, not because it should ever actually re-run this effect.
    }, [client, backfillInFlight]);

    const navigateToProfile = useCallback(() => {
        setNav({ section: "profile" });
    }, []);

    const closeRoom = useCallback(() => {
        setNav((prev: SocialNav) => ({ section: prev.section }));
    }, []);

    let mainContent: JSX.Element;
    // Whether whatever's about to render into mainContent handles restoring pendingScrollRestore
    // itself (SocialRoomView/FeedPane, seeded via their own initialScrollRestore prop below - see
    // that prop's own doc for why they need to own it rather than the effect further down doing
    // it from outside). Every other branch (GroupsPane, ProfilePane, the various placeholder/
    // preview views) has no equivalent live-sync-refresh mechanism of its own to ride, so the
    // effect further down applies a plain one-shot restore for those instead.
    const restoreHandledByChild = !!nav.roomId || (nav.section === "feed" && !nav.viewUserId && !nav.roomPreview);

    // See resolvingPendingUser's own doc - still-default nav (no roomId/viewUserId/roomPreview yet)
    // while a pending "View Profile" click's own resolution is still in flight shows a neutral
    // spinner instead of Feed, which nav's own unconditional "feed" default would otherwise show.
    if (resolvingPendingUser && !nav.roomId && !nav.viewUserId && !nav.roomPreview) {
        mainContent = (
            <div className="social_ContentEmpty">
                <Spinner />
            </div>
        );
    } else if (nav.viewUserId) {
        mainContent = (
            <SocialUserProfileView
                key={nav.viewUserId}
                userId={nav.viewUserId}
                reason={nav.viewUserReason}
                onBack={closeRoom}
            />
        );
    } else if (nav.roomPreview) {
        mainContent = (
            <SocialProfilePreview
                key={nav.roomPreview.roomId}
                client={client}
                userId={nav.roomPreview.userId}
                roomId={nav.roomPreview.roomId}
                joinRule={nav.roomPreview.joinRule}
                name={nav.roomPreview.name}
                avatarUrl={nav.roomPreview.avatarUrl}
                topic={nav.roomPreview.topic}
                roomType={nav.roomPreview.roomType}
                via={nav.roomPreview.via}
                onBack={closeRoom}
                onFollowed={viewRoom}
            />
        );
    } else if (nav.roomId) {
        const room = client.getRoom(nav.roomId);
        mainContent = room ? (
            <SocialRoomView
                key={nav.roomId}
                room={room}
                onBack={closeRoom}
                pillsGeneration={pillsGeneration}
                onViewUser={handleViewUser}
                onOpenUserPanel={handleOpenUserPanel}
                onOpenRoomPanel={openRightPanelForRoom}
                openPanelPhase={openPanelPhaseFor(room.roomId)}
                notificationsOpen={notificationsOpen}
                onToggleNotifications={toggleNotifications}
                onBarShown={setRoomBarShown}
                onNavigateToProfile={navigateToProfile}
                scrollContainerRef={contentRef}
                onRoomClick={viewRoom}
                closeThreadToken={closeThreadToken}
                focusEventToken={focusEventToken}
                initialScrollRestore={pendingScrollRestoreRef.current ?? undefined}
            />
        ) : (
            <div className="social_ContentEmpty">Room not found.</div>
        );
    } else if (nav.section === "feed") {
        mainContent = (
            <FeedPane
                notificationsOpen={notificationsOpen}
                onToggleNotifications={toggleNotifications}
                onBarShown={setRoomBarShown}
                rooms={rooms}
                myUserId={myUserId}
                profileRoomId={profileRoomId}
                client={client}
                scrollContainerRef={contentRef}
                pillsGeneration={pillsGeneration}
                hasMoreHistory={hasMoreHistory}
                onLoadMoreHistory={loadMoreHistory}
                onViewRoom={viewRoom}
                onViewUser={handleViewUser}
                onOpenUserPanel={handleOpenUserPanel}
                onRefresh={() => setRooms([...client.getRooms()])}
                filter={feedFilter}
                onFilterChange={setFeedFilter}
                onNavigateToProfile={navigateToProfile}
                closeThreadToken={closeThreadToken}
                openThreadTarget={openThreadTarget}
                initialScrollRestore={pendingScrollRestoreRef.current ?? undefined}
            />
        );
    } else if (nav.section === "search") {
        mainContent = (
            <SocialSearchPane
                client={client}
                pillsGeneration={pillsGeneration}
                onViewUser={handleViewUser}
                onOpenUserPanel={handleOpenUserPanel}
                onViewRoom={viewRoom}
                onViewDirectoryGroup={viewDirectoryGroup}
                onOpenPost={openPost}
                onNavigateToProfile={navigateToProfile}
            />
        );
    } else if (nav.section === "groups") {
        mainContent = (
            <GroupsPane
                rooms={rooms}
                client={client}
                onViewRoom={viewRoom}
                onRefresh={() => setRooms(client.getRooms())}
            />
        );
    } else {
        mainContent = (
            <ProfilePane
                rooms={rooms}
                profileRoomId={profileRoomId}
                client={client}
                pillsGeneration={pillsGeneration}
                onViewRoom={viewRoom}
                onViewUser={handleViewUser}
                onOpenUserPanel={handleOpenUserPanel}
                onOpenRoomPanel={openRightPanelForRoom}
                openPanelPhase={profileRoomId ? openPanelPhaseFor(profileRoomId) : null}
                notificationsOpen={notificationsOpen}
                onToggleNotifications={toggleNotifications}
                onBarShown={setRoomBarShown}
                closeThreadToken={closeThreadToken}
                onRefresh={() => setRooms(client.getRooms())}
                scrollContainerRef={contentRef}
            />
        );
    }

    // Reset scroll position on navigating to a genuinely different page - .social_Content itself
    // persists across every Social nav transition (see contentRef's own doc above), so without this
    // the browser leaves whatever scroll offset the *previous* page had in place, landing the new
    // page's content wherever that old offset happens to sit rather than at its own top. This is
    // what "clicking a name sometimes lands partway down their profile" actually turned out to be -
    // unrelated to (and independent of) the separate pendingFocusEvent staleness bug fixed above,
    // which only mattered for the "specific post" case, not this "everything scrolled" case.
    const contentIdentity = nav.viewUserId
        ? `user:${nav.viewUserId}`
        : nav.roomPreview
          ? `preview:${nav.roomPreview.roomId}`
          : nav.roomId
            ? `room:${nav.roomId}`
            : `section:${nav.section}`;
    useLayoutEffect(() => {
        const el = contentRef.current;
        if (!el) return;
        // SocialRoomView/FeedPane own restoring pendingScrollRestore themselves (via their own
        // initialScrollRestore prop, seeded from the same source) - this effect only resets to 0
        // for a genuinely new navigation there, same as always, and otherwise leaves scrollTop
        // alone entirely rather than fighting whichever of those two's own restore is in flight.
        if (restoreHandledByChild) {
            if (pendingScrollRestoreRef.current === null) el.scrollTop = 0;
            // The child (SocialRoomView/FeedPane) already captured this value from its own
            // initialScrollRestore prop for this mount - null it now so every *later* navigation
            // to a different room/profile in this same Social session passes undefined instead of
            // reapplying the same one-time restore offset forever (this was "clicking a name
            // sometimes lands partway down their profile" - the child was reused for the restore's
            // one intended target, then kept getting fed that same stale prop on every unrelated
            // profile mount after it).
            pendingScrollRestoreRef.current = null;
            return;
        }
        const target = pendingScrollRestoreRef.current;
        pendingScrollRestoreRef.current = null;
        el.scrollTop = target ?? 0;
    }, [contentIdentity, restoreHandledByChild]);

    return (
        <MainSplit panel={rightPanel} defaultSize={420} analyticsRoomType="user_profile">
            <div className="social_Layout">
                {!roomBarShown && <NotificationsButton onToggle={toggleNotifications} />}
                <Resizable
                    className="social_Sidebar_resizeWrapper"
                    size={{ width: sidebarWidth, height: "100%" }}
                    minWidth={SIDEBAR_MIN_WIDTH}
                    maxWidth={SIDEBAR_MAX_WIDTH}
                    enable={{
                        top: false,
                        right: true,
                        bottom: false,
                        left: false,
                        topRight: false,
                        bottomRight: false,
                        bottomLeft: false,
                        topLeft: false,
                    }}
                    handleClasses={{ right: "mx_ResizeHandle--horizontal" }}
                    onResizeStart={() => {
                        resizeStartWidthRef.current = sidebarWidth;
                    }}
                    onResize={(_e, _dir, _ref, delta) =>
                        setSidebarWidth(
                            Math.min(
                                SIDEBAR_MAX_WIDTH,
                                Math.max(SIDEBAR_MIN_WIDTH, resizeStartWidthRef.current + delta.width),
                            ),
                        )
                    }
                    onResizeStop={(_e, _dir, _ref, delta) => {
                        const finalWidth = Math.min(
                            SIDEBAR_MAX_WIDTH,
                            Math.max(SIDEBAR_MIN_WIDTH, resizeStartWidthRef.current + delta.width),
                        );
                        window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(finalWidth));
                    }}
                >
                    {/* haven apps-framework patch: sibling of social_Sidebar below (not a child of
                        it) so social_Sidebar's own semi-transparent background-color (see
                        social-overlay.scss) paints over this and shows through as a hint, the same
                        way the room list's own BackdropPanel/mx_LeftPanel_wrapper--user pairing
                        composites. Both live inside social_Sidebar_resizeWrapper, the element
                        react-resizable-panels actually sets width on, so this tracks drags for free.
                        Wrapped in its own clip layer (social_Sidebar_backdropClip) - see that
                        selector's own doc for why BackdropPanel's own clipping isn't always enough. */}
                    <div className="social_Sidebar_backdropClip">
                        <BackdropPanel backgroundImage={backdropImage} />
                    </div>
                    <nav className="social_Sidebar">
                        {/* haven apps-framework patch: when the spaces bar is hidden, LeftPanel
                            (and its own portal target next to the search bar) is unmounted while
                            an app is open — there'd be no way back to Home/normal rooms otherwise.
                            Registers this app's own slot for the relocated top-left menu instead. */}
                        <div
                            ref={setUserMenuPortalTarget}
                            className={`haven_UserMenuPortalTarget${sidebarCollapsed ? " haven_UserMenuPortalTarget--collapsed" : ""}`}
                        />
                        {!showSpacesBar && (
                            <>
                                <NavButton
                                    icon={<ArrowLeftIcon />}
                                    label="Chat"
                                    active={false}
                                    collapsed={sidebarCollapsed}
                                    onClick={() =>
                                        returnToRoomId
                                            ? defaultDispatcher.dispatch({
                                                  action: Action.ViewRoom,
                                                  room_id: returnToRoomId,
                                              })
                                            : defaultDispatcher.dispatch({ action: Action.ViewHomePage })
                                    }
                                />
                                <div className="social_Sidebar_divider" />
                            </>
                        )}
                        <NavButton
                            icon={<PublicIcon />}
                            label="Feed"
                            active={nav.section === "feed" && !nav.roomId}
                            collapsed={sidebarCollapsed}
                            onClick={() => setNav({ section: "feed" })}
                        />
                        <NavButton
                            icon={<SearchIcon />}
                            label="Search"
                            active={nav.section === "search" && !nav.roomId}
                            collapsed={sidebarCollapsed}
                            onClick={() => setNav({ section: "search" })}
                        />
                        <NavButton
                            icon={<GroupIcon />}
                            label="Groups"
                            active={nav.section === "groups"}
                            collapsed={sidebarCollapsed}
                            onClick={() => setNav({ section: "groups" })}
                        />
                        <NavButton
                            icon={<UserProfileSolidIcon />}
                            label="Profile"
                            active={nav.section === "profile"}
                            collapsed={sidebarCollapsed}
                            onClick={() => setNav({ section: "profile" })}
                        />
                        {!inPopout && (
                            <NavButton
                                icon={<PopOutIcon />}
                                label="Pop out"
                                active={false}
                                collapsed={sidebarCollapsed}
                                onClick={() => popOutApp(client, socialApp)}
                            />
                        )}
                        <NavButton
                            icon={<ComposeIcon />}
                            label="Post"
                            active={false}
                            collapsed={sidebarCollapsed}
                            variant="post"
                            onClick={() => {
                                Modal.createDialog(PostDialog, { client }, "social_PostDialog_wrapper");
                            }}
                        />
                    </nav>
                </Resizable>
                <main className="social_Content" ref={contentRef}>
                    {mainContent}
                </main>
                {isDraggingFile && (
                    <div className="social_DropOverlay">
                        <div className="social_DropOverlay_label">Drop file to attach</div>
                    </div>
                )}
            </div>
        </MainSplit>
    );
}

// ---------------------------------------------------------------------------
// Nav button
// ---------------------------------------------------------------------------

function NavButton({
    icon,
    label,
    active,
    collapsed,
    onClick,
    variant,
}: {
    icon: JSX.Element;
    label: string;
    active: boolean;
    collapsed: boolean;
    onClick: () => void;
    /** "post" fills it solid accent-green with white icon/text, matching /#home's "Send a Direct
     *  Message" button — see the Post button rendered below Profile. */
    variant?: "post";
}): JSX.Element {
    return (
        <button
            className={`social_NavButton${active ? " social_NavButton--active" : ""}${collapsed ? " social_NavButton--collapsed" : ""}${variant ? ` social_NavButton--${variant}` : ""}`}
            onClick={onClick}
            aria-current={active ? "page" : undefined}
            title={collapsed ? label : undefined}
        >
            {icon}
            {!collapsed && <span>{label}</span>}
        </button>
    );
}

// ---------------------------------------------------------------------------
// Feed pane
// ---------------------------------------------------------------------------

function FeedPane({
    notificationsOpen,
    onToggleNotifications,
    onBarShown,
    rooms,
    myUserId,
    profileRoomId,
    client,
    scrollContainerRef,
    pillsGeneration,
    hasMoreHistory,
    onLoadMoreHistory,
    onViewRoom,
    onViewUser,
    onOpenUserPanel,
    onRefresh,
    filter,
    onFilterChange,
    onNavigateToProfile,
    closeThreadToken,
    openThreadTarget,
    initialScrollRestore,
}: {
    /** For a post page's bar (SocialPostView), as SocialRoomView takes them. */
    notificationsOpen: boolean;
    onToggleNotifications: () => void;
    onBarShown: (shown: boolean) => void;
    rooms: Room[];
    myUserId: string;
    profileRoomId: string | null | undefined;
    client: MatrixClient;
    /** .social_Content itself - persists across Feed <-> thread-view transitions (only its
     *  children get swapped/unmounted), so its own scrollTop can be saved before opening a thread
     *  and restored once back, rather than resetting to the top the way a remount would. */
    scrollContainerRef: React.RefObject<HTMLElement | null>;
    pillsGeneration: number;
    hasMoreHistory: boolean;
    onLoadMoreHistory: () => Promise<void>;
    onViewRoom: (roomId: string) => void;
    onViewUser: (userId: string) => void;
    onOpenUserPanel: (userId: string, room: Room) => void;
    onRefresh: () => void;
    filter: SocialFeedFilter;
    onFilterChange: (filter: SocialFeedFilter) => void;
    onNavigateToProfile: () => void;
    /** Bumped by SocialHomeView when a hash-driven navigation to bare "social" (browser back/
     *  forward, or any other re-dispatch of SOCIAL_HOME_ACTION with nothing pending) lands while a
     *  thread is open here - threadView is this component's own local state, invisible to the
     *  parent otherwise, so there's no other way for it to force this closed. */
    closeThreadToken: number;
    /** Set by SocialHomeView once a pendingFeedThread resolves (browser back/forward onto a post
     *  that was previously viewed here, in this exact thread panel, rather than the dedicated room
     *  page - see socialHistoryOrigin.ts) - reopens that post's thread here to match. */
    openThreadTarget: { event: MatrixEvent; room: Room } | null;
    /** Seeds savedFeedScrollTop below - same purpose and reasoning as SocialRoomView's own
     *  identical prop (see its doc): a fresh mount restoring a cross-navigation scroll position
     *  needs to ride the SAME mechanism this component already uses to survive its own scroll
     *  save/restore, not a separate attempt from the parent. */
    initialScrollRestore?: number;
}): JSX.Element {
    const posts = useMemo(() => aggregatePosts(rooms, myUserId, filter), [rooms, myUserId, filter]);

    // Haven: Virtuoso remembers each post's measured height by its *position* in `data`, not by
    // post. A new post arriving at the top of the Feed (your own repost, which sends immediately
    // and is the newest post there is, or anyone's live post while you're scrolled down) shifts
    // every existing post down one position, so those remembered heights get attributed to the
    // wrong posts and the offset of whatever is on screen comes out off by roughly the difference
    // between two posts' heights - a small visible scroll on every such arrival, most noticeably
    // right after pressing Repost. firstItemIndex is Virtuoso's own mechanism for exactly this:
    // lowering it by the number of posts that appeared above the previous first post tells
    // Virtuoso they were prepended, so it keeps the already-measured posts (and the view) in
    // place. Only covers arrivals at the top - an insertion further down (backfill) is a different
    // case, see SocialHomeView's own Room.timeline listener for that one.
    //
    // Computed during render (not in an effect) because Virtuoso needs `data` and firstItemIndex
    // to change in the same render; nextFirstItemIndex is idempotent, so a second evaluation for
    // the same `posts` (StrictMode, or an unrelated re-render) can't lower it twice. Posts that
    // arrive while the list is unmounted (a post open in the thread view) are handled separately,
    // by restoreFeedStateFrom below.
    const firstItemIndexRef = useRef<FirstItemIndexState<SocialFeedFilter>>({
        firstKey: undefined,
        filter,
        index: FEED_FIRST_ITEM_INDEX_BASE,
    });
    const firstItemIndex = useMemo(() => {
        // Whether the first post's top edge is still in view (at or below the top of the scroll
        // container) - see nextFirstItemIndex's own doc on atTop. Measured rather than just
        // "scrollTop is 0": the composer and filter row sit above the list in the same scroller,
        // so the Feed's top is still showing for a while after scrolling starts.
        const scroller = scrollContainerRef.current;
        const list = scroller?.querySelector<HTMLElement>(".social_Feed");
        const atTop = !!scroller && !!list && list.getBoundingClientRect().top >= scroller.getBoundingClientRect().top;
        firstItemIndexRef.current = nextFirstItemIndex(
            firstItemIndexRef.current,
            posts.map((p) => p.event.getId()),
            filter,
            atTop,
        );
        return firstItemIndexRef.current.index;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [posts, filter]);

    const openFilterDialog = useCallback(() => {
        // Modal.createDialog always injects its own `onFinished` (wired to closeDialog) into the
        // dialog's props, overriding anything passed in `props` of the same name — the *only* way
        // to observe the result is the `finished` promise it returns (see e.g. createSocialRoom.ts's
        // `const [proceed, opts] = await modal.finished;` for the same pattern).
        const { finished } = Modal.createDialog(
            FeedFilterDialog,
            { client, rooms, filter },
            "social_FeedFilterDialog_wrapper",
        );
        finished.then(([saved]: [boolean?]) => {
            if (saved) onFilterChange(loadSocialFeedFilter(client));
        });
    }, [client, rooms, filter, onFilterChange]);

    // Actual DOM virtualization (react-virtuoso), not just a "mount more as you scroll, never
    // unmount" window - a large account's worth of backfilled history (dozens of rooms x up to
    // 2000 events each, see useBackfillSocialRooms's own MAX_PAGES_PER_ROOM) produces thousands of
    // posts, and the previous approach kept every one of them (images, videos, thread previews and
    // all) permanently mounted once revealed, which alone was enough to freeze scrolling regardless
    // of how fast `posts` itself could be computed. Virtuoso only ever mounts DOM for posts near the
    // viewport, so `posts` can hold everything currently loaded in memory without a manual
    // "visibleCount" slice - it fires endReached once the user actually scrolls near the bottom of
    // whatever's currently in `posts`, which is when more history should be fetched from the server.
    //
    // customScrollParent (rather than letting Virtuoso own its own internal scroll element) points
    // it at the same .social_Content DOM node everything else in this file already scrolls -
    // SocialScrollToTopButton, the composer-visibility IntersectionObserver, and the scroll-position
    // save/restore around thread transitions all depend on that node being the real scroll
    // container. It starts out null (scrollContainerRef is owned by the parent and not yet attached
    // to the DOM during this component's own first render) - the effect below re-renders once it's
    // actually available after mount.
    const [scrollParentEl, setScrollParentEl] = useState<HTMLElement | null>(null);
    useEffect(() => {
        setScrollParentEl(scrollContainerRef.current);
    }, [scrollContainerRef]);

    const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);
    const [recorderSlot, setRecorderSlot] = useState<HTMLDivElement | null>(null);

    const handleEndReached = useCallback(async (): Promise<void> => {
        if (loadingMoreHistory || !hasMoreHistory) return;
        setLoadingMoreHistory(true);
        try {
            await onLoadMoreHistory();
        } finally {
            setLoadingMoreHistory(false);
        }
    }, [loadingMoreHistory, hasMoreHistory, onLoadMoreHistory]);

    // Local thread navigation state. `highlight` plays a brief highlight-and-fade on the focused
    // post's own tile (mirrors Element's own permalink highlight convention) - set only when this
    // thread was opened by resolving a direct/external link (openThreadTarget below), never for
    // regular in-app navigation (handleViewThread, the in-thread onFocusEvent re-focus).
    const [threadView, setThreadView] = useState<{ event: MatrixEvent; room: Room; highlight?: boolean } | null>(null);
    // Skips the very first render (closeThreadToken starts at 0, same as its initial value) so this
    // doesn't fire a spurious close on mount - only actual increments (real hash-driven resets)
    // should act.
    const closeThreadTokenMounted = useRef(false);
    useEffect(() => {
        if (!closeThreadTokenMounted.current) {
            closeThreadTokenMounted.current = true;
            return;
        }
        setThreadView(null);
    }, [closeThreadToken]);

    // Feed scroll position for the CROSS-NAVIGATION case only (leaving Social entirely via a
    // different top-level nav item, then coming back - see initialScrollRestore's own doc), not the
    // in-mount Feed <-> thread-view transition below (see virtuosoRef/restoreFeedStateFrom for that one).
    // A fresh FeedPane mount can only ever need this one, since a thread can't have been opened and
    // closed yet in a mount that's only just starting - the two never need to apply at once.
    const savedFeedScrollTop = useRef<number | null>(initialScrollRestore ?? null);
    // A reference to the live Virtuoso instance, so its own real measured item sizes (not just a
    // raw scrollTop pixel number) can be captured/restored across the Feed <-> thread-view
    // transition below.
    const virtuosoRef = useRef<VirtuosoHandle>(null);
    // Haven: this used to just snapshot/reapply a raw scrollTop pixel number (same as
    // savedFeedScrollTop above), the same way SocialRoomView's own identical-looking mechanism
    // still does for its own (non-virtualized) post list. That works for a plain DOM list, but
    // Virtuoso's own <Virtuoso> instance fully unmounts while a thread is open (this whole
    // component's JSX swaps to the thread view below) and remounts from scratch once back, with no
    // memory of the real heights it had previously measured for each post - forcing the same raw
    // pixel value onto that fresh instance makes it map "pixel X" to an item index using its own
    // generic *default* per-item size estimate instead, not this feed's actual (commonly taller,
    // image/video-heavy) post heights - the most likely explanation for a reported "Back from a post
    // returns the Feed scrolled further down than where it was", since a mismatch between estimated
    // and real heights moves the same pixel offset onto a different index. react-virtuoso's own getState()/restoreStateFrom exist for exactly this "a whole
    // Virtuoso instance is being thrown away and recreated, carry its real state across" case (see
    // StateSnapshot's own doc: it captures the measured size *ranges*, not just a scrollTop number).
    //
    // React state, not a ref read once at mount: FeedPane itself stays mounted across the
    // Feed <-> thread-view transition - only its <Virtuoso> element unmounts and remounts (this
    // component's own JSX swaps to the thread view, see `if (threadView)` below). A value captured
    // at FeedPane's own first render was therefore always empty by the time it mattered, and Back
    // landed at the top of the Feed. Set at the moment a post is opened instead, so the very next
    // <Virtuoso> mount (the one returning to the Feed) is created with it. Changing it while the
    // list is mounted never happens - it's only ever set in the same update that unmounts the list -
    // so Virtuoso only ever sees each snapshot as an initial value, which is what restoreStateFrom
    // is for. getState's callback runs synchronously, before the state update below is committed.
    //
    // Saved together with the post ids the list held at the time, because the Feed keeps changing
    // while a post is open - on a busy feed, new posts landing on top during a single visit is
    // routine, not an edge case. The snapshot's measured heights and scroll offset are by position
    // in the list, and nothing renumbers them for posts that arrive while the list is unmounted,
    // so they're corrected here on the way back instead - see adjustFeedSnapshot.
    const [savedFeedScroll, setSavedFeedScroll] = useState<SavedFeedScroll | undefined>(undefined);
    const postsRef = useRef(posts);
    postsRef.current = posts;
    // Called on every way a thread opens from the Feed (a click, or openThreadTarget below), so Back
    // never restores a stale snapshot from an earlier visit. No-op if the list isn't mounted
    // (already in a thread) - the snapshot from when it was still showing stays the right one.
    const captureFeedState = useCallback((): void => {
        virtuosoRef.current?.getState((snapshot) => {
            setSavedFeedScroll({ snapshot, postIds: postsRef.current.map((p) => p.event.getId()) });
        });
    }, []);
    // Adjusted against the Feed as it is at the moment of returning (threadView turning null), then
    // left alone - `posts` is deliberately not a dependency, so later changes while the list is
    // mounted don't hand Virtuoso a new initial value it isn't meant to receive.
    const restoreFeedStateFrom = useMemo<StateSnapshot | undefined>(
        () =>
            threadView === null && savedFeedScroll
                ? adjustFeedSnapshot(
                      savedFeedScroll,
                      posts.map((p) => p.event.getId()),
                  )
                : undefined,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [savedFeedScroll, threadView],
    );
    const handleViewThread = useCallback(
        (event: MatrixEvent, room: Room) => {
            captureFeedState();
            setThreadView({ event, room });
        },
        [captureFeedState],
    );

    useEffect(() => {
        if (!openThreadTarget) return;
        captureFeedState();
        setThreadView({ ...openThreadTarget, highlight: true });
    }, [openThreadTarget, captureFeedState]);
    // useLayoutEffect (not useEffect) so the restored position applies before the browser paints
    // the returned-to feed, avoiding a visible flash of "scrolled to top" first. Only ever has a
    // target here for the initialScrollRestore-seeded cross-navigation case now - the in-mount Feed
    // <-> thread-view transition uses virtuosoRef/restoreFeedStateFrom above instead (handleViewThread no
    // longer writes to savedFeedScrollTop at all - see its own doc for why a raw pixel number isn't
    // good enough there).
    useLayoutEffect(() => {
        if (threadView !== null) return;
        const target = savedFeedScrollTop.current;
        if (target === null) return;
        // Falls back to querying .social_Content directly when the ref isn't populated yet - see
        // SocialRoomView's own identical fallback and its doc for why (confirmed live on the
        // initialScrollRestore-seeded path specifically, both dev and a real production build).
        const el = scrollContainerRef.current ?? document.querySelector<HTMLElement>(".social_Content");
        if (!el) return;
        el.scrollTop = target;
        if (Math.abs(el.scrollTop - target) < 2) {
            savedFeedScrollTop.current = null;
            return;
        }
        // Not enough yet to reach the saved offset on the very first attempt - Virtuoso's own
        // initial layout/measurement pass resets this same scroll parent's scrollTop back to 0
        // shortly after this effect runs, in a later pass of its own - confirmed live: this
        // assignment alone visibly "took" for a moment and then silently reverted. Keep reasserting
        // the target across a few animation frames until Virtuoso's own settling is done and it
        // actually sticks, same technique (and same reasoning) as the cross-unmount restore below.
        // Unlike the thread-transition case above, this path has no real measured-size snapshot to
        // hand Virtuoso up front (initialScrollRestore only ever carries a plain number - see its
        // own doc), so it can still land on a slightly different index than intended for the same
        // underlying reason restoreFeedStateFrom now exists; left as its original, less common failure
        // mode rather than widened in scope here (initialScrollRestore crossing an actual full
        // unmount boundary - leaving Social entirely - makes it a materially bigger change to carry
        // a real StateSnapshot through).
        let attempts = 0;
        // Haven: stops when this effect is torn down (e.g. the Feed unmounting because Social moved
        // on to a profile) - otherwise the loop kept forcing this offset onto .social_Content for
        // up to 30 frames after the Feed was gone, pushing whatever page replaced it down to it.
        let cancelled = false;
        const retry = (): void => {
            if (cancelled) return;
            attempts++;
            const node = scrollContainerRef.current ?? document.querySelector<HTMLElement>(".social_Content");
            if (node) {
                node.scrollTop = target;
                if (Math.abs(node.scrollTop - target) < 2 || attempts > 30) {
                    savedFeedScrollTop.current = null;
                    return;
                }
            }
            requestAnimationFrame(retry);
        };
        requestAnimationFrame(retry);
        return () => {
            cancelled = true;
        };
    }, [threadView, scrollContainerRef]);

    // Same URL-bar sync as SocialRoomView's own identical effect (see its comment) - a post viewed
    // from the aggregated Feed can belong to any room, not just one nav.roomId already names, so
    // this uses threadView's own room rather than something derived higher up in SocialHomeView.
    useEffect(() => {
        const eventId = threadView?.event.getId();
        writeSocialScreen(threadView ? `social/room/${threadView.room.roomId}/${eventId}` : "social");
        // Marks this history entry as "viewed from the Feed's own thread panel" - see
        // socialHistoryOrigin.ts's own doc. Only meaningful when a thread is actually open; bare
        // "social" has no event to disambiguate at all.
        if (threadView) stampSocialOrigin("feed");
    }, [threadView]);

    const postableRooms = useMemo(
        () =>
            rooms
                .filter((r) => (isProfileRoom(r) || isGroupRoom(r)) && canPostIn(r, myUserId))
                .sort((a, b) => {
                    const aOwn = getProfileOwnerUserId(a) === myUserId;
                    const bOwn = getProfileOwnerUserId(b) === myUserId;
                    if (aOwn && !bOwn) return -1;
                    if (!aOwn && bOwn) return 1;
                    return a.name.localeCompare(b.name);
                }),
        [rooms, myUserId],
    );

    // The profile room is always whatever room org.matrix.msc4501.social.profile_room_id names on
    // the user's own profile (see useProfileRoomLink) - no local guessing while it's still
    // resolving, since a user can genuinely have more than one room that looks like "their"
    // profile room locally (see room-classifier.ts's own history on this), and guessing wrong is
    // worse than a brief wait.
    const myProfileRoom = useMemo(() => {
        if (!profileRoomId) return null; // still loading (undefined) or confirmed unlinked (null)
        return rooms.find((r) => r.roomId === profileRoomId) ?? null;
    }, [rooms, profileRoomId]);

    const [explicitRoomId, setExplicitRoomId] = useState("");
    // postableRooms[0] is only a reasonable fallback once profileRoomId is *confirmed* absent
    // (null) - while it's still resolving (undefined), falling back to it too showed whatever
    // unrelated profile/group room happened to be first in postableRooms (e.g. a since-unlinked
    // old profile room, still joined) for the brief moment before the real link landed, flashing
    // its avatar/name before snapping to "Your Profile" - not just "no room selected yet".
    const selectedRoomId =
        explicitRoomId ||
        myProfileRoom?.roomId ||
        (profileRoomId === null ? postableRooms[0]?.roomId : undefined) ||
        "";

    // Haven: kept for the session (see composerDrafts.ts) rather than plain state, so leaving Social
    // to grab something and coming back doesn't lose a half-written post.
    const [postBody, setPostBody] = useComposerDraft(FEED_COMPOSER_DRAFT_KEY);
    const [postBusy, setPostBusy] = useState(false);
    // Haven: a post the server refused (or a network failure) shows here, the same as
    // PostComposerDialog does, instead of failing without a word.
    const [postError, setPostError] = useState<string | null>(null);
    const {
        attachment: feedPendingAttachment,
        setFile: setFeedPendingFile,
        clear: clearFeedAttachment,
    } = usePendingAttachment(FEED_COMPOSER_DRAFT_KEY);

    // Slash command autocomplete (see SlashCommandAutocomplete.tsx and its identical use in
    // SocialRoomView.tsx, which has the full explanation of this state).
    const feedTextareaRef = useRef<HTMLTextAreaElement>(null);
    const feedAutocompleteControlRef = useRef<SlashCommandAutocompleteHandle | null>(null);
    // Same idea, for "@" user, "#" room and ":" emoji completions (see ComposerAutocomplete.tsx
    // and SocialRoomView.tsx's identical use) - a separate control ref since at most one of the two
    // ever has completions for a given cursor position, but the textarea's own onKeyDown still
    // needs to know which one, if either, to route arrow/Enter/Escape to.
    const feedComposerAutocompleteControlRef = useRef<ComposerAutocompleteHandle | null>(null);
    const [feedSelection, setFeedSelection] = useState({ start: 0, end: 0 });
    const feedPendingCursorPos = useRef<number | null>(null);
    useEffect(() => {
        if (feedPendingCursorPos.current !== null && feedTextareaRef.current) {
            feedTextareaRef.current.selectionStart = feedPendingCursorPos.current;
            feedTextareaRef.current.selectionEnd = feedPendingCursorPos.current;
            feedPendingCursorPos.current = null;
        }
    }, [postBody]);
    const updateFeedSelectionFrom = useCallback((el: HTMLTextAreaElement) => {
        setFeedSelection({ start: el.selectionStart, end: el.selectionEnd });
    }, []);
    const handleConfirmFeedCompletion = useCallback((completion: ICompletion) => {
        const { start, end } = completion.range;
        feedPendingCursorPos.current = start + completion.completion.length;
        setPostBody((body) => body.slice(0, start) + completion.completion + body.slice(end));
    }, []);
    const selectedRoomForAutocomplete = selectedRoomId ? client.getRoom(selectedRoomId) : null;

    const handleLike = useCallback(
        async (roomId: string, eventId: string, myLikeEventId: string | undefined): Promise<void> => {
            if (myLikeEventId) {
                await undoLike(client, roomId, myLikeEventId);
            } else {
                await sendLike(client, roomId, eventId);
            }
        },
        [client],
    );

    const handleReply = useCallback(
        async (roomId: string, eventId: string, body: string, file?: File): Promise<void> => {
            // Same media-skips-slash-commands reasoning as handleFeedPost above.
            if (file) {
                await sendComment(client, roomId, body, eventId, file);
                return;
            }
            const result = await processSlashCommand(client, roomId, body);
            if (!result.handled) {
                await sendComment(
                    client,
                    roomId,
                    result.body,
                    eventId,
                    undefined,
                    result.formattedBody,
                    result.isEmote,
                );
            }
            // handled (ran as a command, or declined/errored) - nothing left to send as a reply.
        },
        [client],
    );

    // Stable per-post onLike/onReply closures for itemContent below, keyed by event id (reply) or
    // event id + myLikeEventId (like, since which specific reaction to undo is baked into the
    // closure). Without this, itemContent's own inline closures would get a brand new function
    // identity every single FeedPane render (e.g. the coalesced Room.timeline refresh that fires
    // every ~150ms while history is backfilling in - see the setRooms effect above), which defeats
    // SocialEventTile's own React.memo for every currently-mounted tile regardless of whether its
    // actual content changed - given overscan={1600} below keeps a large number of tiles mounted at
    // once, that forced a full re-render storm of expensive tiles (media, pills, reaction state) on
    // every such refresh, and was the dominant cause of "scrolling the feed feels slow".
    const likeHandlerCache = useRef(new Map<string, () => Promise<void>>());
    const replyHandlerCache = useRef(new Map<string, (body: string, file?: File) => Promise<void>>());
    const { likeHandlers, replyHandlers } = useMemo(() => {
        const nextLikeByCompositeKey = new Map<string, () => Promise<void>>();
        const nextLikeById = new Map<string, () => Promise<void>>();
        const nextReplyById = new Map<string, (body: string, file?: File) => Promise<void>>();
        for (const { event, room, myLikeEventId } of posts) {
            const id = event.getId()!;
            const compositeKey = `${id}:${myLikeEventId ?? ""}`;
            const likeFn =
                likeHandlerCache.current.get(compositeKey) ?? (() => handleLike(room.roomId, id, myLikeEventId));
            nextLikeByCompositeKey.set(compositeKey, likeFn);
            nextLikeById.set(id, likeFn);
            const replyFn =
                replyHandlerCache.current.get(id) ??
                ((body: string, file?: File) => handleReply(room.roomId, id, body, file));
            nextReplyById.set(id, replyFn);
        }
        likeHandlerCache.current = nextLikeByCompositeKey;
        replyHandlerCache.current = nextReplyById;
        return { likeHandlers: nextLikeById, replyHandlers: nextReplyById };
    }, [posts, handleLike, handleReply]);

    const handleFeedPost = useCallback(
        async (e?: React.SyntheticEvent): Promise<void> => {
            e?.preventDefault();
            const body = postBody.trim();
            if (!body && !feedPendingAttachment) return;
            if (!selectedRoomId) return;
            // The real MSC4501 profile-room link is a network round trip (see
            // useProfileRoomLink), not a local cache read - while it's still resolving and the
            // user hasn't explicitly picked a different room themselves, selectedRoomId falls back
            // to postableRooms[0], not necessarily the user's own profile room. Posting against
            // that fallback would be a real, silent misdirected-post risk, not just a cosmetic one
            // - block sending until the real link resolves rather than risk it.
            if (!explicitRoomId && profileRoomId === undefined) return;
            setPostBusy(true);
            setPostError(null);
            try {
                // A slash command is a text-only utility - doesn't make sense combined with a
                // media post, so an attachment always skips it, same as SocialRoomView's own
                // handlePost.
                if (feedPendingAttachment) {
                    await sendPost(client, selectedRoomId, body, undefined, feedPendingAttachment.file);
                    setPostBody("");
                    clearFeedAttachment();
                    onRefresh();
                    return;
                }
                // hasRoom: false - selectedRoomId is just the "post to" dropdown target, not a
                // room this Feed view is actually showing (it aggregates posts from many rooms) -
                // see processSlashCommand's own comment on why /devtools specifically needs to know
                // that.
                const result = await processSlashCommand(client, selectedRoomId, body, false);
                if (!result.handled) {
                    await sendPost(
                        client,
                        selectedRoomId,
                        result.body,
                        result.formattedBody,
                        undefined,
                        result.isEmote,
                    );
                    setPostBody("");
                    onRefresh();
                } else if (result.success) {
                    setPostBody("");
                }
                // errored/declined - leave the typed text in place to fix or reconsider.
            } catch (err: unknown) {
                // The typed text and attachment stay, so it can be sent again.
                setPostError(err instanceof Error ? err.message : "Failed to post");
            } finally {
                setPostBusy(false);
            }
        },
        [
            client,
            selectedRoomId,
            postBody,
            feedPendingAttachment,
            clearFeedAttachment,
            onRefresh,
            explicitRoomId,
            profileRoomId,
        ],
    );

    // "Scroll to top" button (SocialScrollToTopButton.tsx) - shown once the composer scrolls out
    // of view, mirroring stock's own JumpToBottomButton (shown once you've scrolled away from the
    // live edge of a room). Watched via IntersectionObserver against scrollContainerRef itself as
    // the root, not the page viewport, since the composer scrolls within .social_Content, not with
    // the whole page. Only meaningful when there's actually a composer to scroll past.
    //
    // threadView is in this effect's own deps (even though it's only read to force a re-run, not
    // used in the body) because FeedPane doesn't unmount/remount across the thread <-> feed toggle -
    // it's an early return further down, so this whole component instance (and every hook in it)
    // persists the entire time. The composer's own <form ref={composerRef}> element, however, *does*
    // unmount while a thread is open (that early return replaces this component's whole JSX output)
    // and a brand new one mounts on return - without threadView here, this effect's deps never
    // change across that round-trip, so the observer never re-attaches to the new element and stays
    // stuck watching the old, now-detached one forever after the first thread visit.
    const composerRef = useRef<HTMLFormElement>(null);
    const [composerVisible, setComposerVisible] = useState(true);
    useEffect(() => {
        if (postableRooms.length === 0 || !composerRef.current || !scrollContainerRef.current) return;
        const observer = new IntersectionObserver(([entry]) => setComposerVisible(entry.isIntersecting), {
            root: scrollContainerRef.current,
        });
        observer.observe(composerRef.current);
        return () => observer.disconnect();
    }, [postableRooms.length, scrollContainerRef, threadView]);
    const scrollFeedToTop = useCallback(() => {
        const el = scrollContainerRef.current;
        if (!el) return;
        // A smooth scroll over a very long distance takes a noticeably long time to finish -
        // jump straight there instead once there's more than a couple of screens' worth to cover.
        const behavior = el.scrollTop > SCROLL_TO_TOP_INSTANT_THRESHOLD ? "auto" : "smooth";
        el.scrollTo({ top: 0, behavior });
    }, [scrollContainerRef]);

    // A single file picked/pasted/dropped while this composer is scrolled out of view (same
    // composerVisible tracked above for the scroll-to-top button) would otherwise land silently in
    // this now-offscreen composer's own shelf, giving no feedback that anything happened short of
    // scrolling all the way back up to check - pop up the same PostDialog the sidebar's own Post
    // button opens instead, with the file staged into it directly and targeting whatever room this
    // composer's own "Post to:" picker was already set to.
    const openScrolledAwayPostModal = useCallback(
        (file: File) => {
            Modal.createDialog(
                PostDialog,
                { client, initialRoomId: selectedRoomId, initialFile: file },
                "social_PostDialog_wrapper",
            );
        },
        [client, selectedRoomId],
    );
    const handleFeedFileSelected = useCallback(
        (file: File) => {
            if (composerVisible) {
                setFeedPendingFile(file);
            } else {
                openScrolledAwayPostModal(file);
            }
        },
        [composerVisible, setFeedPendingFile, openScrolledAwayPostModal],
    );

    // Show thread view if a post was clicked
    if (threadView) {
        return (
            <SocialPostView
                key={threadView.event.getId()}
                event={threadView.event}
                room={threadView.room}
                onBack={() => setThreadView(null)}
                notificationsOpen={notificationsOpen}
                onToggleNotifications={onToggleNotifications}
                onBarShown={onBarShown}
                onFocusEvent={(e) => setThreadView({ event: e, room: threadView.room })}
                onNavigateToThread={(event, room) => setThreadView({ event, room })}
                highlightFocusedPost={!!threadView.highlight}
                pillsGeneration={pillsGeneration}
                onViewUser={onViewUser}
                onOpenUserPanel={onOpenUserPanel}
                onNavigateToProfile={onNavigateToProfile}
            />
        );
    }

    return (
        <div className="social_Pane">
            {postableRooms.length > 0 && !composerVisible && <SocialScrollToTopButton onClick={scrollFeedToTop} />}
            <div className="social_Feed_filterRow">
                <button
                    type="button"
                    className="social_ActionBtn social_Feed_filterBtn"
                    onClick={openFilterDialog}
                    aria-label="Feed filters"
                    title="Feed filters"
                >
                    <FilterIcon width="16px" height="16px" />
                    <span>Filter</span>
                </button>
            </div>

            {postableRooms.length > 0 && (
                <form className="social_ComposeBox" onSubmit={handleFeedPost} ref={composerRef}>
                    <div className="social_ComposeBox_inputWrap">
                        {selectedRoomForAutocomplete && (
                            <SlashCommandAutocomplete
                                room={selectedRoomForAutocomplete}
                                query={postBody}
                                selectionStart={feedSelection.start}
                                selectionEnd={feedSelection.end}
                                onConfirm={handleConfirmFeedCompletion}
                                onCompletionsChange={() => {}}
                                controlRef={feedAutocompleteControlRef}
                            />
                        )}
                        {selectedRoomForAutocomplete && (
                            <ComposerAutocomplete
                                room={selectedRoomForAutocomplete}
                                query={postBody}
                                selectionStart={feedSelection.start}
                                selectionEnd={feedSelection.end}
                                onConfirm={handleConfirmFeedCompletion}
                                onCompletionsChange={() => {}}
                                controlRef={feedComposerAutocompleteControlRef}
                            />
                        )}
                        <EmojiRenderingTextarea
                            room={selectedRoomForAutocomplete ?? undefined}
                            ref={feedTextareaRef}
                            className="social_ComposeBox_input"
                            placeholder="What's on your mind?"
                            value={postBody}
                            onChange={(e) => {
                                setPostBody(e.target.value);
                                updateFeedSelectionFrom(e.target);
                            }}
                            onSelect={(e) => updateFeedSelectionFrom(e.currentTarget)}
                            onClick={(e) => updateFeedSelectionFrom(e.currentTarget)}
                            onKeyUp={(e) => updateFeedSelectionFrom(e.currentTarget)}
                            onPaste={handleComposerPaste}
                            onKeyDown={(e) => {
                                // At most one of these ever has completions for a given cursor
                                // position - see feedComposerAutocompleteControlRef's own doc.
                                const activeAutocomplete = feedAutocompleteControlRef.current?.hasCompletions()
                                    ? feedAutocompleteControlRef.current
                                    : feedComposerAutocompleteControlRef.current?.hasCompletions()
                                      ? feedComposerAutocompleteControlRef.current
                                      : null;
                                if (activeAutocomplete) {
                                    if (e.key === "ArrowUp") {
                                        e.preventDefault();
                                        activeAutocomplete.moveSelection(-1);
                                        return;
                                    }
                                    if (e.key === "ArrowDown") {
                                        e.preventDefault();
                                        activeAutocomplete.moveSelection(1);
                                        return;
                                    }
                                    if (e.key === "Enter" || e.key === "Tab") {
                                        if (activeAutocomplete.confirmSelection()) {
                                            e.preventDefault();
                                            return;
                                        }
                                    }
                                    if (e.key === "Escape") {
                                        e.preventDefault();
                                        activeAutocomplete.close();
                                        return;
                                    }
                                }
                                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                                    e.preventDefault();
                                    void handleFeedPost();
                                }
                            }}
                            disabled={postBusy}
                            rows={3}
                        />
                    </div>
                    {feedPendingAttachment && (
                        <AttachmentShelf
                            attachment={feedPendingAttachment}
                            uploading={postBusy}
                            onRemove={clearFeedAttachment}
                        />
                    )}
                    {postError && <p className="social_Error">{postError}</p>}
                    <div className="social_ComposeBox_recorderSlot" ref={setRecorderSlot} />
                    <div className="social_ComposeBox_footer">
                        <div className="social_ComposeBox_roomPicker">
                            <span className="social_ComposeBox_label">Post to:</span>
                            <RoomPickerButton
                                client={client}
                                value={selectedRoomId}
                                myProfileRoomId={myProfileRoom?.roomId}
                                onChange={setExplicitRoomId}
                            />
                        </div>
                        {selectedRoomId && client.getRoom(selectedRoomId) && !postBusy && (
                            <PostComposerButtons
                                room={client.getRoom(selectedRoomId)!}
                                addEmoji={(emoji) => {
                                    setPostBody((body) => body + emoji);
                                    return true;
                                }}
                                canSubmit={
                                    (!!postBody.trim() || !!feedPendingAttachment) &&
                                    (!!explicitRoomId || profileRoomId !== undefined)
                                }
                                onSubmit={() => void handleFeedPost()}
                                sendButtonTitle="Post"
                                recorderSlot={recorderSlot}
                                onFileSelected={handleFeedFileSelected}
                            />
                        )}
                    </div>
                </form>
            )}

            {posts.length === 0 ? (
                <div className="social_ContentEmpty">
                    <p>No posts yet. Follow some profiles or groups to see their posts here.</p>
                </div>
            ) : (
                <Virtuoso
                    ref={virtuosoRef}
                    restoreStateFrom={restoreFeedStateFrom}
                    firstItemIndex={firstItemIndex}
                    className="social_Feed"
                    customScrollParent={scrollParentEl ?? undefined}
                    data={posts}
                    computeItemKey={(_, post) => post.event.getId()!}
                    endReached={handleEndReached}
                    // Higher than Virtuoso's default - Social posts commonly carry images/video
                    // that don't reserve layout space until they load, so during a very fast scroll
                    // Virtuoso can measure an item before its content has actually painted, logging
                    // a "Zero-sized element" warning (generally harmless, but noisy). A bigger
                    // overscan buffer keeps more items pre-rendered ahead of the visible viewport,
                    // giving their media more time to load before Virtuoso needs their real height.
                    overscan={1600}
                    itemContent={(_, { event, room, myLikeEventId, myRepostEventId, replyCount }) => (
                        <div className="social_Feed_item">
                            <SocialEventTile
                                event={event}
                                room={room}
                                isLiked={!!myLikeEventId}
                                isReposted={!!myRepostEventId}
                                replyCount={replyCount}
                                hideRoomName={hasProfileOwner(room)}
                                pillsGeneration={pillsGeneration}
                                onRoomClick={onViewRoom}
                                onViewUser={onViewUser}
                                onOpenUserPanel={onOpenUserPanel}
                                onNavigateToProfile={onNavigateToProfile}
                                onViewThread={handleViewThread}
                                onLike={likeHandlers.get(event.getId()!)}
                                onReply={replyHandlers.get(event.getId()!)}
                            />
                        </div>
                    )}
                    components={{
                        // Mirrors the old sentinel div's own spinner - shown while a loadMore fetch
                        // is in flight, once the user has scrolled to the end of what's in `posts`.
                        Footer: () =>
                            loadingMoreHistory ? (
                                <div className="social_Feed_loadMore">
                                    <Spinner />
                                </div>
                            ) : null,
                    }}
                />
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Groups pane
// ---------------------------------------------------------------------------

function GroupsPane({
    rooms,
    client,
    onViewRoom,
    onRefresh,
}: {
    rooms: Room[];
    client: MatrixClient;
    onViewRoom: (roomId: string) => void;
    onRefresh: () => void;
}): JSX.Element {
    const groups = useMemo(
        () => rooms.filter((r) => isGroupRoom(r) && r.getMyMembership() === KnownMembership.Join),
        [rooms],
    );

    const [query, setQuery] = useState("");
    const filteredGroups = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return groups;
        return groups.filter((r) => r.name.toLowerCase().includes(q));
    }, [groups, query]);

    const handleCreate = useCallback(async () => {
        const roomId = await openCreateGroupDialog(client);
        if (roomId) {
            onRefresh();
            onViewRoom(roomId);
        }
    }, [client, onRefresh, onViewRoom]);

    return (
        <div className="social_Pane">
            <div className="social_Pane_titleRow">
                <button className="social_ActionBtn social_ActionBtn--primary" onClick={handleCreate}>
                    + New Group
                </button>
                <input
                    type="text"
                    className="social_GroupsSearch"
                    placeholder="Search groups…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
            </div>

            {groups.length === 0 ? (
                <div className="social_ContentEmpty">
                    <p>You are not in any groups yet. Create one above or search for groups to join.</p>
                </div>
            ) : filteredGroups.length === 0 ? (
                <div className="social_ContentEmpty">
                    <p>No groups match your search.</p>
                </div>
            ) : (
                <div className="social_GroupGrid">
                    {filteredGroups.map((room) => (
                        <GroupTile key={room.roomId} room={room} client={client} onView={onViewRoom} />
                    ))}
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Profile pane
// ---------------------------------------------------------------------------

/** Haven: which rooms "Use Existing Room" lists, for its tooltip and its empty list. */
const ELIGIBLE_PROFILE_ROOM =
    `A room is eligible only if it has a state event (${MSC4501_PROFILE_USER_ID_KEY}) ` +
    "saying it can be used as your profile.";

function ProfilePane({
    rooms,
    profileRoomId,
    client,
    pillsGeneration,
    onViewRoom,
    onViewUser,
    onOpenUserPanel,
    onOpenRoomPanel,
    openPanelPhase,
    notificationsOpen,
    onToggleNotifications,
    onBarShown,
    onRefresh,
    scrollContainerRef,
    closeThreadToken,
}: {
    rooms: Room[];
    profileRoomId: string | null | undefined;
    client: MatrixClient;
    pillsGeneration: number;
    onViewRoom: (roomId: string) => void;
    onViewUser: (userId: string) => void;
    onOpenUserPanel: (userId: string, room: Room) => void;
    onOpenRoomPanel: (room: Room, phase: RightPanelPhases, state?: Record<string, unknown>) => void;
    /** For the page's bar (SocialRoomBar), as SocialRoomView takes them. */
    openPanelPhase: RightPanelPhases | null;
    notificationsOpen: boolean;
    onToggleNotifications: () => void;
    onBarShown: (shown: boolean) => void;
    onRefresh: () => void;
    scrollContainerRef: React.RefObject<HTMLElement | null>;
    /** Forwarded to SocialRoomView - see its own doc on why this is needed even when profileRoom's
     *  own `key` doesn't change (clicking your own name while already viewing your own profile). */
    closeThreadToken: number;
}): JSX.Element {
    // The profile room is always whatever room org.matrix.msc4501.social.profile_room_id names on
    // the user's own profile (see useProfileRoomLink) - no local guessing while it's still
    // resolving. A user can genuinely have more than one room that locally looks like "their"
    // profile room (own creator, or verified via profile_user_id), with no reliable way to tell
    // which one the real link will resolve to - guessing wrong is worse than a brief wait, so this
    // shows a loading state below instead of a guess.
    const profileRoom = useMemo(() => {
        if (!profileRoomId) return null; // still loading (undefined) or confirmed unlinked (null)
        return rooms.find((r) => r.roomId === profileRoomId) ?? null;
    }, [rooms, profileRoomId]);

    // When the profile already exists go straight to the room view.
    if (profileRoom) {
        return (
            <SocialRoomView
                key={profileRoom.roomId}
                room={profileRoom}
                pillsGeneration={pillsGeneration}
                onViewUser={onViewUser}
                onOpenUserPanel={onOpenUserPanel}
                onOpenRoomPanel={onOpenRoomPanel}
                openPanelPhase={openPanelPhase}
                notificationsOpen={notificationsOpen}
                onToggleNotifications={onToggleNotifications}
                onBarShown={onBarShown}
                onRoomClick={onViewRoom}
                scrollContainerRef={scrollContainerRef}
                closeThreadToken={closeThreadToken}
            />
        );
    }

    // profileRoomId still unresolved - show a neutral loading state rather than falling through to
    // the Create Profile prompt below, which would otherwise flash "you have no profile" for a
    // real profile owner while the real link is still resolving.
    if (profileRoomId === undefined) {
        return (
            <div className="social_Pane">
                <Spinner />
            </div>
        );
    }

    const handleCreateProfile = async (): Promise<void> => {
        const roomId = await openCreateProfileDialog(client);
        if (roomId) {
            onRefresh();
            onViewRoom(roomId);
        }
    };

    // Haven: makes a room already marked as your profile room (its MSC4501 profile_user_id names you)
    // your profile, for one a bridge made for you or one you were using before.
    const handleUseExistingRoom = async (): Promise<void> => {
        const userId = client.getSafeUserId();
        const { finished } = Modal.createDialog(
            RoomPickerModal,
            {
                client,
                title: "Use existing room",
                onlyRooms: (room: Room) => isMarkedProfileRoomOf(room, userId),
                emptyText: `You have no eligible rooms. ${ELIGIBLE_PROFILE_ROOM}`,
                notice: (
                    <>
                        <p>Anyone who looks at your user card will see that this room is your profile.</p>
                        <p>
                            It will also be the main room you post and repost in, so don't pick a room you use for
                            anything else.
                        </p>
                        <p>
                            Only{" "}
                            <Tooltip label={ELIGIBLE_PROFILE_ROOM}>
                                <span className="social_HasTooltip" tabIndex={0}>
                                    eligible
                                </span>
                            </Tooltip>{" "}
                            rooms are listed here.
                        </p>
                    </>
                ),
            },
            "social_RoomPickerModal_wrapper",
        );
        const [roomId] = (await finished) as [string?];
        const room = roomId ? client.getRoom(roomId) : null;
        if (!room) return;
        try {
            await linkExistingProfileRoom(client, room);
        } catch (err) {
            Modal.createDialog(ErrorDialog, {
                title: "Couldn't set your profile",
                description: err instanceof Error ? err.message : "Your server didn't save it.",
            });
            return;
        }
        onRefresh();
        onViewRoom(room.roomId);
    };

    return (
        <div className="social_Pane">
            <h2 className="social_Pane_header">Profile</h2>
            <div className="social_CreateProfilePrompt">
                <p className="social_CreateProfilePrompt_text">
                    You don't have a profile yet. Create one to start posting.
                </p>
                <button
                    className="social_ActionBtn social_ActionBtn--primary social_CreateProfilePrompt_button"
                    onClick={() => void handleCreateProfile()}
                >
                    Create Profile
                </button>
                <button
                    className="social_ActionBtn social_CreateProfilePrompt_secondary"
                    onClick={() => void handleUseExistingRoom()}
                >
                    Use Existing Room
                </button>
            </div>
        </div>
    );
}
