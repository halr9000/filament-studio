import { exampleIds, examples } from '../shared/examples'
import { exampleProject } from './demo/examples'
import express from 'express'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, readFileSync } from 'node:fs'
import { writeFile, rename } from 'node:fs/promises'
import { resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { Worker } from 'node:worker_threads'
import sharp from 'sharp'
import { parse } from 'yaml'
import { z } from 'zod'

import { type DesignDraft, type Job, type Revision } from '../shared/project'
import { projectSchema, spoolSchema } from '../shared/schema'
import { bambuStatus, openBambu } from './bambu'
import { AmsError, createAmsSession } from './bambu-ams'
import { importBambuPalette, paletteUploadLimit } from './bambu-palette'

const data = resolve(process.env.FILAMENT_STUDIO_DATA_DIR || 'data')
const assetPath = resolve(data, 'assets')
const artifactPath = resolve(data, 'artifacts')
const studioPath = resolve('dist')
if (!existsSync(resolve(studioPath, 'index.html'))) throw new Error('Install or build Filament Studio before starting it.')
for (const folder of [assetPath, artifactPath]) mkdirSync(folder, { recursive: true })
const db = new DatabaseSync(resolve(data, 'studio.sqlite'))
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS revision (
    id INTEGER PRIMARY KEY, parent INTEGER, created TEXT NOT NULL, project TEXT NOT NULL,
    action TEXT NOT NULL, undo_target INTEGER
  );
  CREATE TABLE IF NOT EXISTS job (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, request_key TEXT UNIQUE, payload TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS design_draft (
    id TEXT PRIMARY KEY, base INTEGER NOT NULL, created TEXT NOT NULL, note TEXT NOT NULL,
    project TEXT NOT NULL, job_id TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS bambu_preference (
    id INTEGER PRIMARY KEY CHECK (id=1), target TEXT NOT NULL, skip_guide INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS saved_spool (
    name TEXT NOT NULL COLLATE NOCASE, color TEXT NOT NULL COLLATE NOCASE, updated TEXT NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (name, color)
  );
`)

type Row = { id: number; parent: number | null; created: string; project: string; action: string; undo_target: number | null }
const revisions = db.prepare('SELECT * FROM revision ORDER BY id DESC LIMIT 1')
const byId = db.prepare('SELECT * FROM revision WHERE id = ?')
const addRevision = db.prepare('INSERT INTO revision(parent, created, project, action, undo_target) VALUES (?, ?, ?, ?, ?) RETURNING *')
const revision = (row: Row): Revision => ({id: row.id, parent: row.parent, created: row.created, project: JSON.parse(row.project), action: row.action})
const current = () => revisions.get() as Row

async function assetWrite(name: string, data: Buffer) {
  const file = resolve(assetPath, name)
  if (existsSync(file)) return
  const temp = `${file}.${randomUUID()}.tmp`
  await writeFile(temp, data)
  await rename(temp, file)
}

async function importAsset(raw: Buffer) {
  const png = raw.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  const jpeg = raw.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
  if (!png && !jpeg) throw new Error('Choose a PNG or JPEG image.')
  const image = sharp(raw, { limitInputPixels: 16_000_000, failOn: 'error' })
  const {format} = await image.metadata()
  if (!['png', 'jpeg'].includes(format ?? '')) throw new Error('Choose a PNG or JPEG image.')
  const {data: normalized, info} = await image.autoOrient().toColourspace('srgb').ensureAlpha().png().toBuffer({resolveWithObject: true})
  const id = createHash('sha256').update(raw).digest('hex')
  await assetWrite(id + '.original', raw)
  await assetWrite(id + '.png', normalized)
  return { id, width: info.width, height: info.height }
}

const sampleProjects = {
  arch: exampleProject('arch',(await importAsset(readFileSync(new URL('./demo/'+examples.arch.file,import.meta.url)))).id),
  portrait: exampleProject('portrait',(await importAsset(readFileSync(new URL('./demo/'+examples.portrait.file,import.meta.url)))).id)
}
const sampleAssets = new Set(Object.values(sampleProjects).map(project=>project.asset))
if (!current()) addRevision.get(null, new Date().toISOString(), JSON.stringify(sampleProjects.arch), 'Opened Delicate Arch demo', null)
const currentResponse = (row: Row) => {
  const value = revision(row)
  return {...value, canUndo: row.undo_target !== null, isSample: sampleAssets.has(value.project.asset)}
}

const loadJob = db.prepare('SELECT payload FROM job WHERE id = ?')
const jobByKey = db.prepare('SELECT payload FROM job WHERE request_key = ?')
const saveJob = db.prepare('UPDATE job SET payload = ? WHERE id = ?')
const parseJob = (row: unknown): Job | undefined => row ? JSON.parse((row as {payload:string}).payload) : undefined
const putJob = (job: Job) => saveJob.run(JSON.stringify(job), job.id)
type DraftRow = { id: string; base: number; created: string; note: string; project: string; job_id: string; closed: number }
const draftById = db.prepare('SELECT * FROM design_draft WHERE id = ?')
const readyOptionsByBase = db.prepare('SELECT * FROM design_draft WHERE closed = 0 AND base = ? ORDER BY rowid DESC LIMIT 30')
const openDrafts = db.prepare('SELECT * FROM design_draft WHERE closed = 0 ORDER BY rowid DESC LIMIT 30')
const addDraft = db.prepare('INSERT INTO design_draft (id, base, created, note, project, job_id) VALUES (?, ?, ?, ?, ?, ?)')
const closeDraft = db.prepare('UPDATE design_draft SET closed = 1 WHERE id = ?')
const insertJob = db.prepare('INSERT INTO job(id, revision, request_key, payload) VALUES (?, ?, ?, ?)')
function draftResponse(row: DraftRow): DesignDraft {
  return {id: row.id, base: row.base, created: row.created, note: row.note, project: JSON.parse(row.project), job: parseJob(loadJob.get(row.job_id))!}
}
function transaction<T>(body: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = body()
    db.exec('COMMIT')
    return value
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
const queue: string[] = []
let active: { id: string; worker: Worker } | undefined
for (const row of db.prepare('SELECT payload FROM job ORDER BY rowid').iterate()) {
  const job = parseJob(row)!
  if (job.state === 'running' || job.state === 'queued') {
    putJob({...job, state: 'queued', progress: 0})
    queue.push(job.id)
  }
}

function pump() {
  if (active) return
  const id = queue.shift()
  if (!id) return
  const job = parseJob(loadJob.get(id))
  if (!job || job.state !== 'queued') return pump()
  const draft = job.draftId ? draftById.get(job.draftId) as DraftRow | undefined : undefined
  const project = draft ? JSON.parse(draft.project) : revision(byId.get(job.revision) as Row).project
  const worker = new Worker(new URL('./worker-bootstrap.mjs', import.meta.url), {
    workerData: {job, project, folder: artifactPath, source: resolve(assetPath, project.asset + '.png')}
  })
  active = { id, worker }
  Object.assign(job, {state: 'running', progress: .1})
  putJob(job)
  const finish = (state: Job['state'], fields: Partial<Job> = {}) => {
    if (active?.id !== id) return
    putJob({...job, ...fields, state, progress: state === 'succeeded' ? 1 : job.progress})
    active = undefined
    worker.terminate().finally(pump)
  }
  worker.on('message', message => {
    if (active?.id !== id) return
    if (message.result) return finish('succeeded', {result: message.result})
    if (message.error) return finish('failed', {error: message.error})
    job.progress = message.progress
    putJob(job)
  })
  worker.on('error', error => finish('failed', { error: error.message }))
  worker.on('exit', () => finish('failed', { error: 'The proof worker stopped early. Start a new job.' }))
}

const api = express()
api.disable('x-powered-by')
api.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff')
  // Keep native launch privileges on loopback, including when Pinokio embeds the UI.
  if (!/^(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(req.get('host') || '')) return res.sendStatus(403)
  const origin = req.get('origin')
  if (origin && !['GET', 'HEAD'].includes(req.method)) {
    try {
      if (new URL(origin).host !== req.get('host')) return res.status(403).json({code: 'invalid_origin', error: 'Use the studio from its own address.'})
    } catch {
      return res.status(403).json({code: 'invalid_origin', error: 'Invalid request origin.'})
    }
  }
  next()
})
api.get('/openapi.json', (_req, res) => res.json(parse(readFileSync(resolve('openapi.yaml'), 'utf8'))))
api.post('/v1/assets', express.raw({ type: ['image/png', 'image/jpeg'], limit: '20mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(415).json({code: 'invalid_image', error: 'Choose a PNG or JPEG image.'})
  try {
    res.status(201).json(await importAsset(req.body))
  } catch {
    res.status(422).json({code: 'invalid_image', error: 'The image could not be decoded. Use a PNG or JPEG under 16 megapixels.'})
  }
})
api.get('/v1/assets/:id', (req,res) => {
  const id=req.params.id
  if(!/^[a-f0-9]{64}$/.test(id)) return res.sendStatus(404)
  const path=resolve(assetPath,id+'.png')
  if(!existsSync(path)) return res.sendStatus(404)
  res.set('Cache-Control','private, max-age=31536000, immutable')
  res.type('png').sendFile(path)
})
api.post('/v1/bambu/import-palette', express.raw({type:'application/octet-stream',limit:paletteUploadLimit,inflate:false}), async (req,res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length)
    return res.status(415).json({code:'missing_bambu_project',error:'Choose a Bambu Studio .3mf project file.'})
  try { res.json(await importBambuPalette(req.body)) }
  catch (error) { res.status(422).json({code:'invalid_bambu_palette',error:error instanceof Error ? error.message : 'Could not read the project palette.'}) }
})
api.use(express.json({limit: '128kb'}))
const ams = createAmsSession()
api.use('/v1/bambu/ams', (req,res,next) => {
  res.set('Cache-Control','no-store')
  if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(req.get('host') ?? '') ||
      req.get('sec-fetch-site') === 'cross-site') {
    return res.status(403).json({code:'ams_local_only',error:'Connect to the AMS from Filament Studio on this computer.'})
  }
  next()
})
const amsAddress = z.object({ip:z.string().trim().min(7).max(15)}).strict()
const amsCredentials = amsAddress.extend({
  serial:z.string().trim().length(15),accessCode:z.string().min(1).max(16)
}).strict()
function amsReply(res: express.Response, run: () => unknown) {
  return Promise.resolve().then(run).then(value => res.json(value), error => {
    if(error instanceof AmsError) return res.status(error.status).json({code:error.code,error:error.message})
    // Never include arbitrary network/credential negotiation details in logs or responses.
    return res.status(503).json({code:'ams_unavailable',error:'Couldn’t read AMS colors. Check the printer connection.'})
  })
}
api.get('/v1/bambu/ams/discover', (_req,res) => amsReply(res,async () => ({printers:await ams.discover()})))
api.post('/v1/bambu/ams/check', (req,res) => {
  const input = amsAddress.safeParse(req.body)
  if(!input.success) return res.status(422).json({code:'invalid_lan_ip',error:'Enter the P1S’s local IPv4 address.'})
  return amsReply(res,() => ams.check(input.data.ip))
})
api.post('/v1/bambu/ams/connect', (req,res) => {
  const input = amsCredentials.safeParse(req.body)
  if(!input.success) return res.status(422).json({code:'invalid_ams_credentials',error:'Enter the checked printer’s serial and LAN access code.'})
  delete req.body.accessCode
  return amsReply(res,() => ams.connect(input.data.ip,input.data.serial,input.data.accessCode))
})
api.get('/v1/bambu/ams', (_req,res) => amsReply(res,() => ams.snapshot()))
api.post('/v1/bambu/ams/refresh', (_req,res) => amsReply(res,() => ams.refresh()))
api.delete('/v1/bambu/ams', (_req,res) => {ams.disconnect();res.sendStatus(204)})
api.get('/v1/spools', (_req, res) => {
  const rows = db.prepare('SELECT payload FROM saved_spool ORDER BY updated DESC LIMIT 100').all() as {payload:string}[]
  res.json(rows.map(row => JSON.parse(row.payload)))
})
api.post('/v1/spools', (req, res) => {
  const parsed = spoolSchema.safeParse(req.body)
  if (!parsed.success) return res.status(422).json({code: 'invalid_spool', error: 'Enter a spool name and color.'})
  const spool = parsed.data
  db.prepare(`INSERT INTO saved_spool VALUES (?, ?, ?, ?)
    ON CONFLICT(name, color) DO UPDATE SET updated=excluded.updated, payload=excluded.payload`)
    .run(spool.name, spool.color, new Date().toISOString(), JSON.stringify(spool))
  res.status(200).json(spool)
})
const bambuPrefs = db.prepare('SELECT target, skip_guide FROM bambu_preference WHERE id=1')
api.get('/v1/bambu', (_req,res) => {
  const previous = bambuPrefs.get() as {target:string;skip_guide:number}|undefined
  const status = bambuStatus()
  res.json({...status, preferred:status.targets.some(t=>t===previous?.target) ? previous?.target : undefined,
    skipGuide:!!previous?.skip_guide})
})
api.put('/v1/bambu/preferences', (req,res) => {
  const value=z.object({target:z.string().max(30),skipGuide:z.boolean()}).strict().safeParse(req.body)
  if (!value.success || !bambuStatus().targets.some(t=>t===value.data.target))
    return res.status(422).json({code:'invalid_preset',error:'Select an installed, supported printer preset.'})
  db.prepare('INSERT OR REPLACE INTO bambu_preference(id,target,skip_guide) VALUES (1,?,?)')
    .run(value.data.target,Number(value.data.skipGuide))
  res.json(value.data)
})
api.get('/v1/providers', async (_req, res) => {
  const port = Number(process.env.COMFYUI_PORT || 8188)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return res.json({comfyUi: 'unavailable'})
  try {
    const response = await fetch(`http://127.0.0.1:${port}/system_stats`, {signal: AbortSignal.timeout(1000), redirect: 'error'})
    const stats = response.ok ? await response.json() : undefined
    res.json({comfyUi: stats?.system && Array.isArray(stats?.devices) ? 'detected' : 'unavailable', port})
  } catch {
    res.json({comfyUi: 'unavailable', port})
  }
})
api.get('/v1/project', (_req, res) => {
  res.json(currentResponse(current()))
})
api.get('/v1/project/events', (req, res) => {
  const after = Math.max(0, Number(req.query.after) || 0)
  const rows = db.prepare('SELECT * FROM revision WHERE id > ? ORDER BY id LIMIT 100').all(after) as Row[]
  res.json({ events: rows.map(revision), cursor: rows.at(-1)?.id ?? after })
})
const exactRevision = z.number().int().positive()
const update = z.object({base: exactRevision, project: projectSchema, action: z.enum(['Edited canvas', 'Edited artwork', 'Edited decal', 'Changed print mode', 'Edited AMS slots', 'Imported artwork', 'Applied pattern'])})
api.put('/v1/project', (req, res) => {
  const parsed = update.safeParse(req.body)
  if (!parsed.success) return res.status(422).json({code: 'invalid_project', error: parsed.error.issues[0].message})
  const { base, project, action } = parsed.data
  const here = current()
  if (base !== here.id) return res.status(409).json({code: 'stale_revision', error: 'The project changed in another tab. Reload the studio.'})
  if (!existsSync(resolve(assetPath, project.asset + '.png'))) return res.status(404).json({code: 'missing_asset', error: 'Import the artwork again.'})
  res.json(currentResponse(addRevision.get(here.id, new Date().toISOString(), JSON.stringify(project), action, here.id) as Row))
})
api.post('/v1/project/reset', (req, res) => {
  const base = exactRevision.safeParse(req.body?.base)
  const here = current()
  if (!base.success || base.data !== here.id) return res.status(409).json({code: 'stale_revision', error: 'The project changed in another tab. Reload the studio.'})
  const sample=z.enum(exampleIds).default('arch').safeParse(req.body?.sample)
  if(!sample.success)return res.status(422).json({code:'invalid_sample',error:'Choose Delicate Arch or Mona Lisa.'})
  const project=sampleProjects[sample.data]
  if (isDeepStrictEqual(revision(here).project, project)) return res.json(currentResponse(here))
  res.json(currentResponse(addRevision.get(here.id, new Date().toISOString(), JSON.stringify(project), 'Reset to defaults', here.id) as Row))
})
api.post('/v1/project/undo', (req, res) => {
  const base = exactRevision.safeParse(req.body?.base)
  const here = current()
  if (!base.success || base.data !== here.id) return res.status(409).json({code: 'stale_revision', error: 'The project changed in another tab. Reload the studio.'})
  if (here.undo_target === null) return res.status(422).json({code: 'nothing_to_undo', error: 'There are no edits to undo.'})
  const target = byId.get(here.undo_target) as Row
  res.json(currentResponse(addRevision.get(here.id, new Date().toISOString(), target.project, 'Undid edit', target.undo_target) as Row))
})
api.get('/v1/design-drafts', (req, res) => {
  res.set('Cache-Control', 'no-store')
  if (req.query.readyFor !== undefined) {
    const raw=req.query.readyFor
    const base=typeof raw==='string' && /^[1-9][0-9]{0,14}$/.test(raw) ? Number(raw) : NaN
    if(!Number.isSafeInteger(base)) return res.status(422).json({code:'invalid_revision',error:'Provide a valid revision.'})
    const options=(readyOptionsByBase.all(base) as DraftRow[]).map(draftResponse).filter(d=>d.job.state==='succeeded' && d.job.result?.proof)
    return res.json(base===current().id ? options : [])
  }
  res.json((openDrafts.all() as DraftRow[]).map(draftResponse))
})
api.post('/v1/design-drafts', (req, res) => {
  const parsed = z.object({base: exactRevision, project: projectSchema, note: z.string().trim().max(360).default('')}).strict().safeParse(req.body)
  if (!parsed.success) return res.status(422).json({code: 'invalid_draft', error: parsed.error.issues[0].message})
  const {base, project, note} = parsed.data
  if (base !== current().id) return res.status(409).json({code: 'stale_revision', error: 'The design changed. Start the proposal from the current version.'})
  if (!existsSync(resolve(assetPath, project.asset + '.png'))) return res.status(404).json({code: 'missing_asset', error: 'Import the artwork first.'})
  if ((db.prepare('SELECT count(*) AS count FROM design_draft WHERE closed = 0 AND base = ?').get(base) as {count: number}).count >= 30)
    return res.status(409).json({code: 'draft_limit', error: 'There are already 30 options for this design. Dismiss one before adding another.'})
  const id = randomUUID()
  const job: Job = {id: randomUUID(), revision: base, draftId: id, kind: 'preview', state: 'queued', progress: 0}
  transaction(() => {
    addDraft.run(id, base, new Date().toISOString(), note, JSON.stringify(project), job.id)
    insertJob.run(job.id, base, null, JSON.stringify(job))
  })
  queue.push(job.id)
  pump()
  res.status(201).json(draftResponse(draftById.get(id) as DraftRow))
})
api.post('/v1/design-drafts/:id/apply', (req, res) => {
  const row = draftById.get(req.params.id) as DraftRow | undefined
  if (!row || row.closed) return res.status(404).json({code: 'missing_draft', error: 'This draft is no longer open.'})
  const here = current()
  if (req.body?.base !== here.id || row.base !== here.id)
    return res.status(409).json({code: 'stale_revision', error: 'This draft is from an older design and cannot replace your newer edits.'})
  const draft = draftResponse(row)
  if (draft.job.state !== 'succeeded' || !draft.job.result?.proof)
    return res.status(409).json({code: 'draft_not_ready', error: 'Wait for the print proof before applying this draft.'})
  const next = transaction(() => {
    const value = addRevision.get(here.id, new Date().toISOString(), row.project, 'Applied design draft', here.id) as Row
    closeDraft.run(row.id)
    return value
  })
  res.json(currentResponse(next))
})
api.post('/v1/design-drafts/:id/dismiss', (req, res) => {
  const row = draftById.get(req.params.id) as DraftRow | undefined
  if (!row || row.closed) return res.status(404).json({code: 'missing_draft', error: 'This draft is no longer open.'})
  closeDraft.run(row.id)
  res.json({id: row.id, dismissed: true})
})
api.post('/v1/jobs', (req, res) => {
  const parsed = z.object({revision: exactRevision, kind: z.enum(['preview', 'export', 'shuffle', 'bambu']), target: z.string().max(30).optional()}).safeParse(req.body)
  if (!parsed.success) return res.status(422).json({code: 'invalid_job', error: 'Choose a valid revision and job type.'})
  const {revision, kind, target} = parsed.data
  if (kind === 'bambu' && (current().id !== revision || !target || !bambuStatus().targets.includes(target as never)))
    return res.status(409).json({code:'invalid_bambu_target',error:'Load the current revision and select an installed, supported printer preset.'})
  const key = req.get('Idempotency-Key')
  if (key && key.length > 128) return res.status(422).json({code: 'invalid_job', error: 'The idempotency key is too long.'})
  if (key) {
    const existing = parseJob(jobByKey.get(key))
    if (existing && (existing.revision !== revision || existing.kind !== kind || existing.target !== target)) return res.status(409).json({code: 'idempotency_conflict', error: 'That request key belongs to a different job.'})
    if (existing) return res.status(202).location('/v1/jobs/' + existing.id).json(existing)
  }
  if (!byId.get(revision)) return res.status(404).json({code: 'missing_revision', error: 'That revision no longer exists.'})
  const job: Job = {id: randomUUID(), ...parsed.data, progress: 0, state: 'queued'}
  db.prepare('INSERT INTO job(id, revision, request_key, payload) VALUES (?, ?, ?, ?)').run(job.id, job.revision, key ?? null, JSON.stringify(job))
  queue.push(job.id)
  pump()
  res.status(202).location('/v1/jobs/' + job.id).json(job)
})
api.get('/v1/jobs/:id', (req, res) => {
  const job = parseJob(loadJob.get(req.params.id))
  if (!job) return res.status(404).json({code: 'missing_job', error: 'That job no longer exists.'})
  res.json(job)
})
api.post('/v1/jobs/:id/cancel', async (req, res) => {
  const job = parseJob(loadJob.get(req.params.id))
  if (!job) return res.status(404).json({code: 'missing_job', error: 'That job no longer exists.'})
  if (job.kind === 'bambu' && job.state === 'running')
    return res.status(409).json({code:'bambu_preflight_running',error:'Wait for the local slicer check to finish.'})
  if (job.state === 'queued' || job.state === 'running') {
    job.state = 'cancelled'
    putJob(job)
    if (active?.id === job.id) {
      const {worker} = active
      active = undefined
      await worker.terminate()
      pump()
    }
  }
  res.json(job)
})
function bambuFile(id: string) {
  if (!/^[\da-f-]{36}$/.test(id)) return
  const job = parseJob(loadJob.get(id))
  const bambu = job?.state === 'succeeded' && job.result?.bambu
  if (!job || !bambu || !/^[\p{L}\p{N} ._-]+\.3mf$/u.test(bambu.filename)) return
  const saved = byId.get(job.revision) as Row | undefined
  if (!saved) return
  const {width,height} = revision(saved).project
  if (bambu.fitted || (bambu.width!==undefined && (bambu.width!==width || bambu.height!==height))) return
  const file = resolve(artifactPath,id,bambu.filename)
  if (!existsSync(file)) return
  return {file, job, bambu}
}
api.post('/v1/bambu/open', async (req,res) => {
  const entry = req.is('application/json') && typeof req.body?.jobId === 'string' && bambuFile(req.body.jobId)
  if (!entry || entry.job.revision !== current().id)
    return res.status(409).json({code:'stale_handoff',error:'Prepare the current design before opening Bambu Studio.'})
  try { await openBambu(entry.file); res.status(202).json({launched:true}) }
  catch { res.status(503).json({code:'studio_not_opened',error:'Could not open Bambu Studio. Download the project and open it there.'}) }
})
api.get('/v1/artifacts/:name', (req, res) => {
  const name = req.params.name
  const printable = /^([\da-f-]{36})-bambu\.3mf$/.exec(name)
  if (printable) {
    const entry = bambuFile(printable[1])
    if (!entry) return res.sendStatus(404)
    return res.download(entry.file,entry.bambu.filename)
  }
  const match = /^([\da-f-]{36})-(?:source(?:-[0-2])?\.png|proof(?:-[0-2])?\.png|relief\.zip)$/.exec(name)
  const job = match && parseJob(loadJob.get(match[1]))
  const file = resolve(artifactPath, name)
  if (!job || job.state !== 'succeeded' || !existsSync(file)) return res.status(404).json({code: 'missing_artifact', error: 'That download is unavailable.'})
  res.set('Cache-Control', 'private, max-age=31536000, immutable')
  if (name.endsWith('.zip')) return res.download(file, 'filament-studio-recovery.zip')
  res.sendFile(file)
})
api.use('/v1', (_req, res) => res.status(404).json({code: 'not_found', error: 'That studio endpoint does not exist.'}))
api.use(express.static(studioPath))
api.use((error: {status?: number; message?: string}, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (error.status === 413 && _req.path === '/v1/bambu/import-palette')
    return res.status(413).json({code:'palette_file_too_large',error:'The .3mf is over 20 MB. Save a small Bambu project with the desired Project Filaments, then try again.'})
  if (error.status === 415 && _req.path === '/v1/bambu/import-palette')
    return res.status(415).json({code:'unsupported_palette_file',error:'Upload a .3mf project directly, without HTTP compression.'})
  if (error.status === 413) return res.status(413).json({code: 'payload_too_large', error: 'The file is too large. Choose a PNG or JPEG under 20 MB.'})
  if (error.status === 400) return res.status(400).json({code: 'invalid_request', error: 'The request could not be read.'})
  console.error(error.message)
  res.status(500).json({code: 'internal_error', error: 'The studio could not complete that request.'})
})
const server = api.listen(Number(process.env.PORT || 0), '127.0.0.1', () => {
  const address = server.address()
  if (address && typeof address !== 'string') console.log(`http://127.0.0.1:${address.port}`)
  pump()
})
