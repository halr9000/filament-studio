import { pastedImage, readClipboardImage } from './clipboard-image'
import { Welcome } from './Welcome'
import { type ExampleId } from '../shared/examples'
import '@fontsource-variable/dm-sans'
import './studio.css'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowDownToLine, ArrowLeftRight, Check, ChevronDown, ClipboardPaste, Crop, ImagePlus, Layers3, Palette, Power, Printer,
  Scissors, SlidersHorizontal, Sparkles, SquareDashed, TriangleAlert, Undo2, X } from 'lucide-react'
import type { DesignDraft, Job, Project, Proof, Revision, Spool } from '../shared/project'
import { checkCropCoverage, type CropEdge } from '../shared/crop-coverage'
import { PrintChoices } from './PrintChoices'
import { SpoolPicker } from './SpoolPicker'
import { PaletteOptions, samePalette } from './PaletteOptions'
import { PaletteGuide } from './PaletteGuide'
import { DesignOptions } from './DesignReview'
import { SourceCrop } from './SourceCrop'
import { renderedProject } from '../shared/appearance'
import { fitPrintSize, matchPhotoSize, resizeDecoration, roundMm } from '../shared/print-size'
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

type CropEdit = Pick<Project,'fit'|'zoom'|'offsetX'|'offsetY'>
type CropRepair = { revision:number; before:CropEdit; edges:CropEdge[] }
const edgeList = new Intl.ListFormat('en',{style:'short',type:'conjunction'})

function Slider({label,value,min,max,onEdit}: {label:string;value:number;min:number;max:number;onEdit:(value:number)=>void}) {
  const [draft, setDraft] = useState(value)
  const submitted = useRef(value)
  useEffect(() => { setDraft(value); submitted.current = value }, [value])
  const commit = (next: number) => {
    if (next !== submitted.current) { submitted.current = next; onEdit(next) }
  }
  return <label className="slider">
    <span>{label}<output>{draft}%</output></span>
    <input type="range" aria-valuetext={draft+'%'} min={min} max={max} value={draft} onChange={e => setDraft(e.target.valueAsNumber)}
      onPointerUp={e => commit(e.currentTarget.valueAsNumber)} onKeyUp={e => commit(e.currentTarget.valueAsNumber)}
      onBlur={e => commit(e.currentTarget.valueAsNumber)} />
  </label>
}

