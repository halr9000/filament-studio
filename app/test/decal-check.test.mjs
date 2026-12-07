import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { optimize } from '../server/engine.ts'
import { defaultProject } from '../shared/project.ts'

const project = overrides => ({ ...defaultProject, asset: 'a'.repeat(64), width: 40, height: 40,
  shape: 'Rectangle', mat: 0, frame: 0, decal: true, ...overrides })
const fixture = content => sharp(Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">' + content + '</svg>'
)).png().toBuffer()
const body = '<rect x="10" y="10" width="45" height="55" fill="#745127"/>'
const dust = '<rect x="85" y="80" width="3" height="3" fill="#ffeaea"/>'

test('an empty thresholded cutout gets an actionable transparent proof; keeping and restoring the background are reversible', async () => {
  const source = await fixture('<g opacity=".3">' + body + '</g>')
  const original = project({ alpha: 128 })
  const empty = await optimize(source, original)
  assert.deepEqual(empty.proof.decalIssue, { kind: 'empty', pieces: 0, blocked: true })
  assert.deepEqual(empty.proof.layers, [])
  assert.ok((await sharp(empty.preview).raw().toBuffer()).every(channel => channel === 0))
  const repaired = await optimize(source, { ...original, decal: false })
  assert.equal(repaired.proof.decalIssue, undefined)
  assert.ok(repaired.proof.layers.length > 0)
  assert.deepEqual((await optimize(source, { ...original, decal: true })).preview, empty.preview)
})

test('detached tiny material blocks, healthy separate islands warn, and ordinary silhouettes pass', async () => {
  const fragile = await optimize(await fixture(body + dust), project({ allColors: true }))
  assert.deepEqual(fragile.proof.decalIssue, { kind: 'fragile', pieces: 2, blocked: true })
  const multi = await optimize(await fixture(body + '<rect x="65" y="70" width="25" height="20" fill="#ffeaea"/>'), project())
  assert.deepEqual(multi.proof.decalIssue, { kind: 'separate', pieces: 2, blocked: false })
  const clean = await optimize(await fixture(body), project())
  assert.equal(clean.proof.decalIssue, undefined)
  const speckOnly = await optimize(await fixture(dust), project({ allColors: true }))
  assert.deepEqual(speckOnly.proof.decalIssue, { kind: 'fragile', pieces: 1, blocked: true })
})

test('workers refuse unsafe native and recovery exports, but multi-part cutouts can export', { timeout: 30000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'filament-decal-'))
  try {
    const source = join(folder, 'source.png')
    const output = join(folder, 'artifacts')
    await mkdir(output)
    const run = kind => new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../server/worker-bootstrap.mjs', import.meta.url), {
        execArgv: [], workerData: { job: { id: 'decal-test', revision: 1, kind, target: 'P1S' },
          folder: output, project: project(), source }
      })
      worker.on('message', message => { if (message.result || message.error) resolve(message) })
      worker.on('error', reject)
      worker.on('exit', () => reject(new Error('Worker exited before producing a response')))
    })
    await writeFile(source, await fixture(body + dust))
    assert.match((await run('bambu')).error, /too small to print/)
    assert.match((await run('export')).error, /too small to print/)
    await writeFile(source, await fixture(''))
    assert.match((await run('export')).error, /cutout is empty/)
    assert.deepEqual(await readdir(output), [])
    await writeFile(source, await fixture(body + '<rect x="65" y="70" width="25" height="20" fill="#ffeaea"/>'))
    assert.match((await run('export')).result.download, /relief\.zip$/)
  } finally {
    await rm(folder, {recursive: true, force: true, maxRetries: 4, retryDelay: 100})
  }
})
