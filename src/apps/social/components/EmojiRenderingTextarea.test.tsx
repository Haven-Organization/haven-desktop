// @vitest-environment happy-dom
// A post composer's placeholder says who the post goes out as, when it isn't the primary account.
import React from "react";
import { expect, it } from "vitest";
import { render } from "@testing-library/react";

import { EmojiRenderingTextarea } from "./EmojiRenderingTextarea";

it("says who a post goes out as, and follows the account chosen", () => {
    const composer = (postingAs?: string): React.JSX.Element => (
        <EmojiRenderingTextarea placeholder="Write a post…" postingAs={postingAs} value="" readOnly />
    );
    const { container, rerender } = render(composer());
    const textarea = container.querySelector("textarea")!;
    expect(textarea.placeholder).toBe("Write a post…");
    rerender(composer("@other:example.org"));
    expect(textarea.placeholder).toBe("Write a post as @other:example.org…");
    rerender(composer("@third:example.org"));
    expect(textarea.placeholder).toBe("Write a post as @third:example.org…");
    rerender(composer());
    expect(textarea.placeholder).toBe("Write a post…");
});
