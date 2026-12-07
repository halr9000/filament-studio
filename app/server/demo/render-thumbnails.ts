import { mkdir, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { exampleIds, examples } from '../../shared/examples'
import { exampleProject } from './examples'
import { optimize } from '../engine'

const out=new URL('../../public/examples/',import.meta.url)
await mkdir(out,{recursive:true})
for(const id of exampleIds) {
  const input=await readFile(new URL(examples[id].file,import.meta.url))
  const project=exampleProject(id,'a'.repeat(64))
  const {preview,proof}=await optimize(input,project)
  const write=(name:string,bytes:Buffer)=>sharp(bytes).resize({height:380,withoutEnlargement:true})
    .webp({quality:86}).toFile(fileURLToPath(new URL(id+'-'+name+'.webp',out)))
  await Promise.all([write('proof',preview),write('source',input)])
  console.log(id,proof.swaps)
}
