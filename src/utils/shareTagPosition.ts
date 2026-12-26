/** The slice starts at twelve o'clock. Its label follows the bisector and centres on a full or empty plate. */
export function shareTagPosition(fraction: number) {
  const angle = fraction * Math.PI;
  const radius = 33 * Math.min(1, fraction / 0.05, (1 - fraction) / 0.06);
  return { left: (50 + radius * Math.sin(angle)).toFixed(1) + '%', top: (50 - radius * Math.cos(angle)).toFixed(1) + '%' };
}
