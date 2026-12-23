/*
 * Haven - the pop-out page's answer to the service worker, as the app's own page gives it.
 *
 * The service worker adds the access token to media requests (authenticated media). For that it
 * asks the page each request came from for the user and device IDs and homeserver (see
 * askClientForUserIdParams in the service worker), and the app's page answers (WebPlatform). Media
 * moved into a pop-out window loads again from there, and with nothing on this page to answer, every
 * request waited for the service worker to give up asking (5 seconds), then went out without the
 * token. This page answers from the same stored session the app's page uses.
 */

/** Answers the service worker's requests for the signed-in session's IDs. Returns what stops it. */
export function answerServiceWorkerUserInfo(win: Window): () => void {
    const serviceWorker = win.navigator.serviceWorker;
    if (!serviceWorker) return () => {};
    const onMessage = (event: MessageEvent): void => {
        if (event.data?.["type"] !== "userinfo" || !event.data?.["responseKey"]) return;
        try {
            const storage = win.localStorage;
            event.source?.postMessage({
                responseKey: event.data["responseKey"],
                userId: storage.getItem("mx_user_id"),
                deviceId: storage.getItem("mx_device_id"),
                homeserver: storage.getItem("mx_hs_url"),
            });
        } catch (e) {
            console.error("Error responding to service worker: ", e);
        }
    };
    serviceWorker.addEventListener("message", onMessage);
    // Messages sent to this page are only delivered once it says it's ready for them.
    serviceWorker.startMessages?.();
    return () => serviceWorker.removeEventListener("message", onMessage);
}
