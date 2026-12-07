import { parentPort, workerData } from 'node:worker_threads'
import { readFile, writeFile, rename } from 'node:fs/promises'
import type { Job, Project } from '../shared/project'
import { optimize } from './engine'
import { makeBambu } from './bambu'
import { renderedProject } from '../shared/appearance'
import { recoveryPackage } from './export'
import { ensureDecalExportable } from './decal-check'

const {job, project, folder, source} = workerData as {job: Job; project: Project; folder: string; source: string}
const output = async (name: string, data: Buffer) => {
  const temp = `${folder}/${job.id}-${name}.tmp`
  await writeFile(temp, data)
  await rename(temp, `${folder}/${job.id}-${name}`)
  return `/v1/artifacts/${job.id}-${name}`
}

async function run() {
  const artwork = await readFile(source)
  if (job.kind === 'shuffle') {
    const candidates = []
    const rim = Math.min(project.width, project.height) / 9
    for (const [index, pattern] of (['Rings', 'Weave', 'Strata'] as const).entries()) {
      const variant: Project = { ...project, decal: false, shape: 'Rounded', radius: rim, frame: 0,
        mat: Math.min(18, rim), pattern }
      const {proof, original, preview} = await optimize(artwork, variant)
      candidates.push({project: variant, proof: {...proof,
        original: await output(`source-${index}.png`, original),
        preview: await output(`proof-${index}.png`, preview)}})
      parentPort!.postMessage({ progress: (index + 1) / 4 })
    }
    return { candidates }
  }
  const result = await optimize(artwork, project)
  parentPort!.postMessage({ progress: .65 })
  if (job.kind === 'bambu' || job.kind === 'export') ensureDecalExportable(result.proof.decalIssue)
  if (job.kind === 'bambu') return {bambu: await makeBambu(project,result,folder,job.id,job.target!)}
  if (job.kind === 'export') {
    return {download: await output('relief.zip', await recoveryPackage(renderedProject(project), job.revision, result))}
  }
  const [original, preview] = await Promise.all([
    output('source.png', result.original), output('proof.png', result.preview)
  ])
  return { proof: {...result.proof, original, preview} }
}

run().then(result => parentPort!.postMessage({ result }), error => {
  parentPort!.postMessage({ error: error instanceof Error ? error.message : 'The job failed.' })
})
