// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { act, renderHook } from "test-utils-rtl";
import { stubClient } from "test-utils";

import { usePendingAttachment } from "./postAttachment";
import { type StagedSticker } from "./stagedSticker";

const sticker: StagedSticker = { kind: "sticker", url: "mxc://example.org/cat", info: {}, name: "A cat" };

describe("usePendingAttachment", () => {
    it("holds one thing: a sticker replaces a file, and a file a sticker", () => {
        const createObjectURL = vi.fn(() => "blob:preview");
        const revokeObjectURL = vi.fn();
        Object.assign(URL, { createObjectURL, revokeObjectURL });
        stubClient();
        const file = new File(["x"], "x.png", { type: "image/png" });
        const { result } = renderHook(() => usePendingAttachment());

        act(() => result.current.setFile(file));
        expect(result.current.attachment).toEqual({ file, previewUrl: "blob:preview" });

        act(() => result.current.setFile(sticker));
        expect(result.current.attachment?.file).toBe(sticker);
        expect(result.current.attachment?.previewUrl).toContain("example.org/cat");
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:preview");

        // A sticker's preview isn't an object URL, so there's nothing to let go of.
        revokeObjectURL.mockClear();
        act(() => result.current.setFile(file));
        expect(result.current.attachment?.file).toBe(file);
        expect(revokeObjectURL).not.toHaveBeenCalled();
    });
});
