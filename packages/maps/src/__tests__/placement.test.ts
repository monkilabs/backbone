import { describe, expect, it } from 'vitest';
import { heldIn, panToShow, popupPosition, popupSide, POPUP_GAP, roomIn } from '../react/placement.js';

const popup = { width: 280, height: 160 };
// Zoom buttons 42 px wide, 10 px from the right, and no credit.
const room = roomIn({ width: 390, height: 600 }, { buttonsLeft: 338 });

describe('where a popup goes', () => {
  it('has the map without its edges, the column of the zoom buttons and the lines of the credit', () => {
    expect(room).toEqual({ left: 8, top: 8, right: 330, bottom: 592 });
    expect(roomIn({ width: 390, height: 600 }, {})).toEqual({ left: 8, top: 8, right: 382, bottom: 592 });
    expect(roomIn({ width: 390, height: 600 }, { buttonsLeft: 338, creditTop: 580 })).toEqual({ left: 8, top: 8, right: 330, bottom: 572 });
  });

  it('stands above its marker, and below it only when that is where it fits', () => {
    expect(popupSide({ x: 170, top: 300, bottom: 344 }, popup, room)).toBe('above');
    expect(popupSide({ x: 170, top: 60, bottom: 104 }, popup, room)).toBe('below');
    // It fits on neither side: above, and the map moves.
    expect(popupSide({ x: 170, top: 60, bottom: 104 }, { width: 280, height: 580 }, room)).toBe('above');
  });

  it('stays on the side it is on while it fits there', () => {
    const middle = { x: 170, top: 300, bottom: 344 };
    expect(popupSide(middle, popup, room, 'below')).toBe('below');
    expect(popupSide({ x: 170, top: 520, bottom: 564 }, popup, room, 'below')).toBe('above');
    // The map moved just far enough for it, give or take a fraction of a pixel.
    expect(popupSide({ x: 170, top: 175.99, bottom: 219.99 }, popup, room, 'above')).toBe('above');
    // Its marker is far out of view: neither side is better.
    expect(popupSide({ x: 170, top: 900, bottom: 944 }, popup, room, 'below')).toBe('below');
  });

  it('is centred on the marker, a gap away', () => {
    const anchor = { x: 195, top: 300, bottom: 344 };
    expect(popupPosition(anchor, popup, 'above')).toEqual({ x: 55, y: 300 - POPUP_GAP - 160 });
    expect(popupPosition(anchor, popup, 'below')).toEqual({ x: 55, y: 344 + POPUP_GAP });
  });

  it('moves the map just as far as the popup is cut off', () => {
    expect(panToShow({ x: 40, y: 100 }, popup, room)).toEqual([0, 0]);
    expect(panToShow({ x: -40, y: -20 }, popup, room)).toEqual([-48, -28]);
    expect(panToShow({ x: 200, y: 500 }, popup, room)).toEqual([200 + 280 - 330, 500 + 160 - 592]);
  });

  it('shows the start of a popup that is larger than the map', () => {
    expect(panToShow({ x: 40, y: 100 }, { width: 280, height: 700 }, room)).toEqual([0, 92]);
  });

  it('never leaves the room, wherever its marker goes', () => {
    expect(heldIn({ x: 40, y: 100 }, popup, room)).toEqual({ x: 40, y: 100 });
    expect(heldIn({ x: 900, y: -300 }, popup, room)).toEqual({ x: 330 - 280, y: 8 });
    expect(heldIn({ x: -900, y: 900 }, popup, room)).toEqual({ x: 8, y: 592 - 160 });
  });
});
