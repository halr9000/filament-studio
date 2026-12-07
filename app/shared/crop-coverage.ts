import type { Project } from './project'
import { renderedProject } from './appearance'
import { clamp, cropAperture, cropTransform, maxCropOffset, maxCropZoom } from './crop'

type Size = { width: number; height: number }
export type CropEdge = 'top' | 'right' | 'bottom' | 'left'
type CropFix = Pick<Project, 'fit' | 'offsetX' | 'offsetY'> & { zoom: number }

// A gap this small is below the resolution of the relief and can be rounding noise.
const toleranceMm = .05

export function checkCropCoverage(project: Project, source: Size | undefined): { edges: CropEdge[]; fix: CropFix } | null {
  if (!source || !(source.width > 0 && source.height > 0)
      || !Number.isFinite(source.width) || !Number.isFinite(source.height)) return null

  const p = renderedProject(project)
  if (p.decal) return null
  const oldZoom = p.zoom ?? 1
  // The Fit button deliberately shows the whole, centered photo with letterboxing.
  if (p.fit === 'Fit' && oldZoom === 1 && p.offsetX === 0 && p.offsetY === 0) return null

  const frame = cropAperture(p)
  const image = p.rotation % 180 ? { width: source.height, height: source.width } : source
  const { scale, x, y } = cropTransform(p, frame, image)
  const gapX = (frame.width - image.width * scale) / 2
  const gapY = (frame.height - image.height * scale) / 2
  const edges: CropEdge[] = []
  if (gapY + y > toleranceMm) edges.push('top')
  if (gapX - x > toleranceMm) edges.push('right')
  if (gapY - y > toleranceMm) edges.push('bottom')
  if (gapX + x > toleranceMm) edges.push('left')
  if (!edges.length) return null

  const cover = Math.max(frame.width / image.width, frame.height / image.height)
  const currentBase = scale / oldZoom
  const fit = cover / currentBase > maxCropZoom ? 'Fill' : p.fit
  const base = fit === p.fit ? currentBase : cover
  const zoom = clamp(Math.max(scale, cover) / base, 1, maxCropZoom)
  const newScale = base * zoom
  // Zoom around the aperture center, then move only as far as necessary to cover the edges.
  const ratio = newScale / scale
  const limit = (side: number, span: number) => clamp(side * newScale / span - 1, 0, maxCropOffset)
  const limitX = limit(image.width, frame.width)
  const limitY = limit(image.height, frame.height)
  return { edges, fix: { fit, zoom,
    offsetX: limitX ? clamp(p.offsetX * ratio, -limitX, limitX) : 0,
    offsetY: limitY ? clamp(p.offsetY * ratio, -limitY, limitY) : 0
  } }
}
