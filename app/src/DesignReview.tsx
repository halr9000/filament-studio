import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { DesignDraft, Proof } from '../shared/project'

function PrintOption({label, proof}: {label:string; proof?:Proof}) {
  return <figure className="review-card">
    <figcaption><strong>{label}</strong></figcaption>
    {proof ? <>
      <img src={proof.preview} alt={label+' print preview'} draggable={false} />
      <p>{proof.width} × {proof.height} mm · {proof.grams.reduce((a,b)=>a+b,0).toFixed(1)} g est. · {proof.swaps} {proof.swaps===1?'swap':'swaps'}</p>
    </> : <div className="review-empty" role="status">Preparing the current print preview…</div>}
  </figure>
}

export function DesignOptions({options,currentProof,onKeep,onUse}: {
  options:DesignDraft[]; currentProof?:Proof; onKeep:()=>void; onUse:(id:string)=>Promise<void>
}) {
  const [selected,setSelected]=useState<string>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const heading=useRef<HTMLHeadingElement>(null)
  const option=options.find(d=>d.id===selected) ?? options[0]
  useEffect(()=>{heading.current?.focus()},[])
  if(!option) return null
  return <section className="design-review design-options" aria-labelledby="design-options-title">
    <header className="review-toolbar">
      <h2 id="design-options-title" tabIndex={-1} ref={heading}>Compare print options</h2>
      {options.length>1 && <label className="field options-select">Option
        <select value={option.id} disabled={busy} onChange={e=>{setSelected(e.target.value);setError('')}}>
          {options.map(d=><option key={d.id} value={d.id}>{d.project.title}</option>)}
        </select>
      </label>}
    </header>
    <div className="review-pair">
      <PrintOption label="Current print" proof={currentProof}/>
      <PrintOption label={option.project.title} proof={option.job.result?.proof}/>
    </div>
    {option.note && <p className="options-note">{option.note}</p>}
    {error && <p className="review-warning" role="alert">{error}</p>}
    <div className="review-actions">
      <button type="button" className="button ghost" disabled={busy} onClick={onKeep}><ArrowLeft size={16} aria-hidden="true"/> Keep current</button>
      <button type="button" className="button primary" disabled={busy} onClick={async()=>{
        setError('');setBusy(true)
        try {await onUse(option.id)} catch (e) {setError(e instanceof Error?e.message:String(e))}
        finally {setBusy(false)}
      }}>{busy?'Applying…':'Use this option'}</button>
    </div>
  </section>
}

