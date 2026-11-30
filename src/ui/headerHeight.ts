/** The height of the top bar, which the stylesheet decides. */
export function headerHeight(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-height')) || 0;
}
