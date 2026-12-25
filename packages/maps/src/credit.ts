export interface Credit {
  label: string;
  href: string;
}

/**
 * Whose work the basemap is. OpenStreetMap's licence (ODbL) asks for the
 * credit wherever the map is shown, with a link to its copyright page.
 */
export const BASEMAP_CREDITS: readonly [Credit, Credit] = [
  { label: 'Protomaps', href: 'https://protomaps.com' },
  { label: 'OpenStreetMap', href: 'https://www.openstreetmap.org/copyright' },
];

/** The credit as MapLibre's attribution control takes it. */
export function attributionHtml(): string {
  const [protomaps, osm] = BASEMAP_CREDITS.map(({ label, href }) => `<a href="${href}">${label}</a>`);
  return `${protomaps} © ${osm}`;
}
