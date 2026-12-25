/** Screen positions, in CSS px from the map's top left corner. */
export interface Size {
  width: number;
  height: number;
}

/** What a popup belongs to: where its middle is, and its top and bottom edge. */
export interface Anchor {
  x: number;
  top: number;
  bottom: number;
}

/** Between a popup and its marker, and between a popup and the map's edge. */
export const POPUP_GAP = 8;

/** Above the marker, unless it only fits below. */
export function popupSide(anchor: Anchor, popup: Size, view: Size): 'above' | 'below' {
  const needed = popup.height + 2 * POPUP_GAP;
  return anchor.top >= needed || view.height - anchor.bottom < needed ? 'above' : 'below';
}

/** The popup's top left corner. */
export function popupPosition(anchor: Anchor, popup: Size, side: 'above' | 'below'): { x: number; y: number } {
  return {
    x: anchor.x - popup.width / 2,
    y: side === 'above' ? anchor.top - POPUP_GAP - popup.height : anchor.bottom + POPUP_GAP,
  };
}

/** How far the map must move, as `map.panBy` takes it, for the whole popup to show; its top left corner if it is too big. */
export function panToShow({ x, y }: { x: number; y: number }, popup: Size, view: Size): [number, number] {
  return [overflow(x, popup.width, view.width), overflow(y, popup.height, view.height)];
}

function overflow(start: number, length: number, room: number): number {
  const before = start - POPUP_GAP;
  if (before < 0) return before;
  const after = start + length + POPUP_GAP - room;
  return after > 0 ? Math.min(after, before) : 0;
}
