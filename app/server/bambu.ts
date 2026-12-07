import { constants, existsSync, readFileSync } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import JSZip from 'jszip'
import type { Project } from '../shared/project'
import { findPlateLayout, overlaps, type Box, type PlateGeometry } from '../shared/plate'
import { firstLayer, regularLayer, type optimize } from './engine'
import { reliefMesh } from './export'

const exec = promisify(execFile)
const targets = [
  ['P1S', 'P1S', 'X1C', 'Generic PLA'], ['A1 mini', 'A1 mini', 'A1M', 'Generic PLA @BBL A1M'],
  ['A1', 'A1', 'A1', 'Generic PLA @BBL A1'], ['X1 Carbon', 'X1 Carbon', 'X1C', 'Generic PLA']
] as const
const plate = 'Textured PEI Plate'
type Profile = Record<string, any>
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
const pathFile = (path: string) => existsSync(path)
const pathEnv = (name: string) => process.env[name] && isAbsolute(process.env[name]!) ? process.env[name] : undefined

export function detectBambu() {
  const win = process.platform === 'win32', mac = process.platform === 'darwin'
  const executableName = win ? 'bambu-studio.exe' : mac ? 'BambuStudio' : 'bambu-studio'
  const executables = [
    pathEnv('FILAMENT_STUDIO_BAMBU_EXE'),
    ...(win ? [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA,'Programs')]
      .filter(Boolean).map(base=>join(base!, 'Bambu Studio', executableName)) :
      mac ? ['/Applications', join(homedir(),'Applications')].map(base=>join(base,'BambuStudio.app','Contents','MacOS',executableName)) : []),
    ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(dir=>join(dir, executableName))
  ].filter((p): p is string => !!p)
  for (const executable of executables.filter(pathFile)) {
    const folder = dirname(executable)
    const profiles = [
      pathEnv('FILAMENT_STUDIO_BAMBU_PROFILES'),
      join(folder,'resources','profiles','BBL'),
      join(folder,'..','Resources','profiles','BBL'),
      join(folder,'..','share','BambuStudio','profiles','BBL'),
      '/usr/share/BambuStudio/profiles/BBL', '/usr/share/bambu-studio/profiles/BBL',
      '/opt/bambu-studio/resources/profiles/BBL'
    ].filter((p): p is string => !!p).find(p=>existsSync(join(p,'machine')) && existsSync(join(p,'process')))
    if (!profiles) continue
    const supported = targets.filter(([,machine,process,filament]) =>
      [join(profiles,'machine','Bambu Lab '+machine+' 0.4 nozzle.json'),
        join(profiles,'process','0.08mm Extra Fine @BBL '+process+'.json'),
        join(profiles,'filament',filament+'.json')].every(pathFile))
    if (supported.length) return {executable, profiles, supported}
  }
}

function profile(root:string, kind:string, name:string, seen:string[]=[]):Profile {
  if (!name || /[\\/:]/.test(name) || seen.includes(name) || seen.length > 30) throw new Error('Studio has an invalid preset inheritance chain.')
  const value = readJson(join(root,kind,name+'.json'))
  const parent = [...seen,name]
  const before = value.inherits ? profile(root,kind,value.inherits,parent) : {}
  const include = Array.isArray(value.include) ? value.include : []
  const merged = Object.assign(before,...include.map((file:string)=>profile(root,kind,file,parent)),value)
  delete merged.inherits
  delete merged.include
  return merged
}

