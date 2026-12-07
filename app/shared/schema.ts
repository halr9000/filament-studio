import { z } from 'zod'
import { maxDesignMm } from './print-size'
import { maxCropOffset, maxCropZoom } from './crop'
import { modes, patterns } from './project'

const color = z.string().regex(/^[#][a-f0-9]{6}$/i)
export const spoolSchema = z.object({
  name: z.string().trim().min(1).max(32),
  color,
  optics: z.number().min(0.05).max(4),
  density: z.number().min(0.5).max(2.5),
  source: z.enum(['vendor', 'approximate']).optional(),
  enabled: z.boolean().optional()
})
export const projectSchema = z.object({
  asset: z.string().regex(/^[a-f0-9]{64}$/),
  title: z.string().min(1).max(96),
  width: z.number().min(20).max(maxDesignMm),
  height: z.number().min(20).max(maxDesignMm),
  shape: z.enum(['Rectangle', 'Rounded', 'Ellipse', 'Arch', 'Triangle', 'Diamond', 'Hexagon', 'Octagon']),
  radius: z.number().min(0).max(80),
  mat: z.number().min(0).max(24),
  matColor: color,
  matColorSlot: z.number().int().min(1).max(4).optional(),
  matAccentSlot: z.number().int().min(1).max(4).optional(),
  frame: z.number().min(0).max(16),
  frameColor: color,
  frameColorSlot: z.number().int().min(1).max(4).optional(),
  pattern: z.enum(patterns),
  rotation: z.number().int().min(0).max(270).multipleOf(90),
  fit: z.enum(['Fill', 'Fit']),
  offsetX: z.number().min(-maxCropOffset).max(maxCropOffset),
  offsetY: z.number().min(-maxCropOffset).max(maxCropOffset),
  zoom: z.number().min(1).max(maxCropZoom).optional(),
  exposure: z.number().min(-50).max(50),
  contrast: z.number().min(-50).max(50),
  saturation: z.number().min(-100).max(100),
  decal: z.boolean(),
  alpha: z.number().int().min(1).max(254),
  mode: z.enum(modes),
  appearance: z.enum(['Styled','Photo only']).optional(),
  allColors: z.boolean().optional(),
  spools: z.array(spoolSchema).length(4)
}).strict().superRefine((p, ctx) => {
  if (!p.spools.some(spool => spool.enabled !== false)) ctx.addIssue({code: 'custom', path: ['spools'], message: 'Enable at least one filament.'})
  if (p.appearance!=='Photo only' && (p.frame + p.mat) * 2 >= Math.min(p.width, p.height) - 4) {
    ctx.addIssue({ code: 'custom', path: ['mat'], message: 'Leave at least 4 mm for the artwork.' })
  }
})

