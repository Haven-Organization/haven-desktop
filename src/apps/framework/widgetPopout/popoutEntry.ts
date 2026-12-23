/*
 * Haven - entry point of widget_popout.html. See popoutPage.ts.
 */

import { runPopoutPage } from "./popoutPage";
import { answerServiceWorkerUserInfo } from "./serviceWorkerUserInfo";

// Before the page's media loads, so its requests carry the access token straight away.
answerServiceWorkerUserInfo(window);
runPopoutPage(window);
