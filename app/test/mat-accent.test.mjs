import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import sharp from 'sharp'
import { optimize } from '../server/engine.ts'
import { recoveryPackage } from '../server/export.ts'
import { defaultProject } from '../shared/project.ts'

const source = await sharp(Buffer.from(
  '<svg width="80" height="64" xmlns="http://www.w3.org/2000/svg">' +
  '<defs><linearGradient id="ink" x1="0%" y1="0%" x2="100%" y2="100%">' +
  '<stop offset="0%" stop-color="#302b21"/><stop offset="56%" stop-color="#d8aa6a"/>' +
  '<stop offset="100%" stop-color="#f5ddd1"/></linearGradient></defs>' +
  '<rect x="7" width="73" height="64" fill="url(#ink)" fill-opacity=".7"/>' +
  '<circle cx="37" cy="29" r="20" fill="#f6d7b7"/><circle cx="55" cy="37" r="11" fill="#332119"/>' +
  '</svg>'
)).png().toBuffer()

const design = {
  ...defaultProject, asset: 'f'.repeat(64), width: 47, height: 42, shape: 'Rectangle',
  fit: 'Fill', mat: 8, frame: 3, matColorSlot: 4, frameColorSlot: 1, pattern: 'Strata',
  spools: defaultProject.spools.map((spool, i) => ({
    ...spool, color: ['#23221c', '#8c2e5b', '#2d7775', '#f4ede1'][i], optics: .14,
  })),
}

function insidePhoto(i, {columns, rows}, project) {
  const x = ((i % columns + .5) / columns - .5) * project.width
  const y = ((Math.floor(i / columns) + .5) / rows - .5) * project.height
  return Math.abs(x) < project.width/2-project.mat-project.frame &&
         Math.abs(y) < project.height/2-project.mat-project.frame
}

function assertJoinedRelief({heightField,columns,rows}) {
  for (let y=0; y<rows-1; y++) for (let x=0; x<columns-1; x++) {
    const i=y*columns+x
    const a=heightField[i],b=heightField[i+1],c=heightField[i+columns],d=heightField[i+columns+1]
    assert.ok(Math.min(a,d)<=Math.max(b,c) && Math.min(b,c)<=Math.max(a,d),
      'Corner-only contact at '+x+', '+y)
  }
}

for (const allColors of [false, true]) {
  test('Mat accent stays outside the photo with ' + (allColors ? 'all enabled colors' : 'automatic colors'), async () => {
    const aProject = {...design, matAccentSlot: 2, allColors}
    const bProject = {...design, matAccentSlot: 3, allColors}
    const [a, b] = await Promise.all([optimize(source, aProject), optimize(source, bProject)])
    assertJoinedRelief(a)
    assertJoinedRelief(b)
    const [aPreview, bPreview] = await Promise.all([sharp(a.preview).raw().toBuffer(), sharp(b.preview).raw().toBuffer()])
    assert.deepEqual(a.original, b.original)
    let changedMat = 0
    let highestArt = 0
    for (let i = 0; i < a.heightField.length; i++) {
      const start = i*4, end = start+4
      const proofMatches = aPreview.subarray(start,end).equals(bPreview.subarray(start,end))
      if (insidePhoto(i,a,design)) {
        assert.equal(a.heightField[i], b.heightField[i], 'relief height at photo pixel ' + i)
        assert.ok(proofMatches, 'proof color at photo pixel ' + i)
        highestArt = Math.max(highestArt,a.heightField[i])
      } else if (!proofMatches) changedMat++
    }
    assert.ok(changedMat > 30, 'The accent should visibly change the patterned mat.')
    assert.deepEqual(a.proof.layers.slice(0,highestArt), b.proof.layers.slice(0,highestArt),
      'Physical filament order under the artwork must be identical.')

    const [aKit, bKit] = await Promise.all([
      recoveryPackage(aProject, 1, a).then(bytes => JSZip.loadAsync(bytes)),
      recoveryPackage(bProject, 2, b).then(bytes => JSZip.loadAsync(bytes)),
    ])
    assert.deepEqual(await aKit.file('print-proof.png').async('nodebuffer'), a.preview)
    assert.deepEqual(await bKit.file('print-proof.png').async('nodebuffer'), b.preview)
    const mesh = async kit => {
      const zip = await JSZip.loadAsync(await kit.file('relief.3mf').async('nodebuffer'))
      return zip.file('3D/3dmodel.model').async('string')
    }
    assert.notEqual(await mesh(aKit), await mesh(bKit), 'The printable mat geometry must change.')
  })
}

test('rounded mat patterns do not introduce corner-only contacts at the aperture', async () => {
  for (const pattern of ['Rings','Weave','Strata']) {
    const results=await Promise.all([2,3].map(matAccentSlot => optimize(source, {
      ...design, pattern, matAccentSlot, shape:'Rounded', radius:12, mode:'Fast Print', allColors:true
    })))
    for(const result of results) assertJoinedRelief(result)
  }
})
