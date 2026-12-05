// @vitest-environment happy-dom
// Haven: whose messages a widget's connection takes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ClientWidgetApi } from "matrix-widget-api";

import { bindWidgetSource } from "./widgetSource";

describe("bindWidgetSource", () => {
    let unbind: (() => void) | undefined;
    afterEach(() => unbind?.());

    const post = (source: unknown): void => {
        window.dispatchEvent(Object.assign(new Event("message"), { data: {}, source }));
    };
    const win = (parent?: object): { parent: object } => {
        const w = {} as { parent: object };
        w.parent = parent ?? w;
        return w;
    };

    it("takes messages from the widget's frame and frames in it only", () => {
        const handleMessage = vi.fn();
        window.addEventListener("message", handleMessage);
        const top = win();
        const frame = win(top);
        const iframe = document.createElement("iframe");
        Object.defineProperty(iframe, "contentWindow", { value: frame });
        unbind = bindWidgetSource({ transport: { handleMessage } } as unknown as ClientWidgetApi, iframe);
        post(win(top)); // another widget
        post(top);
        post(null);
        post(win()); // a popup
        expect(handleMessage).not.toHaveBeenCalled();
        post(frame);
        post(win(frame));
        expect(handleMessage).toHaveBeenCalledTimes(2);
        unbind();
        post(frame);
        expect(handleMessage).toHaveBeenCalledTimes(2);
    });

    it("takes messages from the widget's own frame only when asked to, not frames in it", () => {
        const handleMessage = vi.fn();
        window.addEventListener("message", handleMessage);
        const top = win();
        const frame = win(top);
        const iframe = document.createElement("iframe");
        Object.defineProperty(iframe, "contentWindow", { value: frame });
        unbind = bindWidgetSource({ transport: { handleMessage } } as unknown as ClientWidgetApi, iframe, {
            ownFrameOnly: true,
        });
        post(win(frame)); // something the widget shows in a frame
        post(win(top)); // another widget
        expect(handleMessage).not.toHaveBeenCalled();
        post(frame);
        expect(handleMessage).toHaveBeenCalledTimes(1);
    });

    it("leaves a popped-out widget's messages to its window's store", () => {
        const handleMessage = vi.fn();
        window.addEventListener("message", handleMessage);
        const frame = Object.assign(new EventTarget(), { contentWindow: win() });
        unbind = bindWidgetSource(
            { transport: { handleMessage } } as unknown as ClientWidgetApi,
            frame as unknown as HTMLIFrameElement,
        );
        post(frame.contentWindow);
        expect(handleMessage).not.toHaveBeenCalled();
    });
});
