import { strict as assert } from 'node:assert'
import test from 'node:test'
import { checkCropCoverage } from '../shared/crop-coverage.ts'
import { defaultProject } from '../shared/project.ts'
import { projectSchema } from '../shared/schema.ts'
import { cropAperture, cropTransform } from '../shared/crop.ts'
import { optimize } from '../server/engine.ts'
import sharp from 'sharp'

const project = overrides => ({ ...defaultProject, asset: 'c'.repeat(64), width: 186, height: 186, mat: 6, frame: 3, ...overrides })
const landscape = { width: 1600, height: 800 }

function suggest(p, image, expected) {
  const issue = checkCropCoverage(p, image)
  assert.deepEqual(issue?.edges, expected)
  const fixed = { ...p, ...issue.fix }
  assert.ok(projectSchema.safeParse(fixed).success)
  assert.equal(checkCropCoverage(fixed, image), null)
  assert.equal(fixed.rotation, p.rotation)
  return fixed
}

test('flags the top stripe on a zoomed Fit crop and restores coverage', () => {
  const p = project({ fit: 'Fit', zoom: 1.96, offsetY: .02, offsetX: .15 })
  const fixed = suggest(p, landscape, ['top'])
  assert.equal(fixed.fit, 'Fit')
  assert.equal(fixed.zoom, 2)
  assert.equal(fixed.offsetY, 0)
  const frame = cropAperture(p)
  const before = cropTransform(p, frame, landscape)
  const after = cropTransform(fixed, frame, landscape)
  assert.ok(Math.abs(before.x / before.scale - after.x / after.scale) < 1e-9)
})

test('pans an existing Fill crop the shortest distance, without zooming', () => {
  const p = project({ zoom: 1.25, offsetX: -.2, offsetY: .4 })
  const fixed = suggest(p, landscape, ['top'])
  assert.equal(fixed.fit, 'Fill')
  assert.equal(fixed.zoom, 1.25)
  assert.equal(fixed.offsetX, -.2)
  assert.equal(fixed.offsetY, .25)
})

test('checks the rotated source against the inner artwork aperture', () => {
  const p = project({ width: 120, height: 180, mat: 8, frame: 6, rotation: 90, zoom: 1, offsetX: -.15 })
  const fixed = suggest(p, landscape, ['right'])
  assert.equal(fixed.offsetX, 0)
})

test('uses Fill only when Fit cannot cover the aperture at maximum zoom', () => {
  const p = project({ fit: 'Fit', zoom: 4 })
  const fixed = suggest(p, { width: 6000, height: 500 }, ['top', 'bottom'])
  assert.equal(fixed.fit, 'Fill')
  assert.equal(fixed.zoom, 1)
})

test('leaves intentional whole-photo Fit, decals, and already covered crops alone', () => {
  assert.equal(checkCropCoverage(project({ fit: 'Fit', zoom: 1 }), landscape), null)
  assert.equal(checkCropCoverage(project({ fit: 'Fit', zoom: 1.8, decal: true }), landscape), null)
  assert.equal(checkCropCoverage(project(), landscape), null)
  assert.equal(checkCropCoverage(project(), undefined), null)
})

test('uses effective aperture for Photo only, disregarding saved decal and inset', () => {
  const image = { width: 1600, height: 810 }
  const p = project({ width: 200, height: 180, fit: 'Fit', zoom: 1.76, mat: 8, frame: 4, decal: true, appearance: 'Photo only' })
  const fixed = suggest(p, image, ['top', 'bottom'])
  assert.equal(fixed.zoom, (180 / image.height) / (200 / image.width))
})

test('the suggested fix removes the mat-colored stripe from the rendered proof', async () => {
  const image = { width: 160, height: 80 }
  const source = await sharp({ create: { ...image, channels: 3, background: '#151515' } }).png().toBuffer()
  const swatch = (color, enabled) => ({ name: color, color, enabled, density: 1.24, optics: .05 })
  const p = project({ width: 60, height: 60, shape: 'Rounded', radius: 8, mat: 3, frame: 2, matColorSlot: 1,
    frameColorSlot: 1, fit: 'Fit', zoom: 1.96, offsetY: .1,
    spools: [swatch('#ffffff', true), swatch('#151515', true), swatch('#444444', false), swatch('#666666', false)] })
  const fixed = suggest(p, image, ['top'])
  const before = await optimize(source, p)
  const after = await optimize(source, fixed)
  async function channelAt(preview, mmY) {
    const { data, info } = await sharp(preview).raw().toBuffer({ resolveWithObject: true })
    const x = Math.floor(info.width / 2)
    const y = Math.floor(mmY / p.height * info.height)
    return data[(y * info.width + x) * info.channels]
  }
  const gap = await channelAt(before.preview, 6)
  const corrected = await channelAt(after.preview, 6)
  assert.ok(gap > corrected + 100, { gap, corrected })
  assert.equal(await channelAt(after.preview, 2), await channelAt(before.preview, 2))
})
