import { FileUp, Radio, RotateCcw, X } from 'lucide-react'
import type { Spool } from '../shared/project'
import { catalogSpools, spoolProfile } from './filament-catalog'

function ramp(family: string, names: string[]) {
  return names.map(name => spoolProfile(catalogSpools.find(s => s.family === family && s.label === name)!))
}

export const palettes = [
  {name:'Mono', spools:ramp('PLA Basic',['Black','Dark Gray','Light Gray','Jade White'])},
  {name:'Warm', spools:ramp('PLA Matte',['Dark Chocolate','Terracotta','Caramel','Desert Tan'])},
  {name:'Cool', spools:ramp('PLA Matte',['Dark Blue','Marine Blue','Ice Blue','Ivory White'])},
]

export function samePalette(a: Spool[], b: Spool[]) {
  return a.length === b.length && a.every((s,i) =>
    (s.enabled !== false) === (b[i].enabled !== false) &&
    JSON.stringify(spoolProfile(s)) === JSON.stringify(spoolProfile(b[i])))
}

export function PaletteRows({spools,ams=false}:{spools:readonly (Spool|undefined)[];ams?:boolean}) {
  return <ol className="palette-rows">{spools.map((spool,i)=>
    <li key={i} data-inactive={!spool || spool.enabled===false}>
      <span className="palette-row-number">{ams?'A':''}{i+1}</span>
      <span className="palette-row-chip" style={spool?{backgroundColor:spool.color}:undefined} aria-hidden="true"/>
      <span className="palette-row-name" title={spool?.name}>{spool?.name ?? 'Not imported'}</span>
      {spool?.enabled===false && <span>Off</span>}
    </li>)}</ol>
}

export function PaletteOptions({spools,previous,busy,onApply,onRestore,onRead,onFile,onClose}:{
  spools:Spool[]; previous?:Spool[]; busy:boolean; onApply:(spools:Spool[])=>void;
  onRestore:()=>void; onRead:(target:HTMLButtonElement)=>void; onFile:(target:HTMLButtonElement)=>void; onClose:()=>void
}) {
  return <section className="spool-picker" id="palette-options" aria-label="Palette options" onKeyDown={e=>{
    if(e.key==='Escape' && !busy){e.stopPropagation();onClose()}
  }}>
    <header className="panel-heading">
      <h2>Current palette</h2>
      <button type="button" className="icon-button" title="Close" aria-label="Close palette options" onClick={onClose}><X size={17} aria-hidden="true"/></button>
    </header>
    <PaletteRows spools={spools}/>
    <div className="palette-options-actions">
      <button type="button" className="button ghost" disabled={busy} onClick={e=>onRead(e.currentTarget)}><Radio size={15} aria-hidden="true"/> Read AMS</button>
      <button type="button" className="button ghost" disabled={busy} onClick={e=>onFile(e.currentTarget)}><FileUp size={15} aria-hidden="true"/> Import 3MF</button>
    </div>
    <h3 id="suggested-palettes">Suggested</h3>
    <div className="palette-presets" role="group" aria-labelledby="suggested-palettes">
      {palettes.map(palette=><button key={palette.name} type="button" className="spool-choice"
        disabled={busy} aria-pressed={samePalette(spools,palette.spools)} onClick={()=>onApply(palette.spools)}>
        <div className="palette-ramp" aria-hidden="true">{palette.spools.map(s=><i key={s.name} style={{backgroundColor:s.color}}/>)}</div>
        <span>{palette.name}</span>
      </button>)}
    </div>
    <button type="button" className="quiet" disabled={busy || !previous || samePalette(spools,previous)}
      onClick={onRestore}><RotateCcw size={15} aria-hidden="true"/> Restore previous palette</button>
  </section>
}
