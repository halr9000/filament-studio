import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, FileUp, KeyRound, Radio, RefreshCw, Save, X } from 'lucide-react'
import type { Spool } from '../shared/project'
import { PaletteRows } from './PaletteOptions'

type Printer = {ip:string;serial:string;name?:string}
type Tray = {index:number;state:'loaded'|'empty'|'unknown';color?:string;material?:string}
type Snapshot = Printer & {slots:Tray[];skippedExternal?:boolean}
type Imported = {spools:Spool[];skipped:number;skippedExtra?:number}
type Method = 'live'|'file'
const api='/v1/bambu/ams'
const CHOICES={live:['Printer','Access code','Colors'],file:['Sync','Save','Colors']}
const IP=/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/
const plausibleIp=(address:string)=>IP.test(address) && address.split('.').every(part=>Number(part)<=255)

async function send<T>(path:string,method='GET',body?:object|File,signal?:AbortSignal):Promise<T> {
  const raw=body instanceof File
  const response=await fetch(path,{method,signal,headers:body?{'Content-Type':raw?'application/octet-stream':'application/json'}:undefined,
    body: raw?body:body?JSON.stringify(body):undefined})
  if(response.status===204)return undefined as T
  const data=await response.json().catch(()=>null)
  if(!response.ok)throw new Error(data?.error || 'Could not complete the request.')
  return data
}

