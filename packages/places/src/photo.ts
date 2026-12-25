import type { Credit } from './place.js';

/** A photograph of a place, as a page shows it. An app keeps a list of them among its place's values. */
export interface Photo {
  /** Its key in the store, given once: what a removal, a replacement or a report names. */
  id: string;
  url: string;
  /** In pixels, where the store knows: a page can hold the space before the file arrives. */
  width?: number;
  height?: number;
  /**
   * Who made it, under what licence, and the line that has to stand beside it.
   * Null where nobody wrote that down. It has to be said, because a photograph
   * is always somebody's work: null is a question to answer, not a permission.
   */
  credit: Credit | null;
}
