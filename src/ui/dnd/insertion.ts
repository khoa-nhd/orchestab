import type { View } from '../../core/types';

export interface Point { x: number; y: number }
export interface Box { left: number; top: number; width: number; height: number }

/** Before or after the tile `at`; `index` is the place it means. */
export interface Insertion { index: number; at: number; side: 'before' | 'after' }

const inRows = (layout: View['layout']) => layout === 'grid' || layout === 'icon';

/** Where among tiles a point lies; null when there are none. Lists go down, grids go along their rows. */
export function insertionAt(layout: View['layout'], tiles: Box[], { x, y }: Point): Insertion | null {
  if (tiles.length === 0) return null;
  let from = 0;
  let to = tiles.length;
  let precedes = (b: Box) => y < b.top + b.height / 2;
  if (inRows(layout)) {
    const row = (tiles.find((b) => y < b.top + b.height) ?? tiles.at(-1)!).top;
    const ofRow = (b: Box) => Math.abs(b.top - row) < 1;
    from = tiles.findIndex(ofRow);
    to = tiles.findLastIndex(ofRow) + 1;
    precedes = (b) => x < b.left + b.width / 2;
  }
  for (let i = from; i < to; i++) if (precedes(tiles[i]!)) return { index: i, at: i, side: 'before' };
  return { index: to, at: to - 1, side: 'after' };
}

/** The line that marks a place beside a tile: 2 px thick, in the middle of the gap between tiles. */
export function lineBeside(layout: View['layout'], { left, top, width, height }: Box, side: Insertion['side']): Box {
  if (inRows(layout)) return { left: side === 'before' ? left - 2 : left + width, top, width: 2, height };
  return { left, top: (side === 'before' ? top : top + height) - 1, width, height: 2 };
}
