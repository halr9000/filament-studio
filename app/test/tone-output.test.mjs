import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import sharp from 'sharp'
import { optimize } from '../server/engine.ts'
import { defaultProject } from '../shared/project.ts'

const grayscale = ['#141414', '#626262', '#b4b4b4', '#f9f9f9']
const projectFor = asset => ({
  ...defaultProject, asset, title: 'Tone and relief', width: 37, height: 32,
  frame: 0, mat: 0, shape: 'Rectangle', rotation: 0, fit: 'Fill',
  spools: defaultProject.spools.map((s, i) => ({...s, color: grayscale[i], optics: .14})),
})

async function gradient(color = false) {
  const width = 74, height = 64
  const rgb = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3
      const gray = Math.round(48 + x / (width - 1) * 158)
      rgb[i] = color ? 45 + Math.floor(x / (width - 1) * 160) : gray
      rgb[i+1] = color ? 55 + Math.floor(y / (height - 1) * 114) : gray
      rgb[i+2] = color ? 35 + Math.floor((x+y) / (width + height - 2) * 90) : gray
    }
  }
  return sharp(rgb, {raw: {width, height, channels: 3}}).png().toBuffer()
}

test('detail changes sampling density; all enabled colors override the automatic band cap', async () => {
  const source = await gradient()
  const project = projectFor('a'.repeat(64))
  const results = await Promise.all(['Fast Print', 'Balanced', 'Best Quality'].map(mode => optimize(source, {...project, mode})))
  assert.deepEqual(results.map(x => x.columns), [.85, .58, .42].map(pitch => Math.ceil(project.width / pitch)))
  assert.deepEqual(results.map(x => x.rows), [.85, .58, .42].map(pitch => Math.ceil(project.height / pitch)))
  assert.ok(results[0].proof.layers.length <= 6)
  const slots = result => new Set(result.proof.layers.map(layer => layer.slot))
  assert.ok(slots(results[0]).size <= 3)
  const all = await optimize(source, {...project, mode: 'Fast Print', allColors: true})
  assert.deepEqual([...slots(all)].sort(), [1, 2, 3, 4])
  assert.equal(all.columns, results[0].columns)
  const three = await optimize(source, {...project, mode: 'Fast Print', allColors: true,
    spools: project.spools.map((spool, i) => ({...spool, enabled: i !== 1}))})
  assert.deepEqual([...slots(three)].sort(), [1, 3, 4])
})

test('saved exposure, contrast, and saturation change both proof and relief', {timeout: 60000}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'filament-tone-'))
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {...process.env, PORT: '0', FILAMENT_STUDIO_DATA_DIR: dir}, stdio: ['ignore', 'pipe', 'pipe']
  })
  let logs = ''
  child.stderr.on('data', data => logs += data)
  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(logs || 'No ready URL')), 15000)
      child.once('exit', code => {clearTimeout(timer); reject(new Error('Server exited ' + code + ': ' + logs))})
      child.stdout.on('data', data => {
        const found = String(data).match(/http:\/\/127\.0\.0\.1:\d+/)
        if (found) {clearTimeout(timer); resolve(found[0])}
      })
    })
    async function api(path, method = 'GET', body, status = 200) {
      const response = await fetch(base + path, {method,
        headers: body === undefined ? {} : {'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body)})
      assert.equal(response.status, status, await response.clone().text())
      return response.json()
    }
    async function bytes(path) {
      const response = await fetch(base + path)
      assert.ok(response.ok)
      return Buffer.from(await response.arrayBuffer())
    }
    async function run(revision, kind) {
      let job = await api('/v1/jobs', 'POST', {revision, kind}, 202)
      while (['queued', 'running'].includes(job.state)) {
        await new Promise(resolve => setTimeout(resolve, 80))
        job = await api('/v1/jobs/' + job.id)
      }
      assert.equal(job.state, 'succeeded', job.error || logs)
      return job.result
    }
    const source = await fetch(base + '/v1/assets', {method: 'POST', headers: {'Content-Type': 'image/png'}, body: await gradient(true)})
    assert.equal(source.status, 201)
    const {id: asset} = await source.json()
    let state = await api('/v1/project')
    async function save(project, action = 'Edited artwork') {
      state = await api('/v1/project', 'PUT', {base: state.id, project, action})
    }
    async function inspect() {
      const {proof} = await run(state.id, 'preview')
      const {download} = await run(state.id, 'export')
      const zip = await JSZip.loadAsync(await bytes(download))
      const manifest = JSON.parse(await zip.file('manifest.json').async('string'))
      const mesh = await JSZip.loadAsync(await zip.file('relief.3mf').async('nodebuffer'))
      const print = await bytes(proof.preview)
      assert.deepEqual(await zip.file('print-proof.png').async('nodebuffer'), print)
      assert.deepEqual(manifest.estimate.layers, proof.layers)
      assert.equal(manifest.revision, state.id)
      return {
        source: await bytes(proof.original), print, manifest,
        mesh: await mesh.file('3D/3dmodel.model').async('string'),
      }
    }
    const project = {...projectFor(asset), appearance: 'Styled', spools: defaultProject.spools}
    await save(project, 'Imported artwork')
    const baseline = await inspect()
    for (const [field, value] of [['exposure', 30], ['contrast', 50], ['saturation', -100]]) {
      // Compare one control at a time, with the other two at neutral.
      await save({...project, [field]: value})
      const edited = await inspect()
      assert.equal(edited.manifest.project[field], value)
      assert.deepEqual(edited.source, baseline.source, 'The source view shows the original crop')
      assert.notDeepEqual(edited.print, baseline.print, field + ' must change the proof')
      assert.notEqual(edited.mesh, baseline.mesh, field + ' must change the printable geometry')
    }
    await save({...project, exposure: -10, contrast: -50, saturation: 50})
    const styled = await inspect()
    await save({...state.project, appearance: 'Photo only'})
    const plain = await inspect()
    for (const field of ['exposure', 'contrast', 'saturation']) assert.equal(plain.manifest.project[field], 0)
    assert.deepEqual(plain.print, baseline.print, 'Photo only intentionally bypasses tone')
    assert.equal(plain.mesh, baseline.mesh)
    await save({...state.project, appearance: 'Styled'})
    assert.deepEqual(await bytes((await run(state.id, 'preview')).proof.preview), styled.print, 'Styled restores the saved tone')
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill()
      await once(child, 'exit')
    }
    await rm(dir, {recursive: true, force: true})
  }
})
