import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Blend, Contrast, Image, Layers2, LockKeyhole, LockKeyholeOpen, MoveHorizontal, MoveVertical, Palette, Sun } from 'lucide-react'
import { changeAppearance } from '../shared/appearance'
import { mmStep, printSizeRange, resizePrint, roundMm, snapMm } from '../shared/print-size'
import type { PlateGeometry } from '../shared/plate'
import { borderColor, paletteColors } from '../shared/palette'
import { patterns, type Project } from '../shared/project'
import './design-controls.css'

const outlines: readonly Project['shape'][] = ['Rectangle', 'Rounded', 'Ellipse', 'Arch']
const printTones = [
  {name: 'Exposure', key: 'exposure', min: -50, max: 50, Icon: Sun},
  {name: 'Contrast', key: 'contrast', min: -50, max: 50, Icon: Contrast},
  {name: 'Saturation', key: 'saturation', min: -100, max: 100, Icon: Palette},
] as const

type Props = {
  panel: 'Canvas' | 'Artwork'
  project: Project
  plate?: PlateGeometry
  locked: boolean
  onLockChange: (enabled:boolean)=>void
  onChange: (edits: Partial<Project>) => void
}

function Outline({shape}: {shape: Project['shape']}) {
  return <svg viewBox="0 0 46 30" aria-hidden="true" focusable="false">
    {shape === 'Rectangle' && <rect x="6" y="4" width="34" height="22" rx="1"/>}
    {shape === 'Rounded' && <rect x="6" y="4" width="34" height="22" rx="6"/>}
    {shape === 'Ellipse' && <ellipse cx="23" cy="15" rx="17" ry="11"/>}
    {shape === 'Arch' && <path d="M 8 26 V 16 A 15 12 0 0 1 38 16 V 26 Z"/>}
  </svg>
}

function SliderControl({label, value, min, max, unit, icon, snap = .5, onCommit}: {
  label: string; value: number; min: number; max: number; unit?: string; icon?: ReactNode; snap?: number; onCommit: (value: number) => void
}) {
  const id = useId()
  const usable = value
  const [draft, setDraft] = useState<number>()
  const [typed, setTyped] = useState<string>()
  const current = useRef<number | undefined>(undefined)
  const pointer = useRef<number | undefined>(undefined)
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const commit = useRef(onCommit)
  const persisted = useRef(usable)
  commit.current = onCommit
  persisted.current = usable

  function discard() {
    clearTimeout(reset.current)
    current.current = undefined
    setDraft(undefined)
  }

  function finish() {
    clearTimeout(reset.current)
    const next = current.current
    if (next !== undefined && next !== persisted.current) {
      current.current = undefined
      commit.current(next)
      // Leave the thumb in place until the saved revision updates, unless it fails.
      reset.current = setTimeout(() => setDraft(undefined), 550)
    } else discard()
  }

  useEffect(() => {
    function release(e: PointerEvent) {
      if (e.pointerId !== pointer.current) return
      pointer.current = undefined
      if (e.type === 'pointercancel') discard()
      else finish()
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      clearTimeout(reset.current)
    }
  }, [])

  useEffect(() => {
    if (pointer.current === undefined && current.current === undefined) setDraft(undefined)
  }, [usable])

  const shown = unit === 'mm' ? roundMm(draft ?? usable) : Math.round(draft ?? usable)
  const thumb = Math.max(min, Math.min(max, shown))
  const percent = max > min ? (thumb - min) / (max - min) * 100 : 100
  return <div className="design-range">
    <div className="design-range-label">
      <label htmlFor={id}>{icon}<span>{label}</span></label>
      {unit ? <span className="design-measure"><input type="text" inputMode="decimal"
        aria-label={label+' ('+unit+')'} title={'Enter '+label.toLowerCase()}
        value={typed ?? String(shown)} disabled={max<=min} size={5}
        onFocus={e => {e.currentTarget.select()}}
        onChange={e => setTyped(e.currentTarget.value)}
        onBlur={e => {
          if (typed === undefined) return
          const raw=e.currentTarget.value.trim().replace(',','.')
          setTyped(undefined)
          if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw)) return
          current.current=Math.max(min,Math.min(max,roundMm(Number(raw))))
          setDraft(current.current)
          finish()
        }}
        onKeyDown={e => {
          if (e.key==='Enter') e.currentTarget.blur()
          if (e.key==='Escape') {setTyped(undefined); e.preventDefault()}
        }}/><small>{unit}</small></span> : <output htmlFor={id} aria-live="off">{shown}</output>}
    </div>
    <input
      id={id} type="range" min={min} max={max} step={unit === 'mm' ? mmStep : 1} value={thumb} disabled={max <= min}
      aria-valuetext={shown + (unit ? ' ' + unit : '')}
      style={{'--design-range-progress': percent + '%'} as CSSProperties}
      onPointerDown={e => {if (e.button === 0) {pointer.current = e.pointerId;clearTimeout(reset.current)}}}
      onChange={e => {
        const raw = e.currentTarget.valueAsNumber
        const next = unit && pointer.current!==undefined ? snapMm(raw,snap,min,max) : raw
        if (!Number.isFinite(next)) return
        current.current = next
        setDraft(next)
        clearTimeout(reset.current)
        if (pointer.current === undefined) reset.current = setTimeout(finish, 150)
      }}
      onBlur={() => {if(pointer.current === undefined && current.current !== undefined) finish()}}
    />
  </div>
}

