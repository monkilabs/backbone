/** Whether the map may move the keyboard's focus: it is on a part of the map, or nowhere, and not on something else in the page. */
export function mayTakeFocus(part: Element | null): boolean {
  const active = document.activeElement;
  return active === document.body || (part?.closest('.mk-map')?.contains(active) ?? false);
}