export function bambuStatus() {
  const info=detectBambu()
  const conf = process.platform === 'win32' ? join(process.env.APPDATA || homedir(),'BambuStudio','BambuStudio.conf') :
    process.platform === 'darwin' ? join(homedir(),'Library','Application Support','BambuStudio','BambuStudio.conf') :
    join(process.env.XDG_CONFIG_HOME || join(homedir(),'.config'),'BambuStudio','BambuStudio.conf')
  let selected: string | undefined
  try {
    const cfg = JSON.parse(readFileSync(conf,'utf8').replace(/^\uFEFF/,'').replace(/\r?\n#.*[\s\S]*$/,''))
    const names = [cfg.presets?.machine, cfg.presets?.printer, cfg.app?.printer, cfg.app?.current_printer, cfg.app?.user_last_selected_machine].filter(v=>typeof v==='string')
    selected = info?.supported.find(([,machine])=>names.some(n=>n === 'Bambu Lab '+machine+' 0.4 nozzle'))?.[0]
  } catch { /* Studio has not saved a local preset yet. */ }
  const plates:Record<string,PlateGeometry>={}
  for(const [id,machine] of info?.supported ?? []) {
    try { plates[id]=buildPlate(profile(info!.profiles,'machine','Bambu Lab '+machine+' 0.4 nozzle')) }
    catch { /* An unreadable preset still receives the handoff error. */ }
  }
  return {available: !!info, plates, targets: info?.supported.map(([id])=>id) ?? [], selected, plate, nozzle: .4, material: 'PLA'}
}

export function filamentPlan(project: Project, layers: {index:number;slot:number;top:number}[]) {
  const slots = [...new Set(layers.map(layer=>layer.slot))]
  if (!slots.length) throw new Error('There is no printable relief.')
  const colors = slots.map(slot=>project.spools[slot-1].color.toUpperCase())
  const swaps = layers.flatMap((layer,i) => i && layer.slot !== layers[i-1].slot ? [{
    type:'ToolChange', print_z:layer.top, extruder:slots.indexOf(layer.slot)+1,
    color:colors[slots.indexOf(layer.slot)], extra:''
  }] : [])
  return {slots,colors,swaps}
}

const points = (v:unknown):number[][] => Array.isArray(v) ? v.map(p=>String(p).split('x').map(Number))
  .filter(p=>p.length===2 && p.every(Number.isFinite)) : []
function bounds(raw:number[][]):Box {
  if (!raw.length) throw new Error('This Studio preset has no readable plate dimensions.')
  return [Math.min(...raw.map(p=>p[0])),Math.min(...raw.map(p=>p[1])),Math.max(...raw.map(p=>p[0])),Math.max(...raw.map(p=>p[1]))]
}
function buildPlate(machine:Profile):PlateGeometry {
  const bed=bounds(points(machine.printable_area))
  if (bed[2]-bed[0]<100 || bed[3]-bed[1]<100) throw new Error('Unsupported build plate geometry.')
  const ex=points(machine.bed_exclude_area)
  const excluded:Box[]=[]
  for(let i=0;i+3<ex.length;i+=4) {
    const b=bounds(ex.slice(i,i+4)); if (b[2]>b[0] && b[3]>b[1]) excluded.push(b)
  }
  return {bed,excluded}
}

export function safeLayout(machine:Profile,width:number,height:number,multi:boolean) {
  const layout=findPlateLayout(buildPlate(machine),width,height,multi)
  if (!layout) throw new Error('This design does not fit the selected printer at its proofed size.')
  return layout
}

const projectFileName = (title:string) =>
  (title.normalize('NFKC').replace(/[^\p{L}\p{N} ._-]/gu,' ').trim().replace(/[. ]+$/,'').slice(0,65) || 'Relief') + ' - Filament Studio.3mf'

export async function makeBambu(project:Project,result:Awaited<ReturnType<typeof optimize>>,folder:string,id:string,target:string) {
  const info=detectBambu()
  const preset=info?.supported.find(p=>p[0]===target)
  if(!info || !preset) throw new Error('A compatible Bambu Studio installation or printer preset was not found.')
  const [,model,proc,fil]=preset
  const machineName='Bambu Lab '+model+' 0.4 nozzle'
  const machine=profile(info.profiles,'machine',machineName)
  if (!machine.machine_start_gcode || !machine.machine_end_gcode) throw new Error('Studio’s printer preset is missing start or end settings.')
  const process=profile(info.profiles,'process','0.08mm Extra Fine @BBL '+proc)
  const filament=profile(info.profiles,'filament',fil)
  if (!filament.compatible_printers?.includes(machineName)) throw new Error('The selected material preset does not match the printer.')
  if(!filament.filament_type?.every((s:string)=>s==='PLA')) throw new Error('Only stock Generic PLA presets are supported for this handoff.')
  const plan=filamentPlan(project,result.proof.layers)
  const {width,height}=project
  const layout=safeLayout(machine,width,height,Boolean(plan.swaps.length))
  const processOverrides={
    layer_height:String(regularLayer), initial_layer_print_height:String(firstLayer), enable_support:'0',
    sparse_infill_density:'15%', bottom_shell_layers:'12', top_shell_layers:'12', wall_loops:'2',
    enable_prime_tower:plan.swaps.length?'1':'0'
  }
  Object.assign(process,processOverrides)
  const dir=await mkdtemp(join(folder,'bambu-tmp-'))
  const out=join(folder,id)
  const filename=projectFileName(project.title)
  const write=async(file:string,data:Buffer|object)=>{
    const p=join(dir,file); await writeFile(p,Buffer.isBuffer(data)?data:JSON.stringify(data));return p
  }
  async function cli(args:string[],output:string) {
    await mkdir(output,{recursive:true})
    try {
      await exec(info!.executable,['--debug','3','--outputdir',output,...args],{
        cwd:dir,timeout:45000,killSignal:'SIGKILL',windowsHide:true,maxBuffer:1024*1024
      })
    } catch (exception) {
      const report=join(output,'result.json')
      let detail=''
      try {const result=readJson(report); detail=String(result.error_string || '')} catch { /* no structured diagnostic */ }
      const failure=exception as {code?:number|string;stderr?:string;signal?:string}
      console.warn('Bambu CLI failed', {phase:output.endsWith('slice')?'preflight':'project',code:failure.code,signal:failure.signal,detail, stderr:failure.stderr?.slice(-1800)})
      if(output.endsWith('slice') && /out(?:side| of)|overlap|collision|boundary|not (?:on|fully inside)|wipe tower|prime tower/i.test(detail))throw new Error('Bambu Studio could not verify this plate at the proofed size. Nothing was opened.')
      throw new Error('Bambu Studio could not prepare this project.'+(detail ? ' '+detail.slice(0,180) : ' Try the recovery ZIP or confirm the installed presets.'))
    }
    const report=join(output,'result.json')
    const data=readJson(report)
    if(data.return_code !== 0) throw new Error('Bambu Studio rejected the plate: '+String(data.error_string || 'slice failed').slice(0,180))
    return data
  }
  try {
    const [mesh,m,p,f,s]=await Promise.all([
      reliefMesh(project,result,'stl').then(buffer=>write('Relief.stl',buffer)),
      write('machine.json',machine), write('process.json',process), write('pla.json',filament),
      write('swaps.json',{mode:'MultiAsSingle',gcodes:plan.swaps})
    ])
    const build=join(dir,'project')
    await cli(['--curr-bed-type',plate,'--load-settings',m+';'+p,'--load-filaments',
      plan.slots.map(()=>f).join(';'),'--filament-colour',plan.colors.join(';'),
      '--load-custom-gcodes',s,'--arrange','1','--orient','0','--export-3mf','project.3mf',mesh],build)
    const file=join(build,'project.3mf')
    const zip=await JSZip.loadAsync(await readFile(file))
    const entry=zip.file('Metadata/project_settings.config')
    const modelFile=zip.file('3D/3dmodel.model')
    if(!entry || !modelFile) throw new Error('Studio did not generate an editable project.')
    const settings=JSON.parse(await entry.async('string'))
    if(settings.printer_model!==machine.printer_model || settings.layer_height!==String(regularLayer) ||
      settings.initial_layer_print_height!==String(firstLayer) || settings.curr_bed_type!==plate)
      throw new Error('Studio did not preserve the selected printer, plate or layer heights.')
    settings.wipe_tower_x=[String(layout.x)]; settings.wipe_tower_y=[String(layout.y)]
    // CLI output otherwise keeps stock preset IDs but drops the override markers on GUI reopen.
    const differences=Array.from({length:plan.slots.length+2},(_,i)=>settings.different_settings_to_system?.[i] || '')
    differences[0]=[...new Set([...differences[0].split(';').filter(Boolean),...Object.keys(processOverrides)])].join(';')
    settings.different_settings_to_system=differences
    const xml=await modelFile.async('string')
    const items=[...xml.matchAll(/<item\b[^>]*\btransform="([^"]+)"/g)]
    if (items.length!==1) throw new Error('Studio did not create a single editable plate.')
    const transform=items[0][1].trim().split(/\s+/).map(Number)
    if(transform.length!==12 || transform.some(n=>!Number.isFinite(n)) ||
      transform.slice(0,9).some((n,i)=>Math.abs(n-(i%4===0?1:0))>.0001)) throw new Error('Studio changed the relief orientation.')
    transform[9]=layout.cx;transform[10]=layout.cy
    zip.file('3D/3dmodel.model',xml.replace(items[0][0],items[0][0].replace(items[0][1],transform.join(' '))))
    zip.file('Metadata/project_settings.config',JSON.stringify(settings))
    await writeFile(file,await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}))
    const sliced=join(dir,'slice')
    const checked=await cli(['--slice','1','--export-3mf','check.gcode.3mf',file],sliced)
    const slicedPlate=checked.sliced_plates?.[0]
    if(slicedPlate?.warning_message && /out(?:side| of)|overlap|collision|boundary|wipe tower|prime tower/i.test(String(slicedPlate.warning_message)))throw new Error('Bambu Studio reported a plate fit warning. Nothing was opened.')
    if(!slicedPlate || slicedPlate.warning_message || slicedPlate.layer_filament_change!==plan.swaps.length) {
      throw new Error('Studio preflight could not verify the color changes or reported a plate warning.')
    }
    const slicedZip=await JSZip.loadAsync(await readFile(join(sliced,'check.gcode.3mf')))
    const layoutFile=slicedZip.file('Metadata/plate_1.json')
    const layoutProof=layoutFile && JSON.parse(await layoutFile.async('string'))
    const footprints=(layoutProof?.bbox_objects ?? []) as {name:string;bbox:Box}[]
    const hasTower=footprints.some(p=>p.name==='wipe_tower')
    if (footprints.length !== (plan.swaps.length?2:1) || hasTower!==Boolean(plan.swaps.length) ||
      footprints.some(({bbox:b})=>!Array.isArray(b) || b.length!==4 || b.some(n=>!Number.isFinite(n)) ||
        b[0]<layout.bed[0]+1 || b[1]<layout.bed[1]+1 || b[2]>layout.bed[2]-1 || b[3]>layout.bed[3]-1 ||
        layout.excluded.some(e=>overlaps(e,b))) ||
      (hasTower && overlaps(footprints[0].bbox,footprints[1].bbox))) {
      throw new Error('The sliced relief or prime tower did not fit. Nothing was opened.')
    }
    const gcode=await readFile(join(sliced,'plate_1.gcode'),'utf8')
    let layerHeight=0
    const changes:{layer:number;extruder:number}[]=[]
    for(const line of gcode.split(/\r?\n/)){
      const z=line.match(/^; Z_HEIGHT:\s*([\d.]+)/); if(z) layerHeight=Number(z[1])
      const tool=line.match(/^T([0-3])\s*$/); if(tool && layerHeight>0) changes.push({layer:layerHeight,extruder:Number(tool[1])+1})
    }
    if(changes.length!==plan.swaps.length || changes.some((c,i)=>Math.abs(c.layer-plan.swaps[i].print_z)>.001 || c.extruder!==plan.swaps[i].extruder))
      throw new Error('The sliced color swaps did not match the design.')
    await mkdir(out,{recursive:true})
    await rename(file,join(out,filename))
    const lines=(slicedPlate.filaments as {id:number;total_used_g:number}[]|undefined) ?? []
    return { filename, width, height, fitted:false, target, plate, nozzle:.4, seconds:Number(slicedPlate.total_predication) || null, swaps:plan.swaps.length,
      filaments:plan.slots.map((slot,i)=>({number:i+1,paletteSlot:slot,name:project.spools[slot-1].name,color:plan.colors[i],
        grams:lines.find(v=>v.id===i+1)?.total_used_g ?? null})),
      download:'/v1/artifacts/'+id+'-bambu.3mf' }
  } finally { await rm(dir,{recursive:true,force:true}).catch(()=>{}) }
}

export async function openBambu(file:string) {
  const info=detectBambu()
  if(!info) throw new Error('Bambu Studio is no longer detected.')
  await access(file,constants.R_OK)
  const mac=process.platform==='darwin'
  const child=spawn(mac?'/usr/bin/open':info.executable,mac?['-a',resolve(dirname(info.executable),'../..'),file]:[file],
    {stdio:'ignore',detached:true})
  await new Promise<void>((yes,no)=>{child.once('error',no);child.once('spawn',yes)})
  child.unref()
}