function BorderChoices({kind,project,onChange,disabled=false,disabledReason}:{kind:'mat'|'frame'|'accent';project:Project;onChange:(values:Partial<Project>)=>void;disabled?:boolean;disabledReason?:string}) {
  const label=kind==='mat'?'Mat background':kind==='accent'?'Mat accent':'Frame color'
  const selected=borderColor(project,kind)
  return <div className="border-color-row" data-inactive={disabled} role="group" aria-label={label}>
    <span>{label}</span>
    <div className="border-color-options">
      {paletteColors(project).map(({slot,spool})=><button type="button" key={slot} title={disabled ? disabledReason : spool.name} disabled={disabled}
        aria-label={label+': '+spool.name} aria-pressed={selected.slot===slot}
        onClick={()=>onChange(kind==='mat'?{matColor:spool.color,matColorSlot:slot}:kind==='accent'?{matAccentSlot:slot}:{frameColor:spool.color,frameColorSlot:slot})}>
        <i aria-hidden="true" style={{backgroundColor:spool.color}}/>
      </button>)}
    </div>
  </div>
}

export function DesignControls({panel,project,plate,locked,onLockChange,onChange}: Props) {
  const plain=project.appearance==='Photo only'
  const lockedSize = useRef<{ratio:number; size:Pick<Project,'width'|'height'>}>(undefined)
  if (!lockedSize.current || lockedSize.current.size.width !== project.width || lockedSize.current.size.height !== project.height) {
    lockedSize.current = {ratio:project.width / project.height, size:project}
  }
  const ratio = locked ? lockedSize.current.ratio : undefined
  if (panel === 'Artwork') return (
    <section className="property-panel design-controls" aria-label="Print tone">
      <fieldset className="design-controls-group appearance-fieldset" aria-labelledby="design-print-tone" disabled={plain}>
        <h2 id="design-print-tone"><Blend size={16} aria-hidden="true"/>Print tone</h2>
        {printTones.map(({name,key,min,max,Icon}) => <SliderControl
          key={key} label={name} icon={<Icon size={15} aria-hidden="true"/>} min={min} max={max} value={project[key]}
          onCommit={value=>onChange({[key]:value})}
        />)}
        <button type="button" className="quiet design-tone-reset"
          disabled={!project.exposure && !project.contrast && !project.saturation}
          onClick={() => onChange({exposure:0,contrast:0,saturation:0})}>Reset tone</button>
      </fieldset>
    </section>
  )

  const multi=paletteColors(project).length>1
  const shortSide = Math.min(project.width,project.height)
  const maxInset = (shortSide-4)/2
  const minSize = 20
  const maxMat = Math.min(24,Math.max(0,(Math.ceil(10*(maxInset-project.frame)-1e-9)-1)/10))
  const maxFrame = Math.min(16,Math.max(0,(Math.ceil(10*(maxInset-project.mat)-1e-9)-1)/10))
  const maxRadius = Math.min(80,Math.floor(shortSide/2))
  function resize(axis: 'width' | 'height', value: number) {
    const size = resizePrint(project, axis, value, minSize, ratio, plate, multi)
    if (ratio !== undefined) lockedSize.current = {ratio, size}
    onChange(size)
  }
  return <section className="property-panel design-controls" aria-label="Canvas properties">
    <div className="appearance-group" role="group" aria-label="Print appearance">
      <button type="button" className="button ghost" aria-pressed={plain} onClick={()=>{if(!plain)onChange(changeAppearance(project,'Photo only'))}}><Image size={15} aria-hidden="true"/>Photo only</button>
      <button type="button" className="button ghost" aria-pressed={!plain} onClick={()=>{if(plain)onChange(changeAppearance(project,'Styled'))}}><Layers2 size={15} aria-hidden="true"/>Styled</button>
    </div>
    <section className="design-controls-group" aria-label="Shape and size">
      <fieldset className="design-preview-options appearance-fieldset" aria-label="Print shape" disabled={plain}>
        {outlines.map(shape=><button key={shape} type="button" className="design-choice"
          aria-pressed={project.shape===shape} onClick={() => {if (project.shape!==shape) onChange({shape})}}>
          <span className="design-outline"><Outline shape={shape}/></span>
          <span>{shape}</span>
        </button>)}
      </fieldset>
      <div className="design-size" role="group" aria-label="Print size">
        <SliderControl label="Width" unit="mm" snap={5} icon={<MoveHorizontal size={14} aria-hidden="true"/>} value={project.width} {...printSizeRange('width',minSize,ratio,plate,project,multi)} onCommit={v=>resize('width',v)}/>
        <button type="button" className="design-size-lock" aria-label="Lock aspect ratio" aria-pressed={locked}
          title={locked ? 'Unlock aspect ratio' : 'Lock aspect ratio'} onClick={()=>{
            const enabled=!locked
            lockedSize.current = {ratio:project.width / project.height,size:project}
            onLockChange(enabled)
          }}>
          {locked ? <LockKeyhole size={16} aria-hidden="true"/> : <LockKeyholeOpen size={16} aria-hidden="true"/>}
        </button>
        <SliderControl label="Height" unit="mm" snap={5} icon={<MoveVertical size={14} aria-hidden="true"/>} value={project.height} {...printSizeRange('height',minSize,ratio,plate,project,multi)} onCommit={v=>resize('height',v)}/>
      </div>
      <fieldset className="appearance-fieldset" disabled={plain || project.shape!=='Rounded'}>
        <SliderControl label="Corner radius" unit="mm" value={project.radius} min={0} max={maxRadius} onCommit={radius=>onChange({radius})}/>
      </fieldset>
    </section>
    <fieldset className="design-controls-group appearance-fieldset" aria-labelledby="design-print-border" disabled={plain || project.decal}>
      <h2 id="design-print-border"><Layers2 size={16} aria-hidden="true"/>Mat &amp; frame</h2>
      <SliderControl label="Mat width" unit="mm" value={project.mat} min={0} max={maxMat} onCommit={mat=>onChange({mat})}/>
      <SliderControl label="Frame width" unit="mm" value={project.frame} min={0} max={maxFrame} onCommit={frame=>onChange({frame})}/>
      <div className="design-preview-options design-pattern-options" role="group" aria-label="Mat pattern">
        {patterns.map(pattern=><button key={pattern} type="button" className="design-choice"
          aria-pressed={project.pattern===pattern} onClick={() => {if (project.pattern!==pattern) onChange({pattern})}}
          style={{'--design-mat':borderColor(project,'mat').spool.color,'--design-strand':borderColor(project,'accent').spool.color} as CSSProperties}>
          <span className="design-pattern" data-pattern={pattern} aria-hidden="true"><i/></span>
          <span>{pattern}</span>
        </button>)}
      </div>
      <BorderChoices kind="mat" project={project} onChange={onChange}/>
      <BorderChoices kind="accent" project={project} onChange={onChange} disabled={project.pattern==='Solid'} disabledReason="Choose a mat pattern to use an accent"/>
      <BorderChoices kind="frame" project={project} disabled={maxFrame<=0} disabledReason="Reduce the mat width to add a frame"
        onChange={colors=>onChange(project.frame>0?colors:{...colors,frame:Math.min(maxFrame,Math.max(1,roundMm(shortSide/40)))})}/>
    </fieldset>
  </section>
}


