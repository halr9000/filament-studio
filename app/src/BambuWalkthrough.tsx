import { useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'

const steps = [
  {key:'slice',label:'Slice',alt:'Slice plate in the upper-right toolbar.',
    text:<>Click <strong>Slice plate</strong> and check the preview for warnings.</>},
  {key:'spools',label:'Match spools',alt:'Print plate in the toolbar and the AMS choices under Filament.',
    text:<>Click <strong>Print plate</strong>. Match each project color to its loaded AMS spool. Project numbers are not AMS slots.</>},
  {key:'send',label:'Send',alt:'Send in the lower-right corner of the print dialog.',
    text:<>Check the printer, plate type, and that the build plate is clear. Click <strong>Send</strong> in Bambu Studio.</>},
] as const

export function BambuWalkthrough({remember,onRemember,onCancel,onOpen,canOpen,blocked}: {
  remember:boolean;onRemember:(remember:boolean)=>void;onCancel:()=>void;onOpen:()=>void;canOpen:boolean;blocked?:string
}) {
  const [active,setActive]=useState(0)
  const tabs=useRef<(HTMLButtonElement|null)[]>([])
  const last=steps.length-1
  function show(index:number,focus=false) {
    setActive(index)
    if(focus)tabs.current[index]?.focus()
  }
  return <>
    <div className="bambu-steps" role="tablist" aria-label="Bambu Studio steps" onKeyDown={e=>{
      const next=e.key==='ArrowRight'?(active+1)%steps.length:e.key==='ArrowLeft'?(active+last)%steps.length:e.key==='Home'?0:e.key==='End'?last:null
      if(next!==null){e.preventDefault();show(next,true)}
    }}>
      {steps.map((item,i)=>
        <button ref={el=>{tabs.current[i]=el}} type="button" role="tab" key={item.key} id={'bambu-tab-'+item.key}
          aria-selected={i===active} aria-controls={'bambu-step-'+item.key} tabIndex={i===active?0:-1} onClick={()=>show(i)}>
          <span aria-hidden="true">{i+1}</span>{item.label}
        </button>
      )}
    </div>
    {steps.map((item,i)=><section className="bambu-step" role="tabpanel" key={item.key} id={'bambu-step-'+item.key}
      aria-labelledby={'bambu-tab-'+item.key} hidden={i!==active} tabIndex={i===active?0:-1}>
      {i===active && <>
        <picture>
          <source media="(prefers-reduced-motion: reduce)" srcSet={'/bambu-guide/'+item.key+'.png'}/>
          <img src={'/bambu-guide/'+item.key+'.gif'} alt={item.alt} width={720} height={345}/>
        </picture>
        <p>{item.text}</p>
      </>}
    </section>)}
    {blocked && <p className="bambu-blocked" role="status">{blocked}</p>}
    <div className="bambu-walkthrough-footer">
      <label className="bambu-check"><input type="checkbox" checked={remember} onChange={e=>onRemember(e.target.checked)} /> Don’t show again</label>
      <div className="bambu-actions">
        {active===0?<button type="button" className="button ghost" onClick={onCancel}>Cancel</button>:
          <button type="button" className="button ghost" onClick={()=>show(active-1,true)}><ArrowLeft size={15} aria-hidden="true"/> Back</button>}
        {active===last
          ? <button type="button" className="button primary" disabled={!canOpen} onClick={onOpen}>Open in Bambu Studio <ExternalLink size={15} aria-hidden="true"/></button>
          : <button type="button" className="button primary" onClick={()=>show(active+1,true)}>Next <ArrowRight size={15} aria-hidden="true"/></button>}
      </div>
    </div>
  </>
}
