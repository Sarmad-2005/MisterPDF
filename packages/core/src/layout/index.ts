/**
 * Where something goes on a page — FR-107 to FR-110.
 *
 * Shared between the interface tier, which previews a placement, and the tool tier, which
 * applies it. See `placement.ts` for why it is here rather than in either of them.
 */

export type {
  ContentSize,
  FractionalBox,
  OverlayAnchor,
  OverlayPlacement,
  PageBox,
} from './placement.js';
export {
  anchorFractionsOf,
  anchoredOrigin,
  boxWithin,
  checkFractionalBox,
  checkOverlayPlacement,
  OVERLAY_ANCHORS,
  WHOLE_PAGE,
} from './placement.js';

export type { TokenName, TokenValues } from './tokens.js';
export { expandTokens, TOKEN_NAMES } from './tokens.js';
