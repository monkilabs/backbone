/** The words on the map's own controls. */
export interface PoiMapMessages {
  zoomIn: string;
  zoomOut: string;
  closePopup: string;
  /** The button before the map that takes the keyboard past it. */
  skip: string;
  /** Names a marker that stands for several places, and the list it opens. */
  places: (count: number) => string;
  /** Shown instead of the map where the device cannot draw one. */
  unavailable: string;
}

export const ENGLISH: PoiMapMessages = {
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  closePopup: 'Close',
  skip: 'Skip the map',
  places: (count) => `${count} places`,
  unavailable: 'The map cannot be shown on this device.',
};
