import type { Project } from './project'

function colorDistance(a:string,b:string) {
  return [1,3,5].reduce((sum,i)=>sum+(parseInt(a.slice(i,i+2),16)-parseInt(b.slice(i,i+2),16))**2,0)
}

export function paletteColors(p:Pick<Project,'spools'>) {
  return p.spools.flatMap((spool,i)=>spool.enabled===false?[]:[{slot:i+1,spool}])
}

export function borderColor(p:Pick<Project,'spools'|'matColor'|'frameColor'|'matColorSlot'|'frameColorSlot'|'matAccentSlot'>,kind:'mat'|'frame'|'accent') {
  const available=paletteColors(p)
  if(kind==='accent'){
    const explicit=available.find(c=>c.slot===p.matAccentSlot)
    if(explicit)return explicit
    const background=borderColor(p,'mat')
    const frame=borderColor(p,'frame')
    if(colorDistance(frame.spool.color,background.spool.color)>0)return frame
    return available.reduce((best,c)=>colorDistance(c.spool.color,background.spool.color)>colorDistance(best.spool.color,background.spool.color)?c:best,background)
  }
  const slot=kind==='mat'?p.matColorSlot:p.frameColorSlot
  const color=kind==='mat'?p.matColor:p.frameColor
  const explicit=available.find(c=>c.slot===slot)
  if(explicit)return explicit
  // A removed color falls back to the nearest remaining color. For old projects
  // without a palette reference, use their saved RGB value to find the match.
  const target=slot ? p.spools[slot-1]?.color ?? color : color
  return available.reduce((nearest,c)=>colorDistance(c.spool.color,target)<colorDistance(nearest.spool.color,target)?c:nearest,available[0])
}

