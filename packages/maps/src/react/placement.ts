/** Screen positions, in CSS px from the map's top left corner. */
export interface Size {
  width: number;
  height: number;
}

export interface Position {
  x: number;
  y: number;
}

/** What a popup belongs to: where its middle is, and its top and bottom edge. */
export interface Anchor {
  x: number;
  top: number;
  bottom: number;
}

/** Where on the map a popup may be. */
export interface Room {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Side = 'above' | 'below';

/** Between a popup and its marker, the map's edge, the zoom buttons and the credit. */
export const POPUP_GAP = 8;

/**
 * The map without a gap along its edges, and without the whole column its zoom
 * buttons stand in: a popup that went under them, or over them, would take its
 * close button or theirs away. Nor the lines of the credit, which the basemap's
 * licence wants to be seen.
 */
export function roomIn({ width, height }: Size, { buttonsLeft = width, creditTop = height }: { buttonsLeft?: number; creditTop?: number }): Room {
  return { left: POPUP_GAP, top: POPUP_GAP, right: buttonsLeft - POPUP_GAP, bottom: creditTop - POPUP_GAP };
}

/** The side it is on, unless it only fits on the other. */
export function popupSide(anchor: Anchor, popup: Size, room: Room, now: Side = 'above'): Side {
  const fits = (side: Side) => {
    const { y } = popupPosition(anchor, popup, side);
    // The map ends a move a fraction of a pixel off.
    return y > room.top - 1 && y + popup.height < room.bottom + 1;
  };
  const other = now === 'above' ? 'below' : 'above';
  return !fits(now) && fits(other) ? other : now;
}

/** The popup's top left corner. */
export function popupPosition(anchor: Anchor, popup: Size, side: Side): Position {
  return {
    x: anchor.x - popup.width / 2,
    y: side === 'above' ? anchor.top - POPUP_GAP - popup.height : anchor.bottom + POPUP_GAP,
  };
}

/** How far the map must move, as `map.panBy` takes it, for the whole popup to show; its top left corner if it is too big. */
export function panToShow({ x, y }: Position, popup: Size, room: Room): [number, number] {
  return [overflow(x, popup.width, room.left, room.right), overflow(y, popup.height, room.top, room.bottom)];
}

/** Where the popup is instead while the map has not moved that far, or cannot. */
export function heldIn(position: Position, popup: Size, room: Room): Position {
  const [x, y] = panToShow(position, popup, room);
  return { x: position.x - x, y: position.y - y };
}

function overflow(start: number, length: number, from: number, to: number): number {
  const before = start - from;
  if (before < 0) return before;
  const after = start + length - to;
  return after > 0 ? Math.min(after, before) : 0;
}
