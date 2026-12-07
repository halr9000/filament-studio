import { Grid3X3, Palette } from 'lucide-react'
import { modes, type Project } from '../shared/project'
import { printModes } from '../shared/print-modes'

const modeCopy = {
  'Fast Print': { label:'Fast', note:'Coarser detail, fewer layers' },
  Balanced: { label:'Balanced', note:'Medium detail and layer count' },
  'Best Quality': { label:'Fine', note:'Finer detail, more layers' }
} as const

function DetailGrid({pitch}:{pitch:number}) {
  const n=Math.round(2.7 / pitch)
  const unit=24/n
  return <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true">
    {Array.from({length:n*n},(_,i)=>{
      const x=i%n,y=Math.floor(i/n)
      return y>=n-1-Math.floor((x+.5)*.75) ?
        <rect key={i} x={x*unit+.35} y={y*unit+.35} width={unit-.7} height={unit-.7} fill="currentColor"
          opacity={y===n-1-Math.floor((x+.5)*.75) ? .62 : 1}/> : null
    })}
  </svg>
}

export function PrintChoices({project, used, disabled, onMode, onColors}:{
  project:Project; used?:ReadonlySet<number>; disabled:boolean;
  onMode:(mode:Project['mode'])=>void; onColors:(all:boolean)=>void
}) {
  const enabled=project.spools.map((spool,index)=>({spool,slot:index+1})).filter(({spool})=>spool.enabled!==false)
  return <>
    <fieldset className="print-choice-group" disabled={disabled}>
      <legend><Grid3X3 size={15} aria-hidden="true"/> Print detail</legend>
      <div className="detail-choices">
        {modes.map(mode=><button key={mode} type="button" className="design-choice" aria-pressed={project.mode===mode}
          title={modeCopy[mode].note} onClick={()=>{if(project.mode!==mode)onMode(mode)}}>
          <DetailGrid pitch={printModes[mode].pitch}/><span>{modeCopy[mode].label}</span>
        </button>)}
      </div>
      <p className="muted detail-note">{modeCopy[project.mode].note}</p>
    </fieldset>
    <fieldset className="print-choice-group" disabled={disabled}>
      <legend><Palette size={15} aria-hidden="true"/> Print colors</legend>
      <div className="color-choices">
        <button type="button" className="button ghost" aria-pressed={!project.allColors} title={`Use up to ${Math.min(enabled.length,printModes[project.mode].bands)} colors as needed`} onClick={()=>{if(project.allColors)onColors(false)}}>Auto</button>
        <button type="button" className="button ghost" aria-pressed={!!project.allColors} title="Use every enabled palette color" onClick={()=>{if(!project.allColors)onColors(true)}}>Use all</button>
      </div>
      <div className="color-result">
        <div className="plan-swatches" aria-hidden="true">
          {enabled.map(({spool,slot})=><i key={slot} style={{backgroundColor:spool.color}} data-omitted={used?.has(slot)===false}
            title={spool.name+(used?.has(slot)===false?' (unused)':'')}/>)}
        </div>
        <span aria-live="polite">{used ? `${used.size} of ${enabled.length} used` : 'Updating proof'}</span>
      </div>
    </fieldset>
  </>
}
