import { describe, expect, it } from 'vitest';
import { panToShow, popupPosition, popupSide, POPUP_GAP } from '../react/placement.js';

const view = { width: 390, height: 600 };
const popup = { width: 280, height: 160 };

describe('where a popup goes', () => {
  it('stands above its marker, and below it only when that is where it fits', () => {
    expect(popupSide({ x: 195, top: 300, bottom: 344 }, popup, view)).toBe('above');
    expect(popupSide({ x: 195, top: 60, bottom: 104 }, popup, view)).toBe('below');
    // It fits on neither side: above, and the map moves.
    expect(popupSide({ x: 195, top: 60, bottom: 104 }, { width: 280, height: 580 }, view)).toBe('above');
  });

  it('is centred on the marker, a gap away', () => {
    const anchor = { x: 195, top: 300, bottom: 344 };
    expect(popupPosition(anchor, popup, 'above')).toEqual({ x: 55, y: 300 - POPUP_GAP - 160 });
    expect(popupPosition(anchor, popup, 'below')).toEqual({ x: 55, y: 344 + POPUP_GAP });
  });

  it('moves the map just as far as the popup is cut off', () => {
    expect(panToShow({ x: 55, y: 100 }, popup, view)).toEqual([0, 0]);
    expect(panToShow({ x: -40, y: -20 }, popup, view)).toEqual([-48, -28]);
    expect(panToShow({ x: 200, y: 500 }, popup, view)).toEqual([200 + 280 + 8 - 390, 500 + 160 + 8 - 600]);
  });

  it('shows the start of a popup that is larger than the map', () => {
    expect(panToShow({ x: 55, y: 100 }, { width: 280, height: 700 }, view)).toEqual([0, 92]);
  });
});
