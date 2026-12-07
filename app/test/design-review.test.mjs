import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import test from 'node:test'
import sharp from 'sharp'

test('design draft proves, stays out of live state, and applies with undo', {timeout: 90000}, async () => {
  const data = await mkdtemp(join(tmpdir(), 'filament-review-'))
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {...process.env, PORT: '0', FILAMENT_STUDIO_DATA_DIR: data}, stdio: ['ignore','pipe','pipe']
  })
  let logs = ''
  child.stderr.on('data', b => { logs += b })
  let base
  try {
    base = await new Promise((yes,no) => {
      const timer = setTimeout(() => no(new Error('Studio did not start: ' + logs)), 15000)
      child.once('exit', code => {clearTimeout(timer); no(new Error('Studio exited ' + code + ': ' + logs))})
      child.stdout.on('data', b => {
        const url = String(b).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
        if (url) { clearTimeout(timer); yes(url) }
      })
    })
    async function json(path, body, expected = 200) {
      const response = await fetch(base + path, body === undefined ? undefined : {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)
      })
      const value = await response.json()
      assert.equal(response.status, expected, JSON.stringify(value))
      return value
    }
    const before = await json('/v1/project')
    const visible='/v1/design-drafts?readyFor='+before.id
    assert.deepEqual(await json(visible),[])
    const bytes = await sharp({create:{width:32,height:32,channels:3,background:'#ffe0ac'}}).png().toBuffer()
    const upload = await fetch(base + '/v1/assets',{method:'POST',headers:{'Content-Type':'image/png'},body:bytes})
    assert.equal(upload.status,201)
    const {id:asset}=await upload.json()
    const body = {base:before.id,project:{...before.project,title:'Draft test art',asset,width:36,height:36,mode:'Fast Print'},note:'A different source and size'}
    const draft = await json('/v1/design-drafts',body,201)
    const stale = await json('/v1/design-drafts', {...body,project:{...body.project,title:'Other direction'}},201)
    assert.equal(draft.job.draftId,draft.id)
    assert.equal((await json('/v1/project')).id,before.id)
    for (const id of [draft.job.id, stale.job.id]) {
      let job = await json('/v1/jobs/' + id)
      while (['queued','running'].includes(job.state)) {
        await new Promise(r => setTimeout(r,120))
        job = await json('/v1/jobs/' + id)
      }
      assert.equal(job.state,'succeeded',job.error)
      assert.equal(job.result.proof.width,36)
      const png=await fetch(base+job.result.proof.preview)
      assert.equal(png.status,200)
      assert.match(png.headers.get('content-type'),/^image\/png/)
    }
    assert.equal((await json('/v1/design-drafts')).length,2)
    assert.deepEqual((await json(visible)).map(d=>d.id),[stale.id,draft.id])
    const applied = await json('/v1/design-drafts/' + draft.id + '/apply',{base:before.id})
    assert.equal(applied.project.asset,asset)
    assert.equal(applied.project.title,'Draft test art')
    assert.equal(applied.canUndo,true)
    assert.deepEqual(await json(visible),[])
    assert.deepEqual(await json('/v1/design-drafts?readyFor='+applied.id),[])
    assert.equal((await json('/v1/design-drafts/' + stale.id + '/apply',{base:applied.id},409)).code,'stale_revision')
    const undone = await json('/v1/project/undo',{base:applied.id})
    assert.deepEqual(undone.project,before.project)
    await json('/v1/design-drafts/' + stale.id + '/dismiss',{})
    assert.deepEqual(await json('/v1/design-drafts'),[])
    assert.equal((await json('/v1/project')).id,undone.id)
    const html = await fetch(base+'/?review=1').then(r=>r.text())
    const bundle = html.match(/src="([^"]+\.js)"/)?.[1]
    assert.ok(bundle)
    const client=await fetch(new URL(bundle,base)).then(r=>r.text())
    assert.ok(client.includes('Compare options') && client.includes('Keep current') && client.includes('Use this option'))
    assert.ok(!client.includes('Propose image') && !client.includes('Draft to review'))
  } finally {
    if (child.exitCode === null) { const done = once(child,'exit');child.kill();await done }
    await rm(data,{recursive:true,force:true})
  }
})

