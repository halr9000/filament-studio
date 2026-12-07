import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultDecoration, printSizeRange, resizeDecoration, resizePrint, snapMm } from '../shared/print-size.ts'

test('linked width and height resize together, with one decimal at most', () => {
  const demo = {width:85,height:80}
  const ratio = demo.width/demo.height
  assert.deepEqual(resizePrint(demo,'width',100,20,ratio),{width:100,height:94.1})
  assert.deepEqual(resizePrint(demo,'height',120,20,ratio),{width:127.5,height:120})
  assert.deepEqual(resizePrint(demo,'width',100,20),{width:100,height:80})
})

test('linked sliders stop before either dimension exceeds its limits', () => {
  const size = {width:120,height:60}
  assert.deepEqual(printSizeRange('width',25,2),{min:50,max:200})
  assert.deepEqual(printSizeRange('height',25,2),{min:25,max:100})
  assert.deepEqual(resizePrint(size,'width',20,25,2),{width:50,height:25})
  assert.deepEqual(resizePrint(size,'height',200,25,2),{width:200,height:100})
})


test('default borders scale from the short side', () => {
  const size = {width:90,height:80}
  const initial = {...size,...defaultDecoration(size)}
  assert.deepEqual(defaultDecoration(size),{radius:8.9,mat:3.3,frame:0})
  const doubled = resizeDecoration(initial,{width:180,height:160})
  assert.deepEqual(doubled,{radius:17.8,mat:6.6,frame:0})
  assert.deepEqual(resizeDecoration(initial,{width:140,height:80}),defaultDecoration(size))
  assert.deepEqual(resizeDecoration({...doubled,width:180,height:160},size),defaultDecoration(size))
  const tiny = resizeDecoration({width:85,height:85,radius:15,mat:18,frame:10},{width:20,height:30})
  assert.ok(tiny.mat+tiny.frame < 8)
})

test('pointer snapping uses round steps without losing slider endpoints', () => {
  assert.equal(snapMm(81.9,5,20,200),80)
  assert.equal(snapMm(84,5,20,200),85)
  assert.equal(snapMm(3.3,.5,0,24),3.5)
  assert.equal(snapMm(99.9,5,20,99.9),99.9)
})


test('Canvas sizing follows the detected plate and corner exclusions', () => {
  const a1mini = {bed:[0,0,180,180],excluded:[]}
  const p1s = {bed:[0,0,256,256],excluded:[[0,0,18,28]]}
  const square = {width:90,height:90}
  assert.equal(printSizeRange('width',20,1,a1mini,square).max,166)
  assert.equal(printSizeRange('width',20,1,p1s,square).max,229)
  assert.equal(printSizeRange('width',20,undefined,p1s,{width:90,height:80}).max,242)
  assert.deepEqual(resizePrint(square,'height',250,20,1,a1mini),{height:166,width:166})
})


