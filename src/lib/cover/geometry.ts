/**
 * Cover geometry, kept pure so the editor and the renderer agree.
 *
 * The transform is applied in this order: rotate the source, cover-fit the
 * rotated image into the target, then pan by a fraction of the target size.
 * `clampTransform` guarantees no edge of the target is ever blank.
 */
import type { CoverRotation, CoverTransform } from './types';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export function rotatedSize(
  width: number,
  height: number,
  rotation: CoverRotation,
): { width: number; height: number } {
  return rotation === 90 || rotation === 270
    ? { width: height, height: width }
    : { width, height };
}

function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MIN_ZOOM;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

function offsetOf(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

/**
 * Scale applied to the source before rotation. At zoom 1 the rotated image
 * covers both target axes; zoom multiplies that cover-fit.
 */
export function computeCoverScale(
  sourceWidth: number,
  sourceHeight: number,
  transform: CoverTransform,
  targetWidth: number,
  targetHeight: number,
): number {
  if (
    !(sourceWidth > 0) ||
    !(sourceHeight > 0) ||
    !(targetWidth > 0) ||
    !(targetHeight > 0)
  ) {
    return 0;
  }

  const rotated = rotatedSize(sourceWidth, sourceHeight, transform.rotation);
  const fit = Math.max(targetWidth / rotated.width, targetHeight / rotated.height);
  return fit * clampZoom(transform.zoom);
}

function maxPan(drawn: number, target: number): number {
  if (!Number.isFinite(drawn) || !(target > 0)) return 0;
  return Math.max(0, (drawn - target) / 2 / target);
}

function clampPan(value: number, max: number): number {
  const clamped = Math.min(max, Math.max(-max, offsetOf(value)));
  // Collapse -0: a pan of zero must compare equal to +0 in tests and callers.
  return clamped === 0 ? 0 : clamped;
}

export function clampTransform(
  transform: CoverTransform,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): CoverTransform {
  const zoom = clampZoom(transform.zoom);
  const scale = computeCoverScale(
    sourceWidth,
    sourceHeight,
    { ...transform, zoom },
    targetWidth,
    targetHeight,
  );
  const rotated = rotatedSize(sourceWidth, sourceHeight, transform.rotation);
  const drawnWidth = rotated.width * scale;
  const drawnHeight = rotated.height * scale;
  const maxX = maxPan(drawnWidth, targetWidth);
  const maxY = maxPan(drawnHeight, targetHeight);

  return {
    rotation: transform.rotation,
    zoom,
    offsetX: clampPan(transform.offsetX, maxX),
    offsetY: clampPan(transform.offsetY, maxY),
  };
}
