import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import JSZip from 'jszip'
import sharp from 'sharp'
import { fitPrintSize } from '../shared/print-size.ts'

test('fresh demo and replacement artwork produce editable Bambu projects', {timeout:160000}, async t=>{
  const data=await mkdtemp(join(tmpdir(),'filament-handoff-'))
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
    async function api(path,method='GET',body,expected=200){
      const response=await fetch(base+path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)})
      assert.equal(response.status,expected,await response.clone().text())
      return response.json()
    }
    async function job(revision,kind,target){
      let j=await api('/v1/jobs','POST',{revision,kind,target},202)
      while(['queued','running'].includes(j.state)){
        await new Promise(r=>setTimeout(r,160))
        j=await api('/v1/jobs/'+j.id)
      }
      assert.equal(j.state,'succeeded',j.error+' '+logs)
      return j
    }
    const demo=await api('/v1/project')
    assert.equal(demo.project.title,'Delicate Arch')
    assert.equal(demo.isSample,true)
    assert.equal(demo.project.shape,'Rounded')
    for(const name of ['arch-source','arch-proof','portrait-source','portrait-proof']){
      const art=await fetch(base+'/examples/'+name+'.webp')
      assert.equal(art.headers.get('content-type'),'image/webp')
      assert.ok((await art.arrayBuffer()).byteLength>1000)
    }
    const portrait=await api('/v1/project/reset','POST',{base:demo.id,sample:'portrait'})
    assert.equal(portrait.project.title,'Mona Lisa')
    assert.equal(portrait.isSample,true)
    assert.ok(portrait.project.width<portrait.project.height)
    assert.ok((await job(portrait.id,'preview')).result.proof.swaps>0)
    const restored=await api('/v1/project/undo','POST',{base:portrait.id})
    assert.deepEqual(restored.project,demo.project)
    demo.id=restored.id
    const proof=(await job(demo.id,'preview')).result.proof
    assert.equal(proof.swaps,2,JSON.stringify(proof.layers))
    const local=await api('/v1/bambu')
    const html=await fetch(base).then(r=>r.text())
    const script=html.match(/src="([^"]+\.js)"/)?.[1]
    assert.ok(script)
    const js=await fetch(base+script).then(r=>r.text())
    assert.match(js,/Open in Bambu Studio/)
    assert.match(js,/Don.t show again/)
    const foreign=await fetch(base+'/v1/bambu/open',{method:'POST',headers:{Origin:'https://unrelated.invalid','Content-Type':'application/json'},body:'{}'})
    assert.equal(foreign.status,403)
    if(!local.targets.includes('P1S')) {
      const kit=(await job(demo.id,'export')).result.download
      assert.ok((await fetch(base+kit)).ok)
      t.diagnostic('Local Bambu Studio P1S presets unavailable; manual recovery path verified.')
      return
    }
    await api('/v1/bambu/preferences','PUT',{target:'P1S',skipGuide:true})
    assert.equal((await api('/v1/bambu')).skipGuide,true)
    let first
    async function validate(revision,target,swaps){
      const j=await job(revision,'bambu',target)
      const card=j.result.bambu
      assert.equal(card.swaps,swaps)
      assert.equal(card.filaments.length,swaps+1)
      assert.ok(card.seconds>0)
      const out=await fetch(base+card.download)
      assert.ok(out.ok)
      const file=await JSZip.loadAsync(await out.arrayBuffer())
      const config=JSON.parse(await file.file('Metadata/project_settings.config').async('string'))
      assert.equal(config.printer_model,'Bambu Lab '+target)
      assert.equal(config.curr_bed_type,'Textured PEI Plate')
      assert.equal(config.initial_layer_print_height,'0.16')
      assert.ok(config.different_settings_to_system[0].split(';').includes('initial_layer_print_height'))
      assert.deepEqual(config.filament_type,Array(swaps+1).fill('PLA'))
      assert.ok(!Object.keys(file.files).some(n=>n.endsWith('.gcode')), 'Editable export must not contain printer instructions')
      const layers=await file.file('Metadata/custom_gcode_per_layer.xml')?.async('string') || ''
      assert.equal((layers.match(/gcode="tool_change"/g)||[]).length,swaps)
      return j
    }
    first=await validate(demo.id,'P1S',2)
    if(local.targets.includes('A1 mini')) await validate(demo.id,'A1 mini',2)
    const bytes=await sharp({create:{width:64,height:64,channels:3,background:'#fff'}}).png().toBuffer()
    const response=await fetch(base+'/v1/assets',{method:'POST',headers:{'Content-Type':'image/png'},body:bytes})
    assert.equal(response.status,201)
    const {id:asset}=await response.json()
    const state=await api('/v1/project','PUT',{base:demo.id,project:{...demo.project,asset,title:'Replacement test',width:42,height:44,
      frame:0,mat:0,spools:demo.project.spools.map((s,i)=>({...s,enabled:i===0}))},action:'Imported artwork'})
    assert.equal(state.isSample,false)
    assert.equal((await job(state.id,'preview')).result.proof.width,42)
    await validate(state.id,'P1S',0)
    const all=await api('/v1/project','PUT',{base:state.id,project:{...state.project,allColors:true,mode:'Fast Print',
      spools:demo.project.spools.map((s,i)=>({...s,enabled:true,color:i===3?'#111111':s.color}))},action:'Changed print mode'})
    const allProof=(await job(all.id,'preview')).result.proof
    assert.equal(new Set(allProof.layers.map(l=>l.slot)).size,4)
    await validate(all.id,'P1S',3)
    const large=await api('/v1/project','PUT',{base:all.id,project:{...all.project,width:229,height:229},action:'Edited canvas'})
    let rejected=await api('/v1/jobs','POST',{revision:large.id,kind:'bambu',target:'P1S'},202)
    while(['queued','running'].includes(rejected.state)){
      await new Promise(r=>setTimeout(r,160))
      rejected=await api('/v1/jobs/'+rejected.id)
    }
    assert.equal(rejected.state,'failed')
    assert.match(rejected.error,/proofed size/)
    assert.equal((await api('/v1/project')).project.width,229)
    const fitted=fitPrintSize(large.project,local.plates.P1S,true)
    assert.ok(fitted.width>=170 && fitted.width<229)
    assert.equal(fitted.width,fitted.height)
    const resized=await api('/v1/project','PUT',{base:large.id,project:{...large.project,...fitted},action:'Edited canvas'})
    const resizedProof=(await job(resized.id,'preview')).result.proof
    const exportCard=(await validate(resized.id,'P1S',3)).result.bambu
    assert.equal(exportCard.fitted,false)
    assert.equal(exportCard.width,resizedProof.width)
    assert.equal(exportCard.height,resizedProof.height)
    await api('/v1/bambu/open','POST',{jobId:first.id},409)
  } finally {
    if(child.exitCode===null){const done=once(child,'exit');child.kill();await done}
    await rm(data,{recursive:true,force:true,maxRetries:4,retryDelay:100})
  }
})

