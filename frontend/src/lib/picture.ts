// Save the canvas as a PNG picture (whole network, not only the visible part).
import { getNodesBounds, type Node } from '@xyflow/react';

const PAD = 48;

export async function canvasPicture(nodes: Node[]): Promise<Blob> {
  const view = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!view || !nodes.length) throw new Error('There is nothing on the canvas yet.');
  const { toBlob } = await import('html-to-image');
  const b = getNodesBounds(nodes);
  const width = Math.ceil(b.width + 2 * PAD);
  const height = Math.ceil(b.height + 2 * PAD);
  // sharp, but never more than about 40 megapixels
  const pixelRatio = Math.max(0.5, Math.min(2, Math.sqrt(40e6 / (width * height))));
  const blob = await toBlob(view, {
    backgroundColor: getComputedStyle(document.body).backgroundColor || '#ffffff',
    width,
    height,
    pixelRatio,
    skipFonts: true,
    filter: (n) => !(n.classList?.contains('react-flow__handle') || n.classList?.contains('react-flow__resize-control')),
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${PAD - b.x}px, ${PAD - b.y}px) scale(1)` },
  });
  if (!blob) throw new Error('The browser could not draw the picture.');
  return blob;
}

export function saveBlob(filename: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
