import JSZip from 'jszip'
import type {Spool} from '../shared/project'

export const paletteUploadLimit = 20 * 1024 * 1024
const settingsLimit = 256 * 1024
const settingsPath = 'Metadata/project_settings.config'

export async function importBambuPalette(bytes:Buffer) {
  if (bytes.length > paletteUploadLimit) throw new Error('The .3mf is over 20 MB. Save a small Bambu project with the desired Project Filaments, then try again.')
  let settings: unknown
  try {
    // Read only the settings member. Never extract files to disk, import G-code, or execute presets.
    const zip = await JSZip.loadAsync(bytes)
    const member = zip.file(settingsPath)
    if (!member || Object.keys(zip.files).length > 4096) throw new Error('No project settings')
    const chunks:Buffer[] = []
    let size = 0
    const stream = member.nodeStream('nodebuffer')
    // JSZip's Node stream is readable-stream v2 and does not support async iteration.
    await new Promise<void>((resolve,reject) => {
      stream.on('error',reject)
      stream.on('end',resolve)
      stream.on('data',(chunk:Buffer) => {
        size += chunk.length
        if (size > settingsLimit) {
          stream.pause()
          stream.destroy()
          reject(new Error('Settings are oversized'))
          return
        }
        chunks.push(chunk)
      })
    })
    settings = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, ''))
  } catch {
    throw new Error('This file has no readable Bambu project palette. Use File > Save Project in Bambu Studio to save a .3mf, not an STL or geometry-only export.')
  }

  const project = settings as {filament_colour?:unknown;filament_type?:unknown} | null
  const colors = project?.filament_colour
  const types = project?.filament_type
  if (!Array.isArray(colors) || !Array.isArray(types) || colors.length !== types.length || colors.length === 0) {
    throw new Error('This project has no complete filament palette. Check Project Filaments in Bambu Studio and save the project again.')
  }
  // A saved Bambu project does not reliably identify physical trays. On a synced
  // four-tray setup Studio can append the external spool after the main four.
  // Cut off extras before filtering by material so an appended PLA never takes
  // the place of a non-PLA or unknown entry among the first four.
  const mainColors = colors.slice(0, 4)
  const skippedExtra = colors.length - mainColors.length
  const spools: Spool[] = []
  mainColors.forEach((value,index)=>{
    if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(value) || String(types[index]).trim().toUpperCase() !== 'PLA') return
    spools.push({name:'PLA '+(index+1),color:value.toUpperCase(),optics:.25,density:1.24,source:'approximate',enabled:true})
  })
  if (!spools.length) throw new Error('No PLA colors found in the first four Project Filaments. Confirm the PLA colors in Bambu Studio, or save a copy with the PLA colors you want in its first four entries.')
  return {source:'bambu-project' as const, spools, skipped:colors.length-spools.length, skippedExtra}
}
