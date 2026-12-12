/*
 * Copyright 2026 Element Creations Ltd.
 * Copyright 2023 The Matrix.org Foundation C.I.C.
 *
 * SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
 * Please see LICENSE files in the repository root for full details.
 */

import React from "react";
import { DATA_BY_CATEGORY } from "@matrix-org/emojibase-bindings";
import userEvent from "@testing-library/user-event";
import { render, waitFor, screen } from "@test-utils";
import { describe, expect, it, vi } from "vitest";

import { EmojiPicker, filterEmojis, type Category } from "./EmojiPicker";
import { type PickerEmoji } from "./Emoji";
import styles from "./EmojiPicker.module.css";

describe("EmojiPicker", function () {
    // Recent emojis as they would be provided by the app, most used first
    const RECENT_EMOJIS = ["😀", "🎉", "❤️"];

    // Helper to get the currently active emoji's text content from the grid
    const getActiveEmojiText = (container: HTMLElement): string =>
        container.querySelector('[role="gridcell"] [tabindex="0"]')?.textContent || "";

    it("should disable the recent category when no recent emojis", () => {
        render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} />);

        const recentTab = screen.getByRole("tab", { name: "🕒" });
        expect(recentTab).toBeDisabled();
    });

    it("should select the people category by default when no recent emojis", async () => {
        render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} />);

        // The selected category tracks the virtualized list's own reported visible range, which
        // is set asynchronously (after the initial render) rather than being available immediately.
        const peopleTab = screen.getByRole("tab", { name: "😀" });
        await waitFor(() => expect(peopleTab).toHaveAttribute("aria-selected", "true"));
    });

    it("should enable and select the recent category when recent emojis are supplied", () => {
        render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} recentEmojis={RECENT_EMOJIS} />);

        const recentTab = screen.getByRole("tab", { name: "🕒" });
        expect(recentTab).toBeEnabled();
        expect(recentTab).toHaveAttribute("aria-selected", "true");
    });

    it("should record recent emoji when onChoose does not return false", async () => {
        const onChoose = vi.fn(() => true);
        const onRecordRecent = vi.fn();
        const { container } = render(
            <EmojiPicker onChoose={onChoose} onFinished={vi.fn()} onRecordRecent={onRecordRecent} />,
        );

        await waitFor(() => {
            expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
        });

        await userEvent.click(container.querySelector('[role="gridcell"] [role="button"]')!);
        expect(onChoose).toHaveBeenCalledWith("😀", expect.objectContaining({ unicode: "😀" }));
        expect(onRecordRecent).toHaveBeenCalledWith("😀");
    });

    it("should not record recent emoji when onChoose returns false", async () => {
        const onRecordRecent = vi.fn();
        const { container } = render(
            <EmojiPicker onChoose={() => false} onFinished={vi.fn()} onRecordRecent={onRecordRecent} />,
        );

        await waitFor(() => {
            expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
        });

        await userEvent.click(container.querySelector('[role="gridcell"] [role="button"]')!);
        expect(onRecordRecent).not.toHaveBeenCalled();
    });

    it("should not mangle default order after filtering", async () => {
        const { container } = render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} />);

        // Extract the list of emoji currently visible in the grid
        const getVisibleEmojis = (): string[] =>
            Array.from(container.querySelectorAll('[role="gridcell"]')).map((cell) => cell.textContent || "");

        await waitFor(() => {
            expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
        });

        // Wait for the virtualized rows to settle (out-of-view categories drop
        // their transient initial rows once measured) before capturing.
        const beforeEmojis = getVisibleEmojis();

        const input = container.querySelector("input")!;

        // Apply a filter and assert that the visible emoji have changed
        await userEvent.type(input, "test");
        await waitFor(() => expect(getVisibleEmojis()).not.toEqual(beforeEmojis));

        // There may be different numbers of emoji before after since virtuoso may
        // end up rendering more or fewer off screen. Chop any excess off so that it's
        // just the *order* we're comparing.
        await userEvent.clear(input);
        await waitFor(() => {
            const afterEmojis = getVisibleEmojis();
            const length = Math.min(beforeEmojis.length, afterEmojis.length);
            expect(afterEmojis.slice(0, length)).toEqual(beforeEmojis.slice(0, length));
        });
    });

    it("should keep the filter applied when recentEmojis prop is changed", async () => {
        const { container, rerender } = render(
            <EmojiPicker onChoose={() => false} onFinished={vi.fn()} recentEmojis={[...RECENT_EMOJIS]} />,
        );

        const getVisibleEmojis = (): string[] =>
            Array.from(container.querySelectorAll('[role="gridcell"]')).map((cell) => cell.textContent || "");

        const input = container.querySelector("input")!;
        await userEvent.type(input, "wave");
        await waitFor(() => expect(getVisibleEmojis()).toContain("👋"));
        const filtered = getVisibleEmojis();

        // add another recently used emoji but it doesn't match the filter, so it should not change what's visible.
        rerender(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} recentEmojis={["🦡", ...RECENT_EMOJIS]} />);

        expect(input).toHaveValue("wave");
        expect(getVisibleEmojis()).toEqual(filtered);
    });

    it("sort emojis by shortcode and size", function () {
        const sorted = filterEmojis(DATA_BY_CATEGORY.people, "heart");

        expect(sorted[0].shortcodes[0]).toEqual("heart");
        expect(sorted[1].shortcodes[0]).toEqual("heartbeat");
    });

    it("should allow keyboard navigation using arrow keys", async () => {
        const onChoose = vi.fn();
        const onFinished = vi.fn();
        const { container } = render(<EmojiPicker onChoose={onChoose} onFinished={onFinished} />);

        const input = container.querySelector("input")!;
        await waitFor(() => expect(input).toHaveFocus());

        function getEmoji(): string {
            return getActiveEmojiText(container);
        }

        await waitFor(() => expect(getEmoji()).toEqual("😀"));
        // First arrow key press shows highlight without navigating
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("😀");
        // Subsequent arrow keys navigate
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("🙂");
        await userEvent.keyboard("[ArrowUp]");
        expect(getEmoji()).toEqual("😀");
        await userEvent.keyboard("Flag");
        await waitFor(() => expect(getEmoji()).not.toEqual("😀"));
        await userEvent.keyboard("[ArrowRight]");
        await userEvent.keyboard("[ArrowRight]");
        expect(getEmoji()).toEqual("📫️");
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("🇦🇨");
        await userEvent.keyboard("[ArrowLeft]");
        expect(getEmoji()).toEqual("📭️");
        await userEvent.keyboard("[ArrowUp]");
        expect(getEmoji()).toEqual("⛳️");
        await userEvent.keyboard("[ArrowRight]");
        expect(getEmoji()).toEqual("📫️");
        await userEvent.keyboard("[Enter]");

        expect(onChoose).toHaveBeenCalledWith("📫️", expect.objectContaining({ unicode: "📫️" }));
        expect(onFinished).toHaveBeenCalled();
    });

    it("should move actual focus when navigating between emojis after Tab", async () => {
        const onChoose = vi.fn();
        const onFinished = vi.fn();
        const { container } = render(<EmojiPicker onChoose={onChoose} onFinished={onFinished} />);

        const input = container.querySelector("input")!;
        await waitFor(() => expect(input).toHaveFocus());

        // Wait for emojis to render
        await waitFor(() => {
            expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
        });

        function getEmoji(): string {
            return document.activeElement?.textContent || "";
        }

        function getVirtuallyFocusedEmoji(): string {
            return getActiveEmojiText(container);
        }

        // Initially, arrow keys use virtual focus (aria-activedescendant)
        // The first emoji is virtually focused by default
        expect(input).toHaveFocus();
        expect(getVirtuallyFocusedEmoji()).toEqual("😀");
        expect(getEmoji()).toEqual(""); // No actual emoji has focus

        // First arrow key press shows highlight without navigating
        await userEvent.keyboard("[ArrowDown]");
        expect(input).toHaveFocus(); // Input still has focus
        expect(getVirtuallyFocusedEmoji()).toEqual("😀"); // Virtual focus stayed on first emoji
        expect(getEmoji()).toEqual(""); // No actual emoji has focus

        // Second arrow key press navigates
        await userEvent.keyboard("[ArrowDown]");
        expect(input).toHaveFocus(); // Input still has focus
        expect(getVirtuallyFocusedEmoji()).toEqual("🙂"); // Virtual focus moved
        expect(getEmoji()).toEqual(""); // No actual emoji has focus

        // Tab to move actual focus to the emoji
        await userEvent.keyboard("[Tab]");
        expect(input).not.toHaveFocus();
        expect(getEmoji()).toEqual("🙂"); // Now emoji has actual focus

        // Arrow keys now move actual DOM focus between emojis
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("🤩"); // Actual focus moved down one row
        expect(input).not.toHaveFocus();

        await userEvent.keyboard("[ArrowUp]");
        expect(getEmoji()).toEqual("🙂"); // Actual focus moved back up
        expect(input).not.toHaveFocus();

        await userEvent.keyboard("[ArrowRight]");
        expect(getEmoji()).toEqual("🙃"); // Actual focus moved right
        expect(input).not.toHaveFocus();
    });

    it("should not select emoji on Enter press before highlight is shown", async () => {
        const onChoose = vi.fn();
        const onFinished = vi.fn();
        const { container } = render(<EmojiPicker onChoose={onChoose} onFinished={onFinished} />);

        const input = container.querySelector("input")!;
        await waitFor(() => expect(input).toHaveFocus());

        // Wait for emojis to render
        await waitFor(() => {
            expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
        });

        // Press Enter immediately without interacting with arrow keys or search
        await userEvent.keyboard("[Enter]");

        // onChoose and onFinished should not be called
        expect(onChoose).not.toHaveBeenCalled();
        expect(onFinished).not.toHaveBeenCalled();

        // Now press arrow key to show highlight
        await userEvent.keyboard("[ArrowDown]");

        // Press Enter again - now it should work
        await userEvent.keyboard("[Enter]");

        // onChoose and onFinished should be called
        expect(onChoose).toHaveBeenCalledWith("😀", expect.objectContaining({ unicode: "😀" }));
        expect(onFinished).toHaveBeenCalled();
    });

    // Haven: regression tests for a real bug in a caller with onFreeformEnter (e.g.
    // ReactionPicker's "React with '<text>'" link) - a prior fix made Enter always prefer
    // freeform over a real search match whenever the search box had any text in it at all,
    // rather than only when the search genuinely had nothing to select. Corrected behavior: Enter
    // selects a highlighted result when one exists, only falling back to freeform when the search
    // has none; Ctrl+Enter always forces freeform regardless of results.
    describe("onFreeformEnter", () => {
        it("selects the highlighted emoji on Enter when the search has results", async () => {
            const onChoose = vi.fn();
            const onFreeformEnter = vi.fn();
            const { container } = render(
                <EmojiPicker onChoose={onChoose} onFinished={vi.fn()} onFreeformEnter={onFreeformEnter} />,
            );

            const input = container.querySelector("input")!;
            await waitFor(() => expect(input).toHaveFocus());

            await userEvent.type(input, "grinning");
            await waitFor(() => {
                expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
            });

            await userEvent.keyboard("[Enter]");

            expect(onChoose).toHaveBeenCalled();
            expect(onFreeformEnter).not.toHaveBeenCalled();
        });

        it("calls onFreeformEnter on Enter when the search has no results", async () => {
            const onChoose = vi.fn();
            const onFreeformEnter = vi.fn();
            const { container } = render(
                <EmojiPicker onChoose={onChoose} onFinished={vi.fn()} onFreeformEnter={onFreeformEnter} />,
            );

            const input = container.querySelector("input")!;
            await waitFor(() => expect(input).toHaveFocus());

            await userEvent.type(input, "zzznomatchzzz");
            await userEvent.keyboard("[Enter]");

            expect(onFreeformEnter).toHaveBeenCalled();
            expect(onChoose).not.toHaveBeenCalled();
        });

        it("does not activate an empty-state 'Create New Pack' link on Enter, even though it defaults to tabindex 0", async () => {
            const onChoose = vi.fn();
            const onFreeformEnter = vi.fn();
            const onCreatePack = vi.fn();
            const { container } = render(
                <EmojiPicker
                    onChoose={onChoose}
                    onFinished={vi.fn()}
                    onFreeformEnter={onFreeformEnter}
                    extraCategories={[{ id: "pack:room", emoji: "📦", name: "Room Pack", isEmptyState: true }]}
                    dataByExtraCategory={{}}
                    renderEmptyStateCategory={() => (
                        // Mirrors AccessibleButton's own default tabIndex={0} - the actual root cause.
                        <button tabIndex={0} onClick={onCreatePack}>
                            Create New Pack
                        </button>
                    )}
                />,
            );

            const input = container.querySelector("input")!;
            await waitFor(() => expect(input).toHaveFocus());

            await userEvent.type(input, "zzznomatchzzz");
            await userEvent.keyboard("[Enter]");

            expect(onFreeformEnter).toHaveBeenCalled();
            expect(onCreatePack).not.toHaveBeenCalled();
            expect(onChoose).not.toHaveBeenCalled();
        });

        it("Ctrl+Enter always calls onFreeformEnter, even when the search has results", async () => {
            const onChoose = vi.fn();
            const onFreeformEnter = vi.fn();
            const { container } = render(
                <EmojiPicker onChoose={onChoose} onFinished={vi.fn()} onFreeformEnter={onFreeformEnter} />,
            );

            const input = container.querySelector("input")!;
            await waitFor(() => expect(input).toHaveFocus());

            await userEvent.type(input, "grinning");
            await waitFor(() => {
                expect(container.querySelector('[role="gridcell"]')).toBeInTheDocument();
            });

            await userEvent.keyboard("{Control>}[Enter]{/Control}");

            expect(onFreeformEnter).toHaveBeenCalled();
            expect(onChoose).not.toHaveBeenCalled();
        });
    });

    it("should reset to first emoji when filter is cleared after navigation", async () => {
        const onChoose = vi.fn();
        const onFinished = vi.fn();
        const { container } = render(<EmojiPicker onChoose={onChoose} onFinished={onFinished} />);

        const input = container.querySelector("input")!;
        await waitFor(() => expect(input).toHaveFocus());

        function getEmoji(): string {
            return getActiveEmojiText(container);
        }

        // Initially on first emoji
        await waitFor(() => expect(getEmoji()).toEqual("😀"));

        // Show highlight with first arrow press
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("😀");

        // Navigate to a different emoji
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("🙂");
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("🤩");

        // Type a search query to filter emojis (this sets showHighlight=true)
        await userEvent.type(input, "think");
        await waitFor(() => {
            // After filtering, we should be on the "thinking" emoji
            expect(getEmoji()).toEqual("🤔");
        });

        // Clear the search filter
        await userEvent.clear(input);

        // After clearing, showHighlight is false, so the highlight is hidden
        // The activeNode might still be on 🤔, but we can't see it

        // Press arrow key - this should reset to first emoji AND show highlight
        await userEvent.keyboard("[ArrowDown]");
        await waitFor(() => {
            expect(getEmoji()).toEqual("😀"); // Should now be on first emoji with highlight shown
        });

        // Next arrow key should navigate from first emoji
        await userEvent.keyboard("[ArrowDown]");
        expect(getEmoji()).toEqual("🙂");
    });

    it("should point aria-activedescendant at the active emoji while searching", async () => {
        const { container } = render(<EmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} />);

        const input = container.querySelector("input")!;
        await waitFor(() => expect(input).toHaveFocus());

        function getActiveEmoji(): HTMLElement {
            return container.querySelector<HTMLElement>('[role="gridcell"] [tabindex="0"]')!;
        }

        // With no query, the input must not claim an active descendant: doing so makes
        // screen readers read out the first emoji merely on focusing the input.
        await waitFor(() => expect(getActiveEmoji()).toBeInTheDocument());
        expect(input).not.toHaveAttribute("aria-activedescendant");

        // Once there's a query, the active emoji must be identified to screen readers,
        // which requires the emoji cells to have IDs for aria-activedescendant to target.
        await userEvent.type(input, "te");
        await waitFor(() => expect(getActiveEmoji().textContent).toEqual("🧑‍🏫"));

        const activeId = getActiveEmoji().id;
        expect(activeId).not.toEqual("");
        expect(input).toHaveAttribute("aria-activedescendant", activeId);
        expect(container.querySelectorAll(`[id="${activeId}"]`)).toHaveLength(1);

        // ...and it must follow the selection as the query changes
        await userEvent.type(input, "s");
        await waitFor(() => expect(getActiveEmoji().textContent).toEqual("🧪"));
        expect(input).toHaveAttribute("aria-activedescendant", getActiveEmoji().id);
        expect(getActiveEmoji().id).not.toEqual(activeId);
    });

    describe("Category keyboard selection", () => {
        it("check tabindex for the first category when no recent emojis", async () => {
            const { container } = render(<EmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} />);

            await waitFor(() => {
                expect(container.querySelector('[data-category-id="people"]')).toBeInTheDocument();
            });

            // People category should have tabindex="0"
            const peopleTab = container.querySelector('[title*="Smileys"]');
            expect(peopleTab).toHaveAttribute("tabindex", "0");
            expect(peopleTab).toHaveAttribute("aria-selected", "true");

            // Other categories should have tabindex="-1"
            const natureTab = container.querySelector('[title*="Animals"]');
            expect(natureTab).toHaveAttribute("tabindex", "-1");
        });

        it("check tabindex for recent category when recent emojis exist", async () => {
            const { container } = render(
                <EmojiPicker recentEmojis={RECENT_EMOJIS.slice(0, 2)} onChoose={vi.fn()} onFinished={vi.fn()} />,
            );

            await waitFor(() => {
                expect(container.querySelector('[data-category-id="recent"]')).toBeInTheDocument();
            });

            // Recent category should have tabindex="0"
            const recentTab = container.querySelector('[title*="Frequently"]');
            expect(recentTab).toHaveAttribute("tabindex", "0");
            expect(recentTab).toHaveAttribute("aria-selected", "true");

            // People category should have tabindex="-1"
            const peopleTab = container.querySelector('[title*="Smileys"]');
            expect(peopleTab).toHaveAttribute("tabindex", "-1");
        });

        it("should update table position when clicking on a different category tab", async () => {
            const { container } = render(<EmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} />);

            await waitFor(() => {
                expect(container.querySelector('[data-category-id="people"]')).toBeInTheDocument();
            });

            // Initially, people category should be visible
            const peopleTab = container.querySelector('[title*="Smileys"]')!;
            expect(peopleTab).toHaveAttribute("tabindex", "0");

            // Click on nature category tab
            const natureTab = container.querySelector('[title*="Animals"]')!;
            await userEvent.click(natureTab);

            // Wait for scroll and visibility update
            await waitFor(() => {
                const natureCategory = container.querySelector('[data-category-id="nature"]');
                expect(natureCategory).toBeInTheDocument();
            });
        });

        it("should navigate between category tabs using arrow keys", async () => {
            const { container } = render(<EmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} />);

            await waitFor(() => {
                expect(container.querySelector('[data-category-id="people"]')).toBeInTheDocument();
            });

            // Focus on the category header
            const peopleTab = container.querySelector<HTMLButtonElement>('[title*="Smileys"]')!;
            peopleTab.focus();
            expect(peopleTab).toHaveFocus();

            // Press ArrowRight to move to next category
            await userEvent.keyboard("[ArrowRight]");

            // Should focus on next enabled category and trigger scroll
            await waitFor(() => {
                // Verify focus moved away from people tab
                expect(peopleTab).not.toHaveFocus();

                // Verify some other category tab now has focus
                const focusedTab = document.activeElement;
                expect(focusedTab?.getAttribute("role")).toBe("tab");
                expect(focusedTab).not.toBe(peopleTab);
            });
        });

        it("should navigate to first/last category using Home/End keys", async () => {
            const { container } = render(<EmojiPicker onChoose={vi.fn()} onFinished={vi.fn()} />);

            await waitFor(() => {
                expect(container.querySelector('[data-category-id="people"]')).toBeInTheDocument();
            });

            // Focus on the category header
            const peopleTab = container.querySelector<HTMLButtonElement>('[title*="Smileys"]')!;
            peopleTab.focus();

            // Press End to jump to last category
            await userEvent.keyboard("[End]");

            await waitFor(() => {
                const flagsTab = container.querySelector('[title*="Flags"]')!;
                expect(flagsTab).toHaveFocus();
            });

            // Press Home to jump to first category
            await userEvent.keyboard("[Home]");

            await waitFor(() => {
                expect(peopleTab).toHaveFocus();
            });
        });
    });

    // Haven: coverage for the Haven-added prop surface (image packs, sticker mode, the settings
    // button, the stock/rail layout toggle, and empty-state categories) - none of this had a
    // regression test before, despite being the actual custom logic layered onto this
    // (otherwise-upstream) component.
    describe("Haven custom picker features", () => {
        const makePackEmoji = (id: string, imageUrl: string): PickerEmoji =>
            ({
                unicode: id,
                label: id,
                shortcodes: [id],
                hexcode: `pack-${id}`,
                imageUrl,
            }) as PickerEmoji;

        describe("extraCategories", () => {
            const packCategory: Category = { id: "pack:room", emoji: "📦", name: "My Pack" };

            it("splices extra categories in after Frequently Used and before the stock categories", () => {
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        extraCategories={[packCategory]}
                        dataByExtraCategory={{ "pack:room": [makePackEmoji(":cat:", "https://example.org/cat.png")] }}
                    />,
                );

                const titles = Array.from(container.querySelectorAll('nav[role="tablist"] > button')).map((tab) =>
                    tab.getAttribute("title"),
                );
                expect(titles.indexOf("My Pack")).toBeGreaterThan(titles.indexOf("Frequently Used"));
                expect(titles.indexOf("My Pack")).toBeLessThan(titles.indexOf("Smileys & People"));
            });

            it("renders an extra category's items as images rather than unicode glyphs", async () => {
                const packEmoji = makePackEmoji(":cat:", "https://example.org/cat.png");
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        extraCategories={[packCategory]}
                        dataByExtraCategory={{ "pack:room": [packEmoji] }}
                    />,
                );

                const img = await waitFor(() => {
                    const el = container.querySelector<HTMLImageElement>('img[alt=":cat:"]');
                    expect(el).toBeInTheDocument();
                    return el!;
                });
                expect(img).toHaveAttribute("src", "https://example.org/cat.png");
            });

            it("calls onChoose with the full pack emoji when an extra-category item is picked", async () => {
                const onChoose = vi.fn(() => false);
                const packEmoji = makePackEmoji(":cat:", "https://example.org/cat.png");
                const { container } = render(
                    <EmojiPicker
                        onChoose={onChoose}
                        onFinished={vi.fn()}
                        extraCategories={[packCategory]}
                        dataByExtraCategory={{ "pack:room": [packEmoji] }}
                    />,
                );

                const img = await waitFor(() => {
                    const el = container.querySelector<HTMLImageElement>('img[alt=":cat:"]');
                    expect(el).toBeInTheDocument();
                    return el!;
                });
                await userEvent.click(img.closest('[role="button"]')!);
                expect(onChoose).toHaveBeenCalledWith(
                    ":cat:",
                    expect.objectContaining({ imageUrl: "https://example.org/cat.png" }),
                );
            });
        });

        describe("sticker mode", () => {
            it("shows only stickerCategories, ignoring extraCategories and the stock unicode categories", () => {
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        mode="sticker"
                        stickerCategories={[{ id: "pack:stickers", emoji: "🎨", name: "Stickers Pack" }]}
                        dataByStickerCategory={{
                            "pack:stickers": [makePackEmoji(":s1:", "https://example.org/s1.png")],
                        }}
                        extraCategories={[{ id: "pack:ignored", emoji: "📦", name: "Ignored Pack" }]}
                        dataByExtraCategory={{ "pack:ignored": [makePackEmoji(":s2:", "https://example.org/s2.png")] }}
                    />,
                );

                const titles = Array.from(container.querySelectorAll('nav[role="tablist"] > button')).map((tab) =>
                    tab.getAttribute("title"),
                );
                expect(titles).toEqual(["Stickers Pack"]);
            });

            it("renders sticker items as images and picks them via onChoose", async () => {
                const onChoose = vi.fn(() => false);
                const { container } = render(
                    <EmojiPicker
                        onChoose={onChoose}
                        onFinished={vi.fn()}
                        mode="sticker"
                        stickerCategories={[{ id: "pack:stickers", emoji: "🎨", name: "Stickers Pack" }]}
                        dataByStickerCategory={{
                            "pack:stickers": [makePackEmoji(":s1:", "https://example.org/s1.png")],
                        }}
                    />,
                );

                const img = await waitFor(() => {
                    const el = container.querySelector<HTMLImageElement>('img[alt=":s1:"]');
                    expect(el).toBeInTheDocument();
                    return el!;
                });
                await userEvent.click(img.closest('[role="button"]')!);
                expect(onChoose).toHaveBeenCalledWith(
                    ":s1:",
                    expect.objectContaining({ imageUrl: "https://example.org/s1.png" }),
                );
            });
        });

        describe("sticker preview shelf", () => {
            it("names the hovered sticker in a shelf at the bottom", async () => {
                const sticker = { ...makePackEmoji(":s1:", "https://example.org/s1.png"), label: "A happy cat" };
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        mode="sticker"
                        stickerCategories={[{ id: "pack:stickers", emoji: "🎨", name: "Stickers Pack" }]}
                        dataByStickerCategory={{ "pack:stickers": [sticker] }}
                    />,
                );

                const img = await waitFor(() => {
                    const el = container.querySelector<HTMLImageElement>('img[alt="A happy cat"]');
                    expect(el).toBeInTheDocument();
                    return el!;
                });
                expect(container.querySelector(`.${styles.previewFooter}`)).not.toBeInTheDocument();
                await userEvent.hover(img.closest('[role="button"]')!);
                expect(container.querySelector(`.${styles.previewName}`)?.textContent).toBe("A happy cat");
            });
        });

        describe("frequently used images", () => {
            it("adds a Frequently Used section to the sticker picker once a sticker has been used", async () => {
                const sticker = { ...makePackEmoji(":s1:", "https://example.org/s1.png"), label: "A happy cat" };
                const props = {
                    onChoose: () => true,
                    onFinished: vi.fn(),
                    mode: "sticker" as const,
                    stickerCategories: [{ id: "pack:stickers", emoji: "🎨", name: "Stickers Pack" }],
                    dataByStickerCategory: { "pack:stickers": [sticker] },
                };
                const { container, rerender } = render(<EmojiPicker {...props} />);
                await waitFor(() =>
                    expect(container.querySelector('[data-category-id="pack:stickers"]')).not.toBeNull(),
                );
                expect(container.querySelector('[data-category-id="recent"]')).toBeNull();

                rerender(<EmojiPicker {...props} recentEmojis={[sticker]} />);
                await waitFor(() => expect(container.querySelector('[data-category-id="recent"]')).not.toBeNull());
                const headers = [...container.querySelectorAll("[data-category-id]")].map((el) =>
                    el.getAttribute("data-category-id"),
                );
                expect(headers[0]).toBe("recent");
            });

            it("records a chosen image with onRecordRecentImage, not onRecordRecent", async () => {
                const sticker = { ...makePackEmoji(":s1:", "https://example.org/s1.png"), label: "A happy cat" };
                const onRecordRecent = vi.fn();
                const onRecordRecentImage = vi.fn();
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => true}
                        onFinished={vi.fn()}
                        mode="sticker"
                        stickerCategories={[{ id: "pack:stickers", emoji: "🎨", name: "Stickers Pack" }]}
                        dataByStickerCategory={{ "pack:stickers": [sticker] }}
                        onRecordRecent={onRecordRecent}
                        onRecordRecentImage={onRecordRecentImage}
                    />,
                );
                const img = await waitFor(() => {
                    const el = container.querySelector<HTMLImageElement>('img[alt="A happy cat"]');
                    expect(el).toBeInTheDocument();
                    return el!;
                });
                await userEvent.click(img.closest('[role="button"]')!);
                expect(onRecordRecentImage).toHaveBeenCalledWith(sticker);
                expect(onRecordRecent).not.toHaveBeenCalled();
            });
        });

        describe("pack headers", () => {
            it("shows the header icon with its tooltip, and makes the name a link when onNameClick is set", async () => {
                const onNameClick = vi.fn();
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        mode="sticker"
                        stickerCategories={[
                            {
                                id: "pack:stickers",
                                emoji: "🎨",
                                name: "Stickers Pack",
                                headerIcon: <span data-testid="room-avatar" />,
                                headerIconTitle: "Cat Room",
                                onNameClick,
                            },
                        ]}
                        dataByStickerCategory={{
                            "pack:stickers": [makePackEmoji(":s1:", "https://example.org/s1.png")],
                        }}
                    />,
                );

                const icon = await screen.findByTestId("room-avatar");
                expect(icon.parentElement).toHaveAttribute("title", "Cat Room");
                const heading = container.querySelector(`.${styles.categoryLabel}`)!;
                await userEvent.click(heading.querySelector("button")!);
                expect(onNameClick).toHaveBeenCalled();
            });
        });

        describe("rail groups", () => {
            const grouped = (id: string, name: string, group?: string): Category => ({
                id,
                emoji: "📦",
                name,
                railGroup: group ? { id: group, name: `Room ${group}` } : undefined,
            });

            it("gives neighbouring categories in one group a single rail button that scrolls to the first", () => {
                const categories = [
                    grouped("pack:a1", "A1", "a"),
                    grouped("pack:a2", "A2", "a"),
                    grouped("pack:b", "B"),
                ];
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        mode="sticker"
                        stickerCategories={categories}
                        dataByStickerCategory={{
                            "pack:a1": [makePackEmoji(":a1:", "https://example.org/a1.png")],
                            "pack:a2": [makePackEmoji(":a2:", "https://example.org/a2.png")],
                            "pack:b": [makePackEmoji(":b:", "https://example.org/b.png")],
                        }}
                    />,
                );

                const titles = Array.from(container.querySelectorAll('nav[role="tablist"] > button')).map((tab) =>
                    tab.getAttribute("title"),
                );
                expect(titles).toEqual(["Room a", "B"]);
            });
        });

        describe("onOpenSettings", () => {
            it("renders a settings tab and calls onOpenSettings when clicked", async () => {
                const onOpenSettings = vi.fn();
                const { container } = render(
                    <EmojiPicker onChoose={() => false} onFinished={vi.fn()} onOpenSettings={onOpenSettings} />,
                );

                const settingsTab = container.querySelector('[title="Open settings"]');
                expect(settingsTab).toBeInTheDocument();
                await userEvent.click(settingsTab!);
                expect(onOpenSettings).toHaveBeenCalled();
            });

            it("renders no settings button when onOpenSettings is omitted", () => {
                const { container } = render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} />);
                expect(container.querySelector('[title="Open settings"]')).not.toBeInTheDocument();
            });
        });

        describe("stockLayout", () => {
            it("applies the stock horizontal-tab-bar layout classes when set", () => {
                const { container } = render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} stockLayout />);

                const section = container.querySelector("section")!;
                expect(section.className).toContain(styles.pickerStock);
                const nav = container.querySelector('nav[role="tablist"]')!;
                expect(nav.className).toContain(styles.headerStock);
            });

            it("uses the vertical-rail layout by default (no stock classes)", () => {
                const { container } = render(<EmojiPicker onChoose={() => false} onFinished={vi.fn()} />);

                const section = container.querySelector("section")!;
                expect(section.className).not.toContain(styles.pickerStock);
            });
        });

        describe("renderEmptyStateCategory / isEmptyState", () => {
            it("renders the caller's empty-state content in place of a grid for an isEmptyState category", async () => {
                render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        extraCategories={[{ id: "pack:empty", emoji: "📦", name: "Empty Pack", isEmptyState: true }]}
                        dataByExtraCategory={{}}
                        renderEmptyStateCategory={(category) => (
                            <div data-testid="empty-state">{category.name} is empty</div>
                        )}
                    />,
                );

                await waitFor(() => expect(screen.getByTestId("empty-state")).toBeInTheDocument());
                expect(screen.getByTestId("empty-state")).toHaveTextContent("Empty Pack is empty");
            });

            it("still shows the category's tab even though it has no real items", () => {
                const { container } = render(
                    <EmojiPicker
                        onChoose={() => false}
                        onFinished={vi.fn()}
                        extraCategories={[{ id: "pack:empty", emoji: "📦", name: "Empty Pack", isEmptyState: true }]}
                        dataByExtraCategory={{}}
                        renderEmptyStateCategory={() => <div />}
                    />,
                );

                const emptyTab = container.querySelector('[title="Empty Pack"]');
                expect(emptyTab).toBeInTheDocument();
                expect(emptyTab).toBeEnabled();
            });
        });
    });
});
