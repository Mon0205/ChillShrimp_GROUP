// Thousands are separated by a space and only decimals use a dot: 1 234 567.5. The space does not break, so a
// number never wraps in the middle.
export function formatNumber(value, options) {
  return new Intl.NumberFormat('en-US', options).format(Number(value)).replaceAll(',', '\u00a0')
}
