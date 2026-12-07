import { pastedImage, readClipboardImage } from './clipboard-image'
import { Welcome } from './Welcome'
import { type ExampleId } from '../shared/examples'
import '@fontsource-variable/dm-sans'
import './studio.css'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownToLine, ArrowLeftRight, ChevronDown, ClipboardPaste, ImagePlus, Layers3, Printer,
  Scissors, SlidersHorizontal, Sparkles, SquareDashed, Undo2, X } from 'lucide-react'
import { modes, type DesignDraft, type Job, type Project, type Proof, type Revision, type Spool } from '../shared/project'
import { SpoolPicker } from './SpoolPicker'
import { DesignOptions } from './DesignReview'
import { SourceCrop } from './SourceCrop'
import { renderedProject } from '../shared/appearance'
import { fitPrintSize, resizeDecoration, roundMm } from '../shared/print-size'
import { findPlateLayout, plateSize, type PlateGeometry } from '../shared/plate'
import { BambuWalkthrough } from './BambuWalkthrough'
import { DesignControls } from './DesignControls'
import { spoolProfile } from './filament-catalog'

type BambuStatus = {available:boolean;targets:string[];plates?:Record<string,PlateGeometry>;selected?:string;preferred?:string;skipGuide:boolean}
type Current = Revision & { canUndo: boolean; isSample: boolean }
type Action = 'Edited canvas' | 'Edited artwork' | 'Edited decal' | 'Changed print mode' | 'Edited AMS slots' | 'Imported artwork' | 'Applied pattern'
type Panel = 'Canvas' | 'Artwork' | 'Decal' | 'Print'
type View = 'Compare' | 'Original' | 'Print proof'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'The studio could not complete the request.')
  return body
}
const json = (method: string, body: unknown) => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
})
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0)

function SelectField<T extends string>({ label, value, values, onEdit }: {
  label: string; value: T; values: readonly T[]; onEdit: (value: T) => void
}) {
  return <label className="field">{label}<select value={value} onChange={e => onEdit(e.target.value as T)}>
    {values.map(option => <option key={option}>{option}</option>)}
  </select></label>
}

function Slider({label,value,min,max,onEdit}: {label:string;value:number;min:number;max:number;onEdit:(value:number)=>void}) {
  const [draft, setDraft] = useState(value)
  const submitted = useRef(value)
  useEffect(() => { setDraft(value); submitted.current = value }, [value])
  const commit = (next: number) => {
    if (next !== submitted.current) { submitted.current = next; onEdit(next) }
  }
  return <label className="slider">
    <span>{label}<output>{draft}</output></span>
    <input type="range" min={min} max={max} value={draft} onChange={e => setDraft(e.target.valueAsNumber)}
      onPointerUp={e => commit(e.currentTarget.valueAsNumber)} onKeyUp={e => commit(e.currentTarget.valueAsNumber)}
      onBlur={e => commit(e.currentTarget.valueAsNumber)} />
  </label>
}

function Board({label,proof,pending}: {label:string; proof?:Proof; pending?:boolean}) {
  return <figure className="board proof-board" style={{'--art-ratio': proof ? proof.width/proof.height : 1} as CSSProperties}>
    <figcaption><span><Printer size={16} aria-hidden="true"/> {label}</span><small>{pending ? 'Updating' : 'Printed colors'}</small></figcaption>
    <div className="art-sleeve">
      {proof ? <img src={proof.preview} draggable={false} alt="Predicted filament colors and relief with print settings" width={Math.round(proof.width*10)} height={Math.round(proof.height*10)} style={{aspectRatio:proof.width+' / '+proof.height}}/> :
        <div className="art-placeholder"><ImagePlus size={28} aria-hidden="true"/></div>}
    </div>
  </figure>
}

