/*
 * Copyright 2026 Haven
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

// Haven: the emoji picker's skin tone choice reads each emoji's `skins` from emojibase's compact data.
// Upstream's production build strips them with a webpack rule (emojiData.ts's parseEmojiDataWithoutSkins),
// which only shows up in a real build: unit tests read the unparsed data, so every tone silently draws
// the default yellow emoji there while the tests still pass. This checks the build config directly.
describe("emoji skin tone data in the build", () => {
    const webpackConfig = readFileSync(fileURLToPath(new URL("../../webpack.config.ts", import.meta.url)), "utf8");

    it("doesn't strip the skin tone variations from the emoji data", () => {
        expect(webpackConfig).not.toMatch(/import\s*\{[^}]*parseEmojiDataWithoutSkins/);
        expect(webpackConfig).not.toMatch(/parse:\s*parseEmojiDataWithoutSkins/);
    });
});
