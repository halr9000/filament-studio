import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'

test('source remains a clean crop; framing and tone are print-only', {timeout:45000}, async()=>{
  const dir=await mkdtemp(join(tmpdir(),'filament-crop-'))
  const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{
    env:{...process.env,PORT:'0',FILAMENT_STUDIO_DATA_DIR:dir},stdio:['ignore','pipe','pipe']
  })
  let logs=''
  child.stderr.on('data',b=>logs+=b)
  try{
    const base=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error(logs||'Server did not start')),15000)
      child.once('exit',code=>{clearTimeout(timer);reject(Error('Server exited '+code+': '+logs))})
      child.stdout.on('data',b=>{const m=String(b).match(/http:\/\/127\.0\.0\.1:\d+/);if(m){clearTimeout(timer);resolve(m[0])}})
    })
    async function api(path,method='GET',body){
      const response=await fetch(base+path,body===undefined?{method}:{method,body:JSON.stringify(body),headers:{'Content-Type':'application/json'}})
      const payload=await response.json()
      assert.ok(response.ok,JSON.stringify(payload))
      return payload
    }
    const fetchFile=async path=>{
      const response=await fetch(base+path)
      assert.ok(response.ok,path)
      return Buffer.from(await response.arrayBuffer())
    }
    const current=await api('/v1/project')
    const bytes=await sharp(Buffer.from('<svg width="90" height="40"><rect width="30" height="40" fill="#141414"/><rect x="30" width="30" height="40" fill="#888888"/><rect x="60" width="30" height="40" fill="#fafafa"/></svg>')).png().toBuffer()
    const importPhoto=async()=>await fetch(base+'/v1/assets',{method:'POST',headers:{'Content-Type':'image/png'},body:bytes}).then(r=>r.json())
    const asset=await importPhoto()
    assert.equal((await importPhoto()).id,asset.id)
    assert.deepEqual([asset.width,asset.height],[90,40])
    const source=await fetchFile('/v1/assets/'+asset.id)
    const {width,height}=await sharp(source).metadata()
    assert.deepEqual([width,height],[90,40])
    assert.equal((await fetch(base+'/v1/assets/not-a-hash')).status,404)
    async function proof(id){
      let job=await api('/v1/jobs','POST',{revision:id,kind:'preview'})
      while(['queued','running'].includes(job.state)){
        await new Promise(r=>setTimeout(r,120))
        job=await api('/v1/jobs/'+job.id)
      }
      assert.equal(job.state,'succeeded',job.error)
      const {original,preview}=job.result.proof
      return {original:await fetchFile(original),preview:await fetchFile(preview)}
    }
    const swap=(state,project)=>api('/v1/project','PUT',{base:state.id,action:'Edited artwork',project:{...state.project,...project}})
    const a=await swap(current,{asset:asset.id,width:50,height:50,shape:'Rectangle',mat:0,frame:0,exposure:0,contrast:0,zoom:1})
    const imA=await proof(a.id)
    const b=await swap(a,{frame:3,mat:4,frameColor:'#160809',matColor:'#d9d9d9',exposure:10})
    const imB=await proof(b.id)
    assert.deepEqual(imA.original,imB.original,'Frame and tone must not alter the source view.')
    assert.notDeepEqual(imA.preview,imB.preview,'The same edits must alter the print proof.')
    const c=await swap(b,{zoom:1.65,offsetX:.50,offsetY:.08})
    assert.equal(c.project.zoom,1.65)
    const imC=await proof(c.id)
    assert.notDeepEqual(imB.original,imC.original,'Source reflects the new crop.')
    assert.notDeepEqual(imB.preview,imC.preview,'The crop must reach the print proof.')
    const d=await api('/v1/project/undo','POST',{base:c.id})
    assert.equal(d.project.zoom,1)
    assert.deepEqual((await proof(d.id)).preview,imB.preview)
    const accents=d.project.spools.filter(s=>s.enabled!==false)
    assert.ok(accents.length>=3)
    const e=await swap(d,{pattern:'Strata',matColorSlot:1,matAccentSlot:2})
    const imE=await proof(e.id)
    const f=await swap(e,{matAccentSlot:3})
    const imF=await proof(f.id)
    assert.deepEqual(imE.original,imF.original,'Mat accent must not alter the source photo.')
    assert.notDeepEqual(imE.preview,imF.preview,'Choosing another palette accent changes the patterned mat proof.')
    const plain=await swap(f,{appearance:'Photo only'})
    assert.equal(plain.project.matAccentSlot,3,'Turning styling off must not erase settings.')
    const imPlain=await proof(plain.id)
    assert.deepEqual(imPlain.preview,imA.preview,'Photo only must ignore all border and tone edits.')
    const styled=await swap(plain,{appearance:'Styled'})
    assert.deepEqual((await proof(styled.id)).preview,imF.preview,'Styled restores the previous appearance.')
  }finally{
    if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100})
  }
})