function Board({label,proof}: {label:string; proof?:Proof}) {
  return <figure className="board proof-board" style={{'--art-ratio': proof ? proof.width/proof.height : 1} as CSSProperties}>
    <figcaption title="Colors are estimated. Actual colors depend on the filament and lighting."><span><Printer size={16} aria-hidden="true"/> {label}</span></figcaption>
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
  const [dockOpen, setDockOpen] = useState(false)
  const [slotOpen, setSlotOpen] = useState<number>()
  const [paletteOpen,setPaletteOpen] = useState(false)
  const [paletteGuide,setPaletteGuide] = useState<'live'|'file'>()
  const paletteGuideTrigger=useRef<HTMLElement>(undefined)
  function showPaletteGuide(method:'live'|'file',target:HTMLButtonElement) {
    paletteGuideTrigger.current=target
    setPaletteGuide(method)
  }
  function closePaletteGuide() {
    setPaletteGuide(undefined)
    requestAnimationFrame(()=>paletteGuideTrigger.current?.focus())
  }
  const [previousPalette,setPreviousPalette] = useState<{asset:string;spools:Spool[]}>()
  const paletteButton = useRef<HTMLButtonElement>(null)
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
  const [saving,setSaving] = useState(0)
  const [checksOpen,setChecksOpen] = useState(false)
  const [repair,setRepair] = useState<CropRepair>()
  const [decalRepairRevision,setDecalRepairRevision] = useState<number>()
  const [cropImage,setCropImage] = useState<{asset:string;width:number;height:number}>()
  const checksButton=useRef<HTMLButtonElement>(null)
  const checksHeading=useRef<HTMLHeadingElement>(null)
  const openBambuButton=useRef<HTMLButtonElement>(null)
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
  const isFresh = revision !== undefined && revision === proof?.revision && !optimisticSpool && !cropBusy && !saving
  const asset=project?.asset
  const cropGap=project && cropImage?.asset===asset ? checkCropCoverage(project,cropImage) : null
  const activeRepair=repair?.revision===revision ? repair : undefined
  const decalIssue=proof?.revision===revision ? proof?.data.decalIssue : undefined
  const decalRepaired=decalRepairRevision!==undefined && decalRepairRevision===revision
  const decalLabel=decalIssue?.kind==='empty' ? 'Empty cutout' : decalIssue?.kind==='fragile' ? 'Cutout pieces too small' :
    decalIssue?.kind==='separate' ? decalIssue.pieces+' separate pieces' : ''
  const checkBusy=busy || restoring || actionPending || cropBusy || !!saving
  useEffect(()=>{
    if(!asset)return
    let live=true
    const image=new Image()
    image.onload=()=>{if(live)setCropImage({asset,width:image.naturalWidth,height:image.naturalHeight})}
    image.src='/v1/assets/'+asset
    return ()=>{live=false}
  },[asset])
  useEffect(()=>{
    if(checksOpen)checksHeading.current?.focus()
  },[checksOpen])
  function openChecks(){
    setOptionsOpen(false)
    if(view==='Original')setView('Compare')
    setChecksOpen(true)
  }
  function closeChecks(restoreFocus=true){
    setChecksOpen(false)
    setRepair(undefined)
    setDecalRepairRevision(undefined)
    if(restoreFocus)requestAnimationFrame(()=>{
      if(checksButton.current)checksButton.current.focus()
      else openBambuButton.current?.focus()
    })
  }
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
  useEffect(() => { toolBody.current?.scrollTo(0, 0) }, [slotOpen, panel, paletteOpen])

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
    return next
  }
  const changes = useRef(Promise.resolve())
  function queueEdit(run:()=>Promise<unknown>){
    setSaving(count=>count+1)
    changes.current=changes.current.then(run).then(()=>{},explain).finally(()=>setSaving(count=>count-1))
  }
  const edit = (changeset: Partial<Project>, action: Action = 'Edited canvas') => {
    queueEdit(()=>save(changeset,action))
  }
  function changeSlot(index: number, fields: Partial<Project['spools'][number]>) {
    queueEdit(async ()=>{
      const spools = currentRef.current?.project.spools
      if (spools) await save({spools: spools.map((spool, i) => i === index ? {...spool, ...fields} : spool)}, 'Edited AMS slots')
    })
  }
  async function savePalette(spools:Spool[], expectedAsset:string,restore=false) {
    const base=currentRef.current?.project
    if (!base || base.asset!==expectedAsset || samePalette(base.spools,spools)) return
    const next=await save({spools},'Edited AMS slots')
    if(next)setPreviousPalette(restore?undefined:{asset:expectedAsset,spools:base.spools})
  }
  function applyPalette(spools:Spool[],restore=false) {
    const expectedAsset=currentRef.current?.project.asset
    if(expectedAsset)queueEdit(()=>savePalette(spools,expectedAsset,restore))
  }
  async function useImportedPalette(imported:(Spool|undefined)[]) {
    const asset=currentRef.current?.project.asset
    await changes.current
    const base=currentRef.current?.project
    if(!base || !asset || base.asset!==asset)throw new Error('Image changed. Read the colors again.')
    const slots=Array.from({length:4},(_,i)=>imported[i] ?? {...base.spools[i],enabled:false})
    await savePalette(slots,asset)
    closePaletteGuide()
  }
  function repairCrop(){
    queueEdit(async ()=>{
      const base=currentRef.current
      if(!base || base.id!==revision)return
      if(activeRepair){
        const next=await save(activeRepair.before,'Edited artwork')
        if(next)setRepair(undefined)
      } else if(cropGap){
        const {fit,zoom,offsetX,offsetY}=base.project
        const next=await save(cropGap.fix,'Edited artwork')
        if(next)setRepair({revision:next.id,before:{fit,zoom,offsetX,offsetY},edges:cropGap.edges})
      }
    })
  }
  function repairDecal(){
    queueEdit(async ()=>{
      const base=currentRef.current
      if(!base || base.id!==revision || (!decalRepaired && !decalIssue))return
      const next=await save({decal:decalRepaired},'Edited decal')
      if(next)setDecalRepairRevision(decalRepaired?undefined:next.id)
    })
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
    queueEdit(async ()=>{
      try{
        const spools=currentRef.current?.project.spools
        if (spools && (spools[index].enabled===false || JSON.stringify(spoolProfile(spools[index])) !== JSON.stringify(spoolProfile(spool)))) {
          await save({spools:spools.map((entry,i)=>i===index?spool:entry)},'Edited AMS slots')
        }
      } finally {setOptimisticSpool(value=>value===optimistic?undefined:value)}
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
        setNotice('Image already open.')
        return
      }
      const before=currentRef.current?.project
      if(!before)return
      const size=matchPhotoSize(imported,welcome?{width:100,height:100}:before,selectedPlate,before.spools.filter(s=>s.enabled!==false).length>1)
      await save({...size, asset: imported.id, title, fit:'Fill', exposure: 0, contrast: 0, saturation: 0, offsetX: 0, offsetY: 0, rotation: 0, zoom:1}, 'Imported artwork')
      enterEditor()
    } catch (e) { explain(e) } finally { setBusy(false) }
  }
  async function pasteImage() {
    setError('')
    try {
      if (!navigator.clipboard?.read) throw new Error('Clipboard access is unavailable.')
      const image=await readClipboardImage(await navigator.clipboard.read())
      if(image){await importImage(image);return}
      setError('Copy a PNG or JPEG first.')
    } catch {
      setError('Clipboard access was blocked. Copy an image, then press Ctrl+V or ⌘V here.')
    }
  }
  useEffect(()=>{
    function onPaste(event:ClipboardEvent) {
      if(event.defaultPrevented || !currentRef.current || busy || restoring || actionPending || bambuGuide || paletteGuide) return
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
        setPaletteOpen(false)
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
    if (actionPending || restoring || busy || !selected || needsFit || !isFresh || decalIssue?.blocked) return
    setBambuGuide(false)
    setActionPending(true)
    setError('')
    setNotice('Preparing Bambu Studio project…')
    try {
      await changes.current
      const base=currentRef.current?.id
      if (!base || base!==proof?.revision) {setNotice('');return}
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
  const canStartCheck=!!project && !!bambu && isFresh && !checkBusy
  const canHandoff=canStartCheck && !needsFit && !decalIssue?.blocked
  function startHandoff(reviewed=false) {
    if(!canStartCheck || !bambu)return
    if(!reviewed && (cropGap || decalIssue)){openChecks();return}
    if(!canHandoff)return
    if(checksOpen)closeChecks(false)
    if (!bambu.available || !target || !bambu.skipGuide || !bambu.preferred) {setBambuGuide(true);return}
    void handoff(target,true)
  }

  async function downloadRecovery() {
    if (!revision || !isFresh || checkBusy || decalIssue?.blocked) return
    setActionPending(true)
    setError('')
    setNotice('')
    try {
      await changes.current
      if(revision!==currentRef.current?.id)return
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

  const chooseAll=(allColors:boolean)=>edit({allColors},'Changed print mode')
  const active = actionPending && actionJob ? actionJob : previewJob
  const running = active?.state === 'queued' || active?.state === 'running'
  const label = active?.kind === 'bambu' ? 'Preparing Bambu project…' : active?.kind === 'export' ? 'Exporting…' : 'Updating proof…'
  const primaryDownload = actionJob?.kind === 'export' ? actionJob.result?.download : undefined
  const bambuProject = actionJob?.kind==='bambu' && actionJob.revision===revision ? actionJob.result?.bambu : undefined
  const activeSpool = slotOpen === undefined ? undefined :
    optimisticSpool?.index === slotOpen ? optimisticSpool?.spool : project?.spools[slotOpen]
  const showTools = dockOpen || slotOpen !== undefined || paletteOpen
  const previousSpools=previousPalette?.asset===asset ? previousPalette?.spools : undefined
  function closePalette(){
    setPaletteOpen(false)
    requestAnimationFrame(()=>paletteButton.current?.focus())
  }

  function selectPanel(next: Panel) {
    setDockOpen(panel !== next || !dockOpen || slotOpen !== undefined || paletteOpen)
    setPaletteOpen(false)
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
        <button type="button" className="button ghost" onClick={() => {closeChecks(false);setError('');setWelcome(true)}} disabled={!project || busy || restoring || actionPending}>Examples</button>
        <button ref={openBambuButton} className="button primary" onClick={()=>startHandoff()} disabled={(!canHandoff && !(canStartCheck && decalIssue)) || checksOpen}><Printer size={17} aria-hidden="true" /> Open in Bambu Studio</button>
      </div>
    </header>

    <dialog ref={guideRef} className="bambu-guide" aria-labelledby="bambu-guide-title" onCancel={() => setBambuGuide(false)} onClose={() => setBambuGuide(false)}>
      <header className="panel-heading">
        <Printer size={18} aria-hidden="true"/>
        <h2 id="bambu-guide-title">{bambu?.available?'Bambu Studio':'Export for a slicer'}</h2>
        <button type="button" className="icon-button" aria-label="Close guide" title="Close" onClick={()=>setBambuGuide(false)}><X size={17} aria-hidden="true"/></button>
      </header>
      {bambu?.available ? <>
        <label className="field">Printer preset<select value={target} onChange={e=>setTarget(e.target.value)}>
          {bambu.targets.map(t=><option key={t}>{t}</option>)}
        </select></label>
        <p className="bambu-preset-details">0.4 mm nozzle · Textured PEI · PLA</p>
        {bambuGuide && <BambuWalkthrough remember={skipGuide} onRemember={setSkipGuide}
          onCancel={()=>setBambuGuide(false)} onOpen={()=>void handoff(target,skipGuide)} canOpen={!!target && isFresh && !needsFit} blocked={needsFit?fitMessage+' Resize in Canvas before opening.':undefined} />}
      </> : <>
        <p className="muted">Bambu Studio not found. ZIP includes the model and swap plan.</p>
        <div className="bambu-actions">
          <button className="button primary" onClick={()=>{setBambuGuide(false);void downloadRecovery()}}><ArrowDownToLine size={16} aria-hidden="true"/> Download ZIP</button></div>
      </>}
    </dialog>
    {paletteGuide && <PaletteGuide key={paletteGuide} method={paletteGuide} onClose={closePaletteGuide} onApply={useImportedPalette}/>}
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
          {!!options.length && !checksOpen && <button type="button" ref={optionsEntry} className="button ghost options-entry"
            aria-expanded={showingOptions} onClick={()=>setOptionsOpen(open=>!open)}><Sparkles size={15} aria-hidden="true"/>
            Compare options <span className="options-count">{options.length}</span>
          </button>}
          {needsFit && <div className="plate-fit-warning" role="status">
            <span>{fitMessage}</span>
            {fittedSize && <button type="button" className="quiet" disabled={busy || restoring || actionPending}
              onClick={()=>edit(fittedSize)}>Fit to {fittedSize.width} × {fittedSize.height} mm</button>}
          </div>}
          {!showingOptions && (!!cropGap || !!decalIssue || checksOpen) && <button type="button" ref={checksButton} className="button ghost check-entry"
            aria-expanded={checksOpen} aria-controls={checksOpen?'print-checks':undefined} disabled={!checksOpen && checkBusy}
            onClick={()=>checksOpen?closeChecks():openChecks()}>{cropGap || decalIssue ? <TriangleAlert size={15} aria-hidden="true"/> : <Check size={15} aria-hidden="true"/>}
            {cropGap ? 'Crop gap' : decalIssue ? 'Check cutout' : 'Print check'}</button>}
          {project && <span className="dimensions"><span>{roundMm(project.width)}</span> × <span>{roundMm(project.height)}</span> mm</span>}
        </div>

        {showingOptions && current ?
          <DesignOptions options={options} currentProof={isFresh ? estimate : undefined} onKeep={keepCurrent}
            onUse={async id=>{
              await changes.current
              const next=await request<Current>('/v1/design-drafts/'+id+'/apply',json('POST',{base:current.id}))
              updateCurrent(next);setOptionsOpen(false);setView('Compare')
              setNotice('Option applied.')
            }} /> :
          <div className={`boards ${view === 'Compare' ? 'paired' : 'focused'}`}>
            {view !== 'Print proof' && project && <SourceCrop key={project.asset} project={renderedProject(project)}
              onOpen={()=>file.current?.click()} onBusy={setCropBusy} onCommit={crop=>{edit(crop,'Edited artwork')}} />}
            {view !== 'Original' && <Board label="Print proof" proof={estimate} />}
          </div>}

        {checksOpen && !showingOptions && <section id="print-checks" className="print-checks" aria-labelledby="print-checks-heading"
          onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();closeChecks()}}}>
          <h2 id="print-checks-heading" ref={checksHeading} tabIndex={-1}>Print check</h2>
          {(cropGap || activeRepair || decalIssue || decalRepaired) && <ul className="check-list">
          {(cropGap || activeRepair) && <li>
            {activeRepair ? <Check size={17} aria-hidden="true"/> : <Crop size={17} aria-hidden="true"/>}
            <span role="status">{activeRepair ? 'Crop filled' : 'Gap at '+edgeList.format(cropGap!.edges)}</span>
            <button type="button" className="button ghost" disabled={checkBusy || !isFresh} onClick={repairCrop}>
              {activeRepair ? <Undo2 size={15} aria-hidden="true"/> : <Crop size={15} aria-hidden="true"/>}
              {activeRepair?'Undo':'Fill gap'}</button>
          </li>}
          {(decalIssue || decalRepaired) && <li>
            {decalRepaired ? <Check size={17} aria-hidden="true"/> : <Scissors size={17} aria-hidden="true"/>}
            <span role="status">{decalRepaired ? 'Background restored' : decalLabel}</span>
            <button type="button" className="button ghost" disabled={checkBusy || !isFresh} onClick={repairDecal}>
              {decalRepaired ? <Undo2 size={15} aria-hidden="true"/> : <SquareDashed size={15} aria-hidden="true"/>}
              {decalRepaired?'Undo':'Keep background'}</button>
          </li>}
          </ul>}
          <div className="check-actions">
            <button type="button" className="button ghost" onClick={()=>closeChecks()}>Continue editing</button>
            <button type="button" className="button primary" disabled={!canHandoff} onClick={()=>startHandoff(true)}><Printer size={15} aria-hidden="true"/>
              {bambu?.available?'Open in Bambu Studio':'Export options'}</button>
          </div>
        </section>}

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

          </div>}
        </div>
      </section>

      <aside className="inspector" aria-label="Editing tools" data-expanded={showTools} hidden={showingOptions}>
        <div className="palette-strip" aria-label="Print palette">
          <button type="button" className="quiet palette-trigger" ref={paletteButton}
            aria-expanded={paletteOpen} aria-controls={paletteOpen?'palette-options':undefined} disabled={!project}
            onClick={()=>{if(paletteOpen)closePalette();else{setSlotOpen(undefined);setPaletteOpen(true)}}}>
            <Palette size={16} aria-hidden="true"/> Palette <ChevronDown size={12} aria-hidden="true"/>
          </button>
          <div className="palette-slots">
            {project?.spools.map((entry, i) => {
              const spool = optimisticSpool?.index === i ? optimisticSpool.spool : entry
              return <button key={i} ref={button => { spoolButtons.current[i] = button }}
                className="palette-slot" data-disabled={spool.enabled===false} aria-expanded={slotOpen === i} title={spool.name}
                disabled={!!saving}
                aria-label={`Palette color ${i + 1}, ${spool.enabled===false?'not used':spool.name}. Choose color`} onClick={() => {
                  if (slotOpen === i) closeSpool(i)
                  else { setPaletteOpen(false);setSlotOpen(i);setDockOpen(true) }
                }}>
                <span className="palette-chip" style={{backgroundColor: spool.color}} aria-hidden="true" />
                <span className="palette-index">{spool.enabled===false ? <Power size={11} aria-hidden="true"/> : i+1}</span>
              </button>
            })}
          </div>
        </div>

        <div className="tool-tabs" role="group" aria-label="Properties">
          {([['Canvas', SquareDashed], ['Artwork', SlidersHorizontal], ['Decal', Scissors], ['Print', Printer]] as const).map(([name, Icon]) =>
            <button type="button" key={name} title={name==='Artwork'?'Tone':name} aria-label={name==='Artwork'?'Tone':name} aria-pressed={!paletteOpen && slotOpen === undefined && panel === name}
              disabled={project?.appearance==='Photo only' && (name==='Artwork'||name==='Decal')}
              onClick={() => selectPanel(name)}><Icon size={16} aria-hidden="true" /><span>{name==='Artwork'?'Tone':name}</span></button>)}
        </div>

        <div className="tool-body" ref={toolBody}>
          {paletteOpen && project ? <PaletteOptions key={project.asset} spools={project.spools} previous={previousSpools}
            busy={checkBusy} onApply={applyPalette} onRestore={()=>{if(previousSpools)applyPalette(previousSpools,true)}}
            onRead={target=>showPaletteGuide('live',target)} onFile={target=>showPaletteGuide('file',target)} onClose={closePalette}/> :
          activeSpool && slotOpen !== undefined ? <SpoolPicker key={slotOpen} slot={slotOpen} current={activeSpool}
            canToggle={!saving && (activeSpool.enabled===false || enabledSpools.length>1)}
            onToggle={()=>changeSlot(slotOpen,{enabled:activeSpool.enabled===false})}
            onChoose={spool => chooseSpool(slotOpen,spool)} onClose={() => closeSpool(slotOpen)} /> :
            project && <>
            {(panel === 'Canvas' || panel === 'Artwork') && <DesignControls panel={panel} project={project}
              plate={selectedPlate} onChange={edits=>edit(edits,panel==='Canvas'?'Edited canvas':'Edited artwork')}/>}
            {panel === 'Decal' && <fieldset className="property-panel appearance-fieldset decal-panel" aria-label="Decal properties" disabled={project.appearance==='Photo only'}>
              <label className="checkbox"><input type="checkbox" checked={project.decal} onChange={e => edit({decal: e.target.checked}, 'Edited decal')} /> Cut out background <Scissors size={15} aria-hidden="true"/></label>
              <fieldset className="appearance-fieldset" disabled={!project.decal}>
                <Slider label="Opacity cutoff" min={1} max={99} value={Math.max(1,Math.min(99,Math.round(project.alpha/2.55)))}
                  onEdit={percent => edit({alpha:Math.round(percent*2.55)}, 'Edited decal')} />
              </fieldset>
              <p className="muted">Requires a PNG with transparency.</p>
            </fieldset>}
            {panel === 'Print' && <section className="property-panel" aria-label="Print properties">
              <PrintChoices project={project} used={isFresh?usedSlots:undefined} disabled={checkBusy}
                onMode={mode=>edit({mode},'Changed print mode')} onColors={chooseAll}/>
              {bambu?.available && <div className="bambu-print">
                <label className="field">Bambu printer preset<select value={target} onChange={e=>void selectPrinter(e.target.value)}>
                  {bambu.targets.map(t=>{
                    const plate=bambu.plates?.[t]
                    const bed=plate && plateSize(plate)
                    return <option key={t} value={t}>{t}{bed?' · '+bed.width+' × '+bed.height+' mm':''}</option>
                  })}
                </select></label>
                <button type="button" className="quiet" disabled={checksOpen} onClick={()=>setBambuGuide(true)}>Handoff guide</button>
              </div>}
              {estimate && <Details label="Layer plan" suffix={`${estimate.layers.length} layers`}>
                <ol className="layer-list">{estimate.layers.filter((layer, i) => !i || layer.slot !== estimate.layers[i-1].slot).map(layer =>
                  <li key={layer.index}><span>Layer {layer.index+1} · {layer.top.toFixed(2)} mm</span><strong>{project.spools[layer.slot-1].name}</strong></li>)}</ol>
                <p className="muted">{estimate.peak.toFixed(2)} mm relief</p>
              </Details>}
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
