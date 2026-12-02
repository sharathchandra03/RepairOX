/* Code 128 (subset B) barcode as an SVG string. Dependency-free. Subset B covers
   every printable ASCII character, which is enough for SKUs and Unit IDs
   (letters, digits, dashes). One function builds the bars so the on-screen preview
   and the printed label are the same drawing. */

// Bar/space widths per symbol value 0..105, then the stop pattern (7 elements).
const PATTERNS = [
  "212222","222122","222221","121223","121322","131222","122213","122312","132212","221213",
  "221312","231212","112232","122132","122231","113222","123122","123221","223211","221132",
  "221231","213212","223112","312131","311222","321122","321221","312212","322112","322211",
  "212123","212321","232121","111323","131123","131321","112313","132113","132311","211313",
  "231113","231311","112133","112331","132131","113123","113321","133121","313121","211331",
  "231131","213113","213311","213131","311123","311321","331121","312113","312311","332111",
  "314111","221411","431111","111224","111422","121124","121421","141122","141221","112214",
  "112412","122114","122411","142112","142211","241211","221114","413111","241112","134111",
  "111242","121142","121241","114212","124112","124211","411212","421112","421211","212141",
  "214121","412121","111143","111341","131141","114113","114311","411113","411311","113141",
  "114131","311141","411131","211412","211214","211232",
];
const STOP = "2331112";
const START_B = 104;

/** Module widths (alternating bar, space, …) for a value, including start, checksum and stop. */
export function code128Widths(value: string): number[] | null {
  const text = value.replace(/[^\x20-\x7E]/g, "");
  if (!text) return null;
  const codes = [START_B, ...[...text].map((ch) => ch.charCodeAt(0) - 32)];
  let sum = START_B;
  codes.slice(1).forEach((c, i) => { sum += c * (i + 1); });
  codes.push(sum % 103);
  const widths: number[] = [];
  for (const c of codes) for (const d of PATTERNS[c]) widths.push(Number(d));
  for (const d of STOP) widths.push(Number(d));
  return widths;
}

/** SVG for the barcode (black bars, quiet zone included). `height` is in the same units as the viewBox. */
export function code128Svg(value: string, opts: { height?: number; className?: string } = {}): string {
  const w = code128Widths(value);
  if (!w) return "";
  const quiet = 10;
  const total = w.reduce((a, b) => a + b, 0) + quiet * 2;
  const h = opts.height ?? 40;
  let x = quiet;
  const bars: string[] = [];
  w.forEach((width, i) => {
    if (i % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${width}" height="${h}"/>`);
    x += width;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${h}" preserveAspectRatio="none" ${opts.className ? `class="${opts.className}"` : ""} fill="#000" shape-rendering="crispEdges">${bars.join("")}</svg>`;
}