function layout(snapshot:Snapshot) {
  return Array.from({length:4},(_,index)=>{
    const slot=snapshot.slots.find(s=>s.index===index)
    if(slot?.state!=='loaded' || !slot.color || !/^#[\da-f]{6}$/i.test(slot.color) || !/^PLA\b/i.test(slot.material ?? ''))return undefined
    return {name:(slot.material ?? 'PLA')+' '+slot.color.toUpperCase(),color:slot.color.toUpperCase(),density:1.24,optics:.32,source:'approximate' as const}
  })
}

export function PaletteGuide({method,onClose,onApply}:{method:Method;onClose:()=>void;onApply:(spools:(Spool|undefined)[])=>Promise<void>}) {
  const live=method==='live'
  const modal=useRef<HTMLDialogElement>(null)
  const filePicker=useRef<HTMLInputElement>(null)
  const heading=useRef<HTMLHeadingElement>(null)
  const inflight=useRef<AbortController|undefined>(undefined)
  const [step,setStep]=useState(0)
  const [pending,setPending]=useState('')
  const [error,setError]=useState('')
  const [printers,setPrinters]=useState<Printer[]>([])
  const [ip,setIP]=useState('')
  const [printer,setPrinter]=useState<Printer>()
  const [code,setCode]=useState('')
  const [snapshot,setSnapshot]=useState<Snapshot>()
  const [imported,setImported]=useState<Imported>()
  const [fileName,setFileName]=useState('')
  const [discovered,setDiscovered]=useState(false)
  const preview=live?(snapshot?layout(snapshot):[]):(imported?.spools ?? [])
  const usable=preview.filter(Boolean).length
  const skipExtra=live?(snapshot?.skippedExternal?'External roll ignored.':''):(imported?.skippedExtra?'Entries after 4 ignored.':'')
  const ignored=live?snapshot?.slots.some(s=>s.state==='loaded' && !layout(snapshot)[s.index]):(imported && imported.skipped>(imported.skippedExtra ?? 0))
  useEffect(()=>{
    modal.current?.showModal()
    if(live)void run('Looking for printers…',async signal=>{
      let paired:Snapshot|undefined
      try {paired=await send<Snapshot>(api,'GET',undefined,signal)} catch {/* not paired yet */}
      if(paired){
        setPrinter(paired)
        setIP(paired.ip)
        setStep(2)
        setSnapshot(await send<Snapshot>(api+'/refresh','POST',undefined,signal))
      } else {
        try {const res=await send<{printers:Printer[]}>(api+'/discover','GET',undefined,signal);setPrinters(res.printers);if(res.printers.length===1)setIP(value=>value || res.printers[0].ip)}
        finally {setDiscovered(true)}
      }
    })
    return ()=>inflight.current?.abort()
  },[])
  useEffect(()=>{if(step>0)heading.current?.focus()},[step])

  async function run(label:string,work:(signal:AbortSignal)=>Promise<void>) {
    inflight.current?.abort()
    const action=new AbortController()
    inflight.current=action
    setPending(label)
    setError('')
    try { await work(action.signal) }
    catch(e){if(!action.signal.aborted)setError(e instanceof Error?e.message:'Try again.')}
    finally {if(!action.signal.aborted)setPending('')}
  }
  function check(address=ip){
    if(!plausibleIp(address.trim())){setError('Enter a local IPv4 address.');return}
    void run('Checking address…',async signal=>{
      const checked=await send<Printer>(api+'/check','POST',{ip:address.trim()},signal)
      setPrinter(checked)
      setCode('')
      setStep(1)
    })
  }
  function read(){
    if(!printer || !code.trim())return
    void run('Reading AMS…',async signal=>{
      const state=await send<Snapshot>(api+'/connect','POST',{ip:printer.ip,serial:printer.serial,accessCode:code.trim()},signal)
      setSnapshot(state);setCode('');setStep(2)
    })
  }
  function readFile(selected:File){
    if(!/\.3mf$/i.test(selected.name)){setError('Choose a Bambu Studio 3MF.');return}
    if(selected.size>20_000_000){setError('Choose a 3MF under 20 MB.');return}
    void run('Reading 3MF…',async signal=>{
      setImported(await send<Imported>('/v1/bambu/import-palette','POST',selected,signal))
      setFileName(selected.name);setStep(2)
    })
  }
  const fileInput=<input ref={filePicker} hidden type="file" accept=".3mf" onChange={e=>{
    const selected=e.currentTarget.files?.[0]
    e.currentTarget.value=''
    if(selected)readFile(selected)
  }}/>
  const close=()=>{modal.current?.close();onClose()}
  return <dialog ref={modal} className="bambu-guide palette-guide" aria-labelledby="palette-guide-title"
    onCancel={e=>{e.preventDefault();close()}}>
    <header className="panel-heading">
      {live?<Radio size={18} aria-hidden="true"/>:<FileUp size={18} aria-hidden="true"/>}
      <h2 id="palette-guide-title">{live?'Read AMS':'Import Bambu palette'}</h2>
      <button type="button" className="icon-button" onClick={close} aria-label="Close palette guide" title="Close"><X size={17} aria-hidden="true"/></button>
    </header>
    <ol className="bambu-steps palette-steps" aria-label="Setup steps">
      {CHOICES[method].map((label,i)=><li key={label} aria-current={step===i?'step':undefined}><span>{i+1}</span>{label}</li>)}
    </ol>
    {fileInput}
    <div className="palette-guide-step">
      {step===0 && (live?<form id="palette-address" onSubmit={e=>{e.preventDefault();check()}}>
        {printers.length>0?<div className="palette-printers" aria-label="Discovered printers">
          {printers.map(p=><button type="button" className="button ghost" key={p.ip} disabled={!!pending}
            aria-pressed={p.ip===ip} onClick={()=>{setIP(p.ip);check(p.ip)}}><Radio size={15} aria-hidden="true"/>{p.name || 'Bambu P1S'} <span>{p.ip}</span></button>)}
        </div>:discovered&&<p className="muted">No printer found automatically.</p>}
        <label className="field">Printer IP address<input value={ip} placeholder="192.168.1.20" inputMode="decimal"
          autoComplete="off" spellCheck={false} onChange={e=>{setIP(e.currentTarget.value);setError('')}}/></label>
        <p className="muted">On the P1S, open <strong>Settings → Network</strong>.</p>
      </form>:<div className="palette-instruction">
        <RefreshCw size={23} aria-hidden="true"/>
        <div><h3 ref={heading} tabIndex={-1}>Sync in Bambu Studio</h3><p>In <strong>Prepare</strong>, choose <strong>Sync info → Overwrite</strong>.</p></div>
      </div>)}
      {step===1 && (live?<form id="palette-code" onSubmit={e=>{e.preventDefault();read()}}>
        <h3 ref={heading} tabIndex={-1}>P1S <span className="muted">{printer?.ip}</span></h3>
        <p className="muted">Serial ends in {printer?.serial.slice(-6)}</p>
        <label className="field">LAN access code<input type="password" value={code} maxLength={16} autoComplete="off" spellCheck={false}
          onChange={e=>{setCode(e.currentTarget.value);setError('')}} /></label>
        <p className="muted"><KeyRound size={14} aria-hidden="true"/> Find it under <strong>Settings → Network</strong> on the printer.</p>
        <p className="muted">Read-only. Pairing lasts up to 30 minutes.</p>
      </form>:<div className="palette-instruction">
        <Save size={23} aria-hidden="true"/>
        <div><h3 ref={heading} tabIndex={-1}>Save a Bambu Studio project</h3><p>Use <strong>File → Save Project As</strong>, then choose the .3mf here.</p></div>
      </div>)}
      {step===2 && <>
        <h3 ref={heading} tabIndex={-1}>{live?'AMS trays':fileName}</h3>
        <PaletteRows spools={Array.from({length:4},(_,i)=>preview[i])} ams={live}/>
        {(skipExtra || ignored) && <p className="muted">{skipExtra}{skipExtra && ignored?' ':''}{ignored?'Only known PLA colors are imported.':''}</p>}
        {!usable && !pending && !error && <p className="muted">No PLA colors found. Check the tray settings in Bambu Studio.</p>}
      </>}
    </div>
    <div className="palette-guide-status" role={error?'alert':'status'}>{error || pending}</div>
    <div className="bambu-actions palette-guide-actions">
      {step>0 && <button type="button" className="button ghost" disabled={!!pending}
        onClick={()=>{setError('');setCode('');setImported(undefined);setSnapshot(undefined);setStep(live?0:step-1)}}><ArrowLeft size={15} aria-hidden="true"/> {live?'Change printer':'Back'}</button>}
      {live && step===2 && <button type="button" className="button ghost" disabled={!!pending}
        onClick={()=>void run('Refreshing…',async signal=>{
          setSnapshot(undefined)
          setSnapshot(await send<Snapshot>(api+'/refresh','POST',undefined,signal))
        })}><RefreshCw size={15} aria-hidden="true"/> Refresh</button>}
      {step===0 && (live?<button type="submit" className="button primary" form="palette-address" disabled={!!pending || !ip.trim()}>Check address <ArrowRight size={15} aria-hidden="true"/></button>
        :<button type="button" className="button primary" onClick={()=>setStep(1)}>Next <ArrowRight size={15} aria-hidden="true"/></button>)}
      {step===1 && (live?<button type="submit" className="button primary" form="palette-code" disabled={!!pending || !code.trim()}><Radio size={15} aria-hidden="true"/> Read trays</button>
        :<button type="button" className="button primary" disabled={!!pending} onClick={()=>filePicker.current?.click()}><FileUp size={15} aria-hidden="true"/> Choose 3MF</button>)}
      {step===2 && <button type="button" className="button primary" disabled={!!pending || !usable}
        onClick={()=>void run('Updating palette…',()=>onApply(preview))}><Check size={15} aria-hidden="true"/> Use colors</button>}
    </div>
  </dialog>
}
