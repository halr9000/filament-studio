import test from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import JSZip from 'jszip'

async function project(config) {
  const zip=new JSZip()
  if (config) zip.file('Metadata/project_settings.config',JSON.stringify(config))
  zip.file('Metadata/plate_1.gcode','should never be read or executed')
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'})
}

test('Bambu palette import reads only chosen project colors and never changes a design', {timeout:45000}, async ()=>{
  const data=await mkdtemp(join(tmpdir(),'filament-palette-'))
  const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{
    env:{...process.env,PORT:'0',FILAMENT_STUDIO_DATA_DIR:data},stdio:['ignore','pipe','pipe']
  })
  let logs=''
  child.stderr.on('data',b=>logs+=b)
  try {
    const base=await new Promise((ok,no)=>{
      const timer=setTimeout(()=>no(new Error(logs||'No ready URL')),20000)
      child.once('exit',code=>{clearTimeout(timer);no(new Error('Server exited '+code+': '+logs))})
      child.stdout.on('data',b=>{const m=String(b).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);ok(m[0])}})
    })
    const save = (body,extra={}) => fetch(base+'/v1/bambu/import-palette',{
      method:'POST',headers:{'Content-Type':'application/octet-stream',...extra},body
    })
    const start=await fetch(base+'/v1/project').then(r=>r.json())
    const result=await save(await project({filament_colour:['#102030','#404040','#ffeedd','#000000'],filament_type:['PLA','PETG','PLA','PLA-CF'],access_code:'must-not-be-returned',filament_settings_id:['private-display-name']}))
    assert.equal(result.status,200)
    const out=await result.json()
    assert.equal(out.source,'bambu-project')
    assert.deepEqual(out.spools.map(s=>[s.name,s.color,s.source]),[['PLA 1','#102030','approximate'],['PLA 3','#FFEEDD','approximate']])
    assert.equal(out.skipped,2)
    assert.equal(out.skippedExtra,0)
    assert.doesNotMatch(JSON.stringify(out),/must-not-be-returned|private-display-name|access_code/)
    const same=await fetch(base+'/v1/project').then(r=>r.json())
    assert.deepEqual(start,same)
    const noPla=await save(await project({filament_colour:['#102030'],filament_type:['PETG']}))
    assert.equal(noPla.status,422)
    assert.match((await noPla.json()).error,/No PLA/)
    const withExternal=await save(await project({
      filament_colour:['#FF0000','#00AA00','#0000FF','#FFFF00','#FF00FF'],
      filament_type:['PLA','PETG','PLA','PLA','PLA']
    }))
    assert.equal(withExternal.status,200)
    const filtered=await withExternal.json()
    assert.deepEqual(filtered.spools.map(s=>[s.name,s.color]),[['PLA 1','#FF0000'],['PLA 3','#0000FF'],['PLA 4','#FFFF00']])
    assert.equal(filtered.skipped,2)
    assert.equal(filtered.skippedExtra,1)
    const fourTraySync=await save(await project({
      filament_colour:['#FFFFFF','#F91D20','#092D50','#161616','#FFFFFF'],filament_type:Array(5).fill('PLA')
    }))
    assert.equal(fourTraySync.status,200)
    const imported=await fourTraySync.json()
    assert.deepEqual(imported.spools.map(s=>s.color),['#FFFFFF','#F91D20','#092D50','#161616'])
    assert.equal(imported.skipped,1)
    assert.equal(imported.skippedExtra,1)
    const onlyExternal=await save(await project({
      filament_colour:Array(5).fill('#102030'),filament_type:['PETG','PETG','PETG','PETG','PLA']
    }))
    assert.equal(onlyExternal.status,422)
    assert.match((await onlyExternal.json()).error,/No PLA colors found in the first four/)
    const missing=await save(await project(null))
    assert.equal(missing.status,422)
    const oversizeMetadata=await save(await project({large:'a'.repeat(300000),filament_colour:['#102030'],filament_type:['PLA']}))
    assert.equal(oversizeMetadata.status,422)
    const oversizeBody=await save(Buffer.alloc(20*1024*1024+1))
    assert.equal(oversizeBody.status,413)
    assert.match((await oversizeBody.json()).error,/20 MB/)
    const crossOrigin=await save(await project(null),{Origin:'https://unrelated.invalid'})
    assert.equal(crossOrigin.status,403)
  } finally {
    if(child.exitCode===null){const done=once(child,'exit');child.kill();await done}
    await rm(data,{recursive:true,force:true,maxRetries:4,retryDelay:100})
  }
})
