import { describe, expect, it, vi } from 'vitest';
import { fingerPointer, holdNorthUp, northUpGestures, TOUCH_SLOP } from '../gestures.js';

describe('gestures', () => {
  it('asks the device whether its main pointer is a finger', () => {
    const media = vi.fn((query: string) => ({ matches: query === '(pointer: coarse)' }));
    expect(fingerPointer(media)).toBe(true);
    expect(fingerPointer(() => ({ matches: false }))).toBe(false);
    // On a server and in jsdom there is nothing to ask.
    expect(fingerPointer()).toBe(false);
  });

  it('gives a finger more room before the map pans than a mouse', () => {
    expect(northUpGestures(true)).toEqual({ dragRotate: false, touchPitch: false, clickTolerance: TOUCH_SLOP });
    expect(northUpGestures(false).clickTolerance).toBe(3);
  });

  it('takes the turning out of the pinch and the keys', () => {
    const map = { touchZoomRotate: { disableRotation: vi.fn() }, keyboard: { disableRotation: vi.fn() } };
    holdNorthUp(map);
    expect(map.touchZoomRotate.disableRotation).toHaveBeenCalledOnce();
    expect(map.keyboard.disableRotation).toHaveBeenCalledOnce();
  });
});
