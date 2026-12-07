import test from 'node:test'
import assert from 'node:assert/strict'
import { pastedImage, readClipboardImage } from '../src/clipboard-image.ts'

test('Paste image skips text and passes image bytes to the shared import path',async ()=>{
  const bytes=Uint8Array.of(137,80,78,71,13,10,26,10)
  const data=await readClipboardImage([
    {types:['text/plain'],getType:()=>{throw Error('Do not read clipboard text')}},
    {types:['image/png'],getType:async()=>new Blob([bytes],{type:'image/png'})}
  ])
  assert.equal(data.name,'Pasted image.png')
  assert.deepEqual(new Uint8Array(await data.arrayBuffer()),bytes)
  assert.equal(await readClipboardImage([]),undefined)
  assert.equal(pastedImage({files:[data],items:[]}),data)
  assert.equal(pastedImage({files:[],items:[{kind:'file',type:'image/png',getAsFile:()=>data}]}),data)
  assert.equal(pastedImage({files:[],items:[{kind:'string',type:'text/plain'}]}),undefined)
})
