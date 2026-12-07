import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { optimize } from '../server/engine.ts'
import { reliefMesh } from '../server/export.ts'
import { defaultProject } from '../shared/project.ts'
import { projectSchema } from '../shared/schema.ts'
import { polygonMask } from '../shared/shapes.ts'
import { matchPhotoSize, profileForImage, resizeLongest } from '../shared/print-size.ts'

test('longest side preserves chosen aspect in landscape, portrait and custom',()=>{
  const size={width:93,height:75}
  assert.deepEqual(resizeLongest(size,120,20,3/2),{width:120,height:80})
  assert.deepEqual(resizeLongest(size,120,20,2/3),{width:80,height:120})
  assert.deepEqual(resizeLongest(size,100,20,93/75),{width:100,height:80.6})
  assert.deepEqual(resizeLongest(size,20,20,16/9),{width:35.6,height:20})
  assert.deepEqual(resizeLongest(size,200,20,1,{bed:[0,0,180,180],excluded:[]}),{width:166,height:166})
})

test('polygon inset is measured perpendicular to each side',()=>{
  const squareDiamond=polygonMask('Diamond',80,80)
  assert.ok(squareDiamond(20,10,7))
  assert.ok(!squareDiamond(20,10,7.2))
  assert.ok(squareDiamond(0,0,5))
  assert.ok(!squareDiamond(39,4,0))
  assert.equal(polygonMask('Arch',80,80),undefined)
})

test('new shapes share a corner-free silhouette between proof and export',async()=>{
  const source=await sharp({create:{width:48,height:48,channels:3,background:'#ececec'}}).png().toBuffer()
  for(const shape of ['Triangle','Diamond','Hexagon','Octagon']){
    const project=projectSchema.parse({...defaultProject,asset:'a'.repeat(64),width:60,height:50,shape})
    const design=await optimize(source,project)
    assert.equal(design.heightField[0],0,shape)
    const {rows,columns,heightField,preview}=design
    const middle=Math.floor(rows/2)*columns+Math.floor(columns/2)
    assert.ok(heightField[middle]>0,shape)
    const proof=await sharp(preview).ensureAlpha().raw().toBuffer()
    assert.equal(proof[3],0,shape)
    assert.equal(proof[middle*4+3],255,shape)
    const mesh=await reliefMesh(project,design,'stl')
    assert.ok(mesh.readUInt32LE(80)>0,shape)
  }
})


test('image imports choose the least-cropping profile and preserve the existing longest side',()=>{
  assert.equal(profileForImage({width:6000,height:4000}).key,'3:2')
  assert.equal(profileForImage({width:1080,height:1920}).key,'9:16')
  assert.equal(profileForImage({width:1920,height:1250}).key,'3:2')
  assert.equal(profileForImage({width:950,height:1000}).key,'1:1')
  assert.equal(profileForImage({width:4000,height:1100}).key,'16:9')
  assert.deepEqual(matchPhotoSize({width:1500,height:1000},{width:120,height:92}),{width:120,height:80})
  assert.deepEqual(matchPhotoSize({width:1000,height:1600},{width:120,height:92}),{width:80,height:120})
  assert.deepEqual(matchPhotoSize({width:1200,height:1200},{width:200,height:150},{bed:[0,0,180,180],excluded:[]}),{width:166,height:166})
})
