// Where a device is on the canvas: cables and packets go to the middle of its icon.
import type { useInternalNode } from '@xyflow/react';

export type Internal = NonNullable<ReturnType<typeof useInternalNode>>;
export const ICON_BOX = 54; // icon (46) + padding, see DeviceNode

export function center(n: Internal) {
  const w = n.measured?.width ?? 60;
  // centre of the icon (top part of the node), not the labels below it
  return { x: n.internals.positionAbsolute.x + w / 2, y: n.internals.positionAbsolute.y + ICON_BOX / 2 };
}
