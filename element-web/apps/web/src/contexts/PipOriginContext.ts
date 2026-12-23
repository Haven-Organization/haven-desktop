/*
Copyright 2026 Haven

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { createContext } from "react";

import { type PipOrigin } from "../stores/MediaPipStore";

/**
 * Haven: the message the media inside it belongs to, so the picture-in-picture player it's handed to
 * can go back to it (see MediaPipButtons and useAutoPipVideo). Set around a message's body.
 */
export const PipOriginContext = createContext<PipOrigin | undefined>(undefined);