function Studio() {
  const [current, setCurrent] = useState<Current>()
  const welcomeKey='filament-studio:welcome-seen'
  const [welcome,setWelcome]=useState(()=>{
    const params=new URLSearchParams(location.search)
    return params.has('welcome') || (!params.has('options') && !params.has('review') && !localStorage.getItem(welcomeKey))
  })
  const [openingExample,setOpeningExample]=useState<ExampleId>()
  function enterEditor() {
    localStorage.setItem(welcomeKey,'1')
    const url=new URL(location.href)
    if(url.searchParams.has('welcome')){
      url.searchParams.delete('welcome')
      history.replaceState(history.state,'',url)
    }
    setWelcome(false)
  }
  const currentRef = useRef<Current>(undefined)
  const [proof, setProof] = useState<{ revision: number; data: Proof }>()
  const [previewJob, setPreviewJob] = useState<Job>()
  const [actionJob, setActionJob] = useState<Job>()
  const [actionPending, setActionPending] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [view, setView] = useState<View>('Compare')
  const [availableOptions,setAvailableOptions]=useState<{revision:number;items:DesignDraft[]}>()
  const [optionsOpen,setOptionsOpen]=useState(false)
  const optionsEntry=useRef<HTMLButtonElement>(null)
  const initialOptionLink=useRef(new URLSearchParams(location.search).has('options') || new URLSearchParams(location.search).has('review'))
  const [remoteVersion, setRemoteVersion] = useState<Current>()
  const [panel, setPanel] = useState<Panel>('Canvas')
  const [sizeLocked, setSizeLocked] = useState(() => localStorage.getItem('filament-studio:lock-ratio') !== 'false')
  function lockSize(enabled:boolean) {
    setSizeLocked(enabled)
    localStorage.setItem('filament-studio:lock-ratio',String(enabled))
  }
  const [dockOpen, setDockOpen] = useState(false)
  const [slotOpen, setSlotOpen] = useState<number>()
  const [optimisticSpool, setOptimisticSpool] = useState<{ index: number; spool: Spool }>()
  const [bambu,setBambu] = useState<BambuStatus>()
  const [target,setTarget] = useState('')
  const selectedPlate=bambu?.plates?.[target]
  async function selectPrinter(next:string) {
    setTarget(next)
    try {await request('/v1/bambu/preferences',json('PUT',{target:next,skipGuide}))}
    catch (e) {explain(e)}
  }
  const [skipGuide,setSkipGuide] = useState(false)
  const [bambuGuide,setBambuGuide] = useState(false)
  const guideRef = useRef<HTMLDialogElement>(null)
  const [cropBusy,setCropBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const spoolButtons = useRef<(HTMLButtonElement | null)[]>([])
  const toolBody = useRef<HTMLDivElement>(null)
  const revision = current?.id
  const options=availableOptions?.revision===revision ? availableOptions?.items ?? [] : []
  const showingOptions=optionsOpen && options.length>0
  function keepCurrent(){
    setOptionsOpen(false)
    requestAnimationFrame(()=>optionsEntry.current?.focus())
  }
  const project = current?.project
  const reserveTower=(project?.spools.filter(s=>s.enabled!==false).length ?? 0)>1
  const needsFit=Boolean(project && selectedPlate && !findPlateLayout(selectedPlate,project.width,project.height,reserveTower))
  const fittedSize=needsFit && project && selectedPlate ? fitPrintSize(project,selectedPlate,reserveTower) : undefined
  const fitMessage=reserveTower?'Leave room for the prime tower.':'This design is larger than the usable plate.'
  const isFresh = revision !== undefined && revision === proof?.revision && !optimisticSpool && !cropBusy
  const updateCurrent = (next: Current) => {
    if ((currentRef.current?.id ?? 0) > next.id) return
    currentRef.current = next
    setCurrent(next)
    setRemoteVersion(remote => remote && remote.id > next.id ? remote : undefined)
  }
  const explain = (e: unknown) => setError(e instanceof Error ? e.message : String(e))

  useEffect(() => {
    request<BambuStatus>('/v1/bambu').then(s => {
      setBambu(s); setTarget(s.preferred || s.selected || s.targets[0] || '');setSkipGuide(s.skipGuide)
    }).catch(() => setBambu({available:false,targets:[],skipGuide:false}))
    request<Current>('/v1/project').then(updateCurrent).catch(explain)
  }, [])
  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    async function check() {
      try {
        const next = await request<Current>('/v1/project', {cache: 'no-store'})
        if (live && next.id > (currentRef.current?.id ?? 0)) setRemoteVersion(next)
      } catch { /* The next check retries without interrupting an edit. */ }
      if (live) timer = setTimeout(check, 2400)
    }
    timer = setTimeout(check, 2400)
    return () => { live = false; clearTimeout(timer) }
  }, [])
  useEffect(()=>{
    if (!revision) return
    let live=true
    let timer:ReturnType<typeof setTimeout>
    async function check(){
      try{
        const items=await request<DesignDraft[]>('/v1/design-drafts?readyFor='+revision,{cache:'no-store'})
        if(live){
          setAvailableOptions({revision:revision!,items})
          if (!items.length) setOptionsOpen(false)
          else if (initialOptionLink.current) setOptionsOpen(true)
          initialOptionLink.current=false
        }
      }catch { /* The editor stays usable if alternatives cannot be loaded. */ }
      if(live) timer=setTimeout(check,2400)
    }
    void check()
    return ()=>{live=false;clearTimeout(timer)}
  },[revision])
  useEffect(() => {
    if (!revision) return
    let live = true
    let running: Job | undefined
    setPreviewJob(undefined)
    async function preview() {
      try {
        running = await request<Job>('/v1/jobs', json('POST', { revision, kind: 'preview' }))
        while (live && (running.state === 'queued' || running.state === 'running')) {
          setPreviewJob(running)
          await pause(275)
          if (!live) return
          running = await request<Job>('/v1/jobs/' + running.id)
        }
        if (!live) return
        setPreviewJob(running)
        if (running.result?.proof) setProof({ revision: running.revision, data: running.result.proof })
        if (running.state === 'failed') setError(running.error ?? 'The print proof failed.')
      } catch (e) { if (live) explain(e) }
    }
    void preview()
    return () => {
      live = false
      if (running?.state === 'queued' || running?.state === 'running') {
        void request('/v1/jobs/' + running.id + '/cancel', { method: 'POST' }).catch(() => {})
      }
    }
  }, [revision])
  useEffect(() => { toolBody.current?.scrollTo(0, 0) }, [slotOpen, panel])

  async function save(edits: Partial<Project>, action: Action) {
    const base = currentRef.current
    if (!base) return
    const project = {...base.project, ...edits}
    if (project.width !== base.project.width || project.height !== base.project.height) {
      const geometry=resizeDecoration(base.project,project)
      if (edits.radius===undefined) project.radius=geometry.radius
      if (edits.mat===undefined) project.mat=geometry.mat
      if (edits.frame===undefined) project.frame=geometry.frame
    }
    const next = await request<Current>('/v1/project', json('PUT', { base: base.id, project, action }))
    updateCurrent(next)
    setError('')
    setNotice('')
  }
  const changes = useRef(Promise.resolve())
  const edit = (changeset: Partial<Project>, action: Action = 'Edited canvas') => {
    changes.current = changes.current.then(() => save(changeset, action)).catch(explain)
  }
  function changeSlot(index: number, fields: Partial<Project['spools'][number]>) {
    changes.current = changes.current.then(async () => {
      const spools = currentRef.current?.project.spools
      if (spools) await save({spools: spools.map((spool, i) => i === index ? {...spool, ...fields} : spool)}, 'Edited AMS slots')
    }).catch(explain)
  }
  function closeSpool(index: number) {
    setSlotOpen(undefined)
    requestAnimationFrame(() => spoolButtons.current[index]?.focus())
  }
  function chooseSpool(index: number, choice: Spool) {
    const spool = {...spoolProfile(choice),enabled:true}
    const optimistic = { index, spool }
    setOptimisticSpool(optimistic)
    closeSpool(index)
    changes.current = changes.current.then(async () => {
      const spools = currentRef.current?.project.spools
      if (!spools) return
      if (spools[index].enabled===false || JSON.stringify(spoolProfile(spools[index])) !== JSON.stringify(spoolProfile(spool))) {
        await save({spools: spools.map((entry, i) => i === index ? spool : entry)}, 'Edited AMS slots')
      }
    }).catch(explain).finally(() => {
      setOptimisticSpool(value => value === optimistic ? undefined : value)
    })
  }
  async function importImage(image?: File) {
    if (!image || !currentRef.current || busy || restoring || actionPending) return
    setBusy(true)
    setError('')
    try {
      const mime = image.type || (/\.png$/i.test(image.name) ? 'image/png' : 'image/jpeg')
      if (!['image/png','image/jpeg'].includes(mime)) throw new Error('Use a PNG or JPEG image.')
      if (image.size > 20*1024*1024) throw new Error('Use an image under 20 MB.')
      const imported = await request<{id: string; width:number; height:number}>('/v1/assets', { method: 'POST', headers: {'Content-Type': mime}, body: image })
      const title = image.name.replace(/\.[^.]+$/, '').trim().slice(0, 96) || 'Untitled artwork'
      await changes.current
      if (imported.id === currentRef.current?.project.asset) {
        enterEditor()
        setNotice('This photo is already open. Your crop was kept.')
        return
      }
      const scale=100/Math.max(imported.width,imported.height)
      const size=welcome?{width:Math.max(20,roundMm(imported.width*scale)),height:Math.max(20,roundMm(imported.height*scale)),fit:'Fit' as const}:{}
      await save({...size, asset: imported.id, title, exposure: 0, contrast: 0, saturation: 0, offsetX: 0, offsetY: 0, rotation: 0, zoom:1}, 'Imported artwork')
      enterEditor()
    } catch (e) { explain(e) } finally { setBusy(false) }
  }
  async function pasteImage() {
    setError('')
    try {
      if (!navigator.clipboard?.read) throw new Error('Clipboard access is unavailable.')
      const image=await readClipboardImage(await navigator.clipboard.read())
      if(image){await importImage(image);return}
      setError('No PNG or JPEG image on the clipboard. Copy an image and try again.')
    } catch {
      setError('Clipboard access was blocked. Copy an image, then press Ctrl+V or ⌘V here.')
    }
  }
  useEffect(()=>{
    function onPaste(event:ClipboardEvent) {
      if(event.defaultPrevented || !currentRef.current || busy || restoring || actionPending || bambuGuide) return
      if(event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input,textarea,select,[role=textbox]'))) return
      const image=pastedImage(event.clipboardData)
      if(!image)return
      event.preventDefault()
      void importImage(image)
    }
    window.addEventListener('paste',onPaste)
    return ()=>window.removeEventListener('paste',onPaste)
  })
  function restore(kind: 'undo' | 'reset',sample?:ExampleId) {
    if (busy || restoring || actionPending) return
    setOpeningExample(sample)
    setRestoring(true)
    changes.current = changes.current.then(async () => {
      const base = currentRef.current
      if (!base) return
      const next = await request<Current>('/v1/project/' + kind, json('POST', { base: base.id, sample }))
      updateCurrent(next)
      setError('')
      if (kind === 'reset') {
        if (next.id !== base.id) setProof(undefined)
        setView('Compare')
        setPanel('Canvas')
        setDockOpen(false)
        setSlotOpen(undefined)
        setActionJob(undefined)
        enterEditor()
        setNotice('')
      } else {
        setNotice('Edit undone.')
      }
    }).catch(explain).finally(() => {setRestoring(false);setOpeningExample(undefined)})
  }
  useEffect(() => {
    const d=guideRef.current
    if (bambuGuide && d && !d.open) d.showModal()
    else if (!bambuGuide && d?.open) d.close()
  },[bambuGuide])

  async function handoff(selected:string, remember:boolean) {
    if (actionPending || restoring || busy || !selected || needsFit || !isFresh) return
    setBambuGuide(false)
    setActionPending(true)
    setError('')
    setNotice('Preparing Bambu Studio project…')
    try {
      await changes.current
      const base=currentRef.current?.id
      if (!base) return
      await request('/v1/bambu/preferences',json('PUT',{target:selected,skipGuide:remember}))
      setBambu(s => s && {...s,preferred:selected,skipGuide:remember})
      let job=actionJob
      if (!(job?.kind==='bambu' && job.state==='succeeded' && job.revision===base && job.target===selected && !job.result?.bambu?.fitted)) {
        job=await request<Job>('/v1/jobs',json('POST',{revision:base,kind:'bambu',target:selected}))
        setActionJob(job)
        while (job.state==='queued' || job.state==='running') {
          await pause(275)
          job=await request<Job>('/v1/jobs/'+job.id)
          setActionJob(job)
        }
      }
      if(job.state==='cancelled'){setNotice('Bambu handoff cancelled.');return}
      if(!job.result?.bambu) throw new Error(job.error || 'Could not prepare the Bambu project.')
      if (currentRef.current?.id !== job.revision) throw new Error('The artwork changed. Open the current design instead.')
      await request('/v1/bambu/open',json('POST',{jobId:job.id}))
      setNotice('Opened in Bambu Studio.')
    } catch(e) { setNotice('');explain(e) } finally {setActionPending(false)}
  }
  function startHandoff() {
    if (!bambu?.available || !target) {setBambuGuide(true);return}
    if(needsFit){setPanel('Canvas');setDockOpen(true);return}
    if (!bambu.skipGuide || !bambu.preferred) {setBambuGuide(true);return}
    void handoff(target,true)
  }

  async function downloadRecovery() {
    if (!revision || actionPending || restoring) return
    setActionPending(true)
    setError('')
    setNotice('')
    try {
      let job = await request<Job>('/v1/jobs', json('POST', { revision, kind:'export' }))
      setActionJob(job)
      while (job.state === 'queued' || job.state === 'running') {
        await pause(275)
        job = await request<Job>('/v1/jobs/' + job.id)
        setActionJob(job)
      }
      if (job.state === 'cancelled') { setNotice('Job cancelled.'); return }
      if (job.state === 'failed') throw new Error(job.error || 'The job failed.')
      if (job.result?.download) {
        const fresh = job.revision === currentRef.current?.id
        setNotice(fresh ? 'Recovery pack ready.' : `Recovery pack ready for revision ${job.revision}.`)
        if (fresh) {
          const link = document.createElement('a')
          link.href = job.result.download
          link.download = 'filament-studio-recovery.zip'
          link.click()
        }
      }
    } catch (e) { explain(e) } finally { setActionPending(false) }
  }
  function cancel(job: Job) {
    request('/v1/jobs/' + job.id + '/cancel', { method: 'POST' }).catch(explain)
  }
  const estimate = proof?.data
  const enabledSpools=project?.spools.filter(s=>s.enabled!==false) ?? []
  const usedSlots=new Set(estimate?.layers.map(l=>l.slot) ?? [])
  const omittedSpools=(project?.spools ?? []).filter((s,i)=>s.enabled!==false && !usedSlots.has(i+1))
  const chooseAll=(allColors:boolean)=>edit({allColors},'Changed print mode')
  const active = actionPending && actionJob ? actionJob : previewJob
  const running = active?.state === 'queued' || active?.state === 'running'
  const label = active?.kind === 'bambu' ? 'Preparing Bambu project…' : active?.kind === 'export' ? 'Exporting…' : 'Updating proof…'
  const primaryDownload = actionJob?.kind === 'export' ? actionJob.result?.download : undefined
  const bambuProject = actionJob?.kind==='bambu' && actionJob.revision===revision ? actionJob.result?.bambu : undefined
  const activeSpool = slotOpen === undefined ? undefined :
    optimisticSpool?.index === slotOpen ? optimisticSpool?.spool : project?.spools[slotOpen]
  const showTools = dockOpen || slotOpen !== undefined

  function selectPanel(next: Panel) {
    setDockOpen(panel !== next || !dockOpen || slotOpen !== undefined)
    setSlotOpen(undefined)
    setPanel(next)
  }

  const filePicker=<input ref={file} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" hidden
    onChange={e=>{void importImage(e.target.files?.[0]);e.target.value=''}}/>
  if(welcome) return <>{filePicker}<Welcome ready={!!project} busy={busy || restoring || actionPending}
    opening={openingExample} error={error} onExample={id=>restore('reset',id)} onUpload={()=>file.current?.click()}
    onPaste={()=>void pasteImage()} onContinue={()=>{setError('');enterEditor()}}/></>

  return <>
    <header className="toolbar">
      <div className="app-title"><Layers3 size={21} aria-hidden="true" /><span>Filament Studio</span></div>
      <h1 className="document-name" title={project?.title}>{project?.title ?? 'Untitled'}{current?.isSample && <small>Sample</small>}</h1>
      <div className="toolbar-actions">
        {filePicker}
        <button className="button ghost" onClick={() => file.current?.click()} disabled={busy || restoring || !project}><ImagePlus size={17} aria-hidden="true" />{busy ? 'Opening…' : 'Open image'}</button>
        <button type="button" className="button ghost" onClick={()=>void pasteImage()}
          disabled={!project || busy || restoring || actionPending}><ClipboardPaste size={16} aria-hidden="true"/> Paste image</button>
        <button type="button" className="button ghost" onClick={() => {setError('');setWelcome(true)}} disabled={!project || busy || restoring || actionPending}>Examples</button>
        <button className="button primary" onClick={startHandoff} disabled={!project || !bambu || busy || actionPending || restoring || (bambu.available && (!isFresh || needsFit))}><Printer size={17} aria-hidden="true" /> Open in Bambu Studio</button>
      </div>
    </header>

    <dialog ref={guideRef} className="bambu-guide" aria-labelledby="bambu-guide-title" onCancel={() => setBambuGuide(false)} onClose={() => setBambuGuide(false)}>
      <h2 id="bambu-guide-title">Open in Bambu Studio</h2>
      {bambu?.available ? <>
        <label className="field">Printer preset<select value={target} onChange={e=>setTarget(e.target.value)}>
          {bambu.targets.map(t=><option key={t}>{t}</option>)}
        </select></label>
        <p className="bambu-preset-details">0.4 mm nozzle · Textured PEI · PLA</p>
        {bambuGuide && <BambuWalkthrough remember={skipGuide} onRemember={setSkipGuide}
          onCancel={()=>setBambuGuide(false)} onOpen={()=>void handoff(target,skipGuide)} canOpen={!!target && isFresh && !needsFit} blocked={needsFit?fitMessage+' Resize in Canvas before opening.':undefined} />}
      </> : <>
        <p>No compatible local Bambu Studio installation was detected. You can download the relief and swap plan to open in Studio manually.</p>
        <div className="bambu-actions"><button className="button ghost" onClick={()=>setBambuGuide(false)}>Close</button>
          <button className="button primary" onClick={()=>{setBambuGuide(false);void downloadRecovery()}}><ArrowDownToLine size={16}/> Download recovery ZIP</button></div>
      </>}
    </dialog>
    <main className={'workbench'+(showingOptions?' comparing-options':'')}>
      <section className={`stage${dragging ? ' dropping' : ''}`} aria-label="Artwork"
        onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true) } }}
        onDragLeave={e => { if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false) }}
        onDrop={e => {
          e.preventDefault();setDragging(false)
          if (e.dataTransfer.types.includes('Files') && e.dataTransfer.files.length) void importImage(e.dataTransfer.files[0])
        }}>
        <div className="stage-bar">
          <button className="icon-button undo" onClick={() => restore('undo')} disabled={!current?.canUndo || busy || restoring} aria-label="Undo" title="Undo"><Undo2 size={18} aria-hidden="true" /></button>
          <div className="view-switch" role="group" aria-label="Canvas view">
            {(['Compare', 'Original', 'Print proof'] as const).map(option => <button key={option} type="button" aria-pressed={!showingOptions && view === option} onClick={() => {setOptionsOpen(false);setView(option)}}>
              {option === 'Compare' && <ArrowLeftRight size={15} aria-hidden="true" />}{option === 'Print proof' ? 'Proof' : option === 'Original' ? 'Crop' : option}</button>)}
          </div>
          {!!options.length && <button type="button" ref={optionsEntry} className="button ghost options-entry"
            aria-expanded={showingOptions} onClick={()=>setOptionsOpen(open=>!open)}><Sparkles size={15} aria-hidden="true"/>
            Compare options <span className="options-count">{options.length}</span>
          </button>}
          {needsFit && <div className="plate-fit-warning" role="status">
            <span>{fitMessage}</span>
            {fittedSize && <button type="button" className="quiet" disabled={busy || restoring || actionPending}
              onClick={()=>edit(fittedSize)}>Fit to {fittedSize.width} × {fittedSize.height} mm</button>}
          </div>}
          {project && <span className="dimensions"><span>{roundMm(project.width)}</span> × <span>{roundMm(project.height)}</span> mm</span>}
        </div>

        {showingOptions && current ?
          <DesignOptions options={options} currentProof={isFresh ? estimate : undefined} onKeep={keepCurrent}
            onUse={async id=>{
              await changes.current
              const next=await request<Current>('/v1/design-drafts/'+id+'/apply',json('POST',{base:current.id}))
              updateCurrent(next);setOptionsOpen(false);setView('Compare')
              setNotice('Print option applied. Undo is available.')
            }} /> :
          <div className={`boards ${view === 'Compare' ? 'paired' : 'focused'}`}>
            {view !== 'Print proof' && project && <SourceCrop key={project.asset} project={renderedProject(project)}
              onOpen={()=>file.current?.click()} onBusy={setCropBusy} onCommit={crop=>{edit(crop,'Edited artwork')}} />}
            {view !== 'Original' && <Board label="Print proof" proof={estimate} pending={!isFresh && !!project} />}
          </div>}

        {error && <div className="notice error" role="alert">
          <span>{error}</span><button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><X size={16} /></button>
        </div>}

        <div className="status-line" aria-label="Proof status">
          {remoteVersion && <button className="quiet revision-reload" onClick={() => void changes.current.then(() => updateCurrent(remoteVersion))}>
            Load newer design (rev. {remoteVersion.id})
          </button>}
          {running ? <div className="job-status" role="status"><span>{label}</span><progress aria-label={label} value={active.progress} max={1} />{(active.kind !== 'bambu' || active.state === 'queued') && <button className="quiet" onClick={() => cancel(active)}>Cancel</button>}</div> :
            <div className="job-status" aria-live="polite">
              {notice || (!isFresh && project ? previewJob?.state === 'cancelled' ? 'Proof cancelled' : 'Updating proof…' : '')}
              {bambuProject && <a href={bambuProject.download} download>Download editable 3MF</a>}
              {primaryDownload && <a href={primaryDownload} download>{actionJob?.revision === revision ? 'Download ZIP' : `Download rev. ${actionJob?.revision}`}</a>}
            </div>}
          {isFresh && estimate && <div className="quick-estimate" title="Draft estimate for the part. Excludes brim, prime and purge.">
            <button type="button" className="quiet" onClick={() => { setPanel('Print'); setDockOpen(true); setSlotOpen(undefined) }}>Est.</button>
            <span>{estimate.minutes[0]}–{estimate.minutes[1]} min</span>
            <span>{total(estimate.grams).toFixed(1)} g</span>
            <span>{estimate.swaps} swaps</span>
            <span title={omittedSpools.length?'Not used: '+omittedSpools.map(s=>s.name).join(', '):'All enabled colors are used'}>
              {usedSlots.size} of {enabledSpools.length} colors
            </span>
            {!project?.allColors && omittedSpools.length>0 &&
              <button type="button" className="quiet use-all-colors" onClick={()=>chooseAll(true)} aria-label="Use all palette colors">Use all {enabledSpools.length}</button>}
          </div>}
        </div>
      </section>

      <aside className="inspector" aria-label="Editing tools" data-expanded={showTools} hidden={showingOptions}>
        <div className="palette-strip" aria-label="Print palette">
          <h2>Palette</h2>
          <div className="palette-slots">
            {project?.spools.map((entry, i) => {
              const spool = optimisticSpool?.index === i ? optimisticSpool.spool : entry
              return <button key={i} ref={button => { spoolButtons.current[i] = button }}
                className="palette-slot" data-disabled={spool.enabled===false} aria-expanded={slotOpen === i} title={spool.name}
                aria-label={`Palette color ${i + 1}, ${spool.enabled===false?'not used':spool.name}. Choose color`} onClick={() => {
                            if (slotOpen === i) closeSpool(i)
                  else { setSlotOpen(i); setDockOpen(true) }
                }}>
                <span className="palette-chip" style={{backgroundColor: spool.color}} aria-hidden="true" />
                <span className="palette-index">{spool.enabled===false ? 'Off' : i+1}</span>
              </button>
            })}
          </div>
        </div>

        <div className="tool-tabs" role="group" aria-label="Properties">
          {([['Canvas', SquareDashed], ['Artwork', SlidersHorizontal], ['Decal', Scissors], ['Print', Printer]] as const).map(([name, Icon]) =>
            <button type="button" key={name} title={name==='Artwork'?'Print tone':name} aria-label={name==='Artwork'?'Print tone':name} aria-pressed={slotOpen === undefined && panel === name}
              disabled={project?.appearance==='Photo only' && (name==='Artwork'||name==='Decal')}
              onClick={() => selectPanel(name)}><Icon size={16} aria-hidden="true" /><span>{name==='Artwork'?'Tone':name}</span></button>)}
        </div>

        <div className="tool-body" ref={toolBody}>
          {activeSpool && slotOpen !== undefined ? <SpoolPicker key={slotOpen} slot={slotOpen} current={activeSpool}
            canRemove={enabledSpools.length>1 && activeSpool.enabled!==false}
            onRemove={()=>{changeSlot(slotOpen,{enabled:false});closeSpool(slotOpen)}}
            onChoose={spool => chooseSpool(slotOpen,spool)} onClose={() => closeSpool(slotOpen)} /> :
            project && <>
            {(panel === 'Canvas' || panel === 'Artwork') && <DesignControls panel={panel} project={project}
              plate={selectedPlate} locked={sizeLocked} onLockChange={lockSize} onChange={edits=>edit(edits,panel==='Canvas'?'Edited canvas':'Edited artwork')}/>}
            {panel === 'Decal' && <fieldset className="property-panel appearance-fieldset decal-panel" aria-label="Decal properties" disabled={project.appearance==='Photo only'}>
              <label className="checkbox"><input type="checkbox" checked={project.decal} onChange={e => edit({decal: e.target.checked}, 'Edited decal')} /> Cut out transparent pixels</label>
              <fieldset className="appearance-fieldset" disabled={!project.decal}>
                <Slider label="Alpha threshold" min={1} max={254} value={project.alpha} onEdit={alpha => edit({alpha}, 'Edited decal')} />
              </fieldset>
              <p className="muted">Use a transparent PNG. Detached pieces print separately.</p>
            </fieldset>}
            {panel === 'Print' && <section className="property-panel" aria-label="Print properties">
              <SelectField label="Print mode" value={project.mode} values={modes} onEdit={mode => edit({mode}, 'Changed print mode')} />
              <SelectField label="Colors" value={project.allColors?'Use all palette colors':'Auto'} values={['Auto','Use all palette colors']}
                onEdit={choice=>chooseAll(choice!=='Auto')}/>
              {bambu?.available && <div className="bambu-print">
                <label className="field">Bambu printer preset<select value={target} onChange={e=>void selectPrinter(e.target.value)}>
                  {bambu.targets.map(t=>{
                    const plate=bambu.plates?.[t]
                    const bed=plate && plateSize(plate)
                    return <option key={t} value={t}>{t}{bed?' · '+bed.width+' × '+bed.height+' mm':''}</option>
                  })}
                </select></label>
                <button type="button" className="quiet" onClick={()=>setBambuGuide(true)}>Handoff guide</button>
              </div>}
              {estimate && <Details label="Layer plan" suffix={`${estimate.layers.length} layers`}>
                <ol className="layer-list">{estimate.layers.filter((layer, i) => !i || layer.slot !== estimate.layers[i-1].slot).map(layer =>
                  <li key={layer.index}><span>Layer {layer.index+1} · {layer.top.toFixed(2)} mm</span><strong>{project.spools[layer.slot-1].name}</strong></li>)}</ol>
                <p className="muted">{estimate.peak.toFixed(2)} mm relief</p>
              </Details>}
              {isFresh && estimate?.warnings.filter(w=>w.startsWith('The outline contains') || w.startsWith('Use every enabled color')).map(warning=>
                <p key={warning} className="muted">{warning}</p>)}
            </section>}
          </>}
        </div>
      </aside>
    </main>
  </>
}

function Details({label,suffix,children}: {label:string;suffix?:string;children:ReactNode}) {
  return <details className="details">
    <summary><ChevronDown size={15} aria-hidden="true" />{label}{suffix && <small>{suffix}</small>}</summary>
    <div>{children}</div>
  </details>
}

createRoot(document.getElementById('root')!).render(<Studio />)
