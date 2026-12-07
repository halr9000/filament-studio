import { useEffect, useRef, useState } from 'react'
import { Camera, ChevronLeft, ListFilter, Plus, Power, Search, X } from 'lucide-react'
import type { Spool } from '../shared/project'
import { catalogSpools, catalogs } from './filament-catalog'

type Props = {
  slot: number
  current: Spool
  canToggle: boolean
  onToggle: () => void
  onChoose: (spool: Spool) => void
  onClose: () => void
}

export function SpoolPicker({slot, current, canToggle, onToggle, onChoose, onClose}: Props) {
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const [custom, setCustom] = useState(false)
  const [color, setColor] = useState(current.color)
  const [photo, setPhoto] = useState<File>()
  const [photoError, setPhotoError] = useState('')
  const [hasSample, setHasSample] = useState(false)
  const [point, setPoint] = useState([.5, .5])
  const scan = useRef<HTMLInputElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => { heading.current?.focus() }, [])
  useEffect(() => {
    if (!photo) return
    let active = true
    createImageBitmap(photo).then(image => {
      const target = canvas.current
      if (active && target) {
        const scale = Math.min(1, 480 / Math.max(image.width, image.height))
        target.width = Math.max(1, Math.round(scale * image.width))
        target.height = Math.max(1, Math.round(scale * image.height))
        target.getContext('2d', {willReadFrequently: true})?.drawImage(image, 0, 0, target.width, target.height)
      }
      image.close()
    }).catch(() => { if (active) setPhotoError('Try a PNG or JPEG photo.') })
    return () => { active = false }
  }, [photo])

  function sample(x: number, y: number) {
    const img = canvas.current
    if (!img) return
    const px = Math.min(img.width - 1, Math.max(0, Math.round(x * img.width)))
    const py = Math.min(img.height - 1, Math.max(0, Math.round(y * img.height)))
    const left = Math.max(0, px - 2), top = Math.max(0, py - 2)
    const pixels = img.getContext('2d')?.getImageData(left, top, Math.min(5, img.width-left), Math.min(5, img.height-top)).data
    if (!pixels) return
    const rgb = [0, 0, 0]
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 128) continue
      for (let channel = 0; channel < 3; channel++) rgb[channel] += pixels[i + channel]
      count++
    }
    if (!count) { setPhotoError('Pick an opaque part of the photo.'); return }
    setPhotoError('')
    setHasSample(true)
    setPoint([px / Math.max(1, img.width - 1), py / Math.max(1, img.height - 1)])
    setColor('#' + rgb.map(value => Math.round(value / count).toString(16).padStart(2, '0')).join(''))
  }

  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const matches = (text: string) => terms.every(term => text.toLowerCase().includes(term))
  const choices = catalogSpools.filter(spool =>
    (all || terms.length || spool.quick) && matches('Bambu '+spool.family+' '+spool.label))

  return <section className="spool-picker" aria-label={`Choose palette color ${slot + 1}`} onKeyDown={e => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
  }}>
    <header className="panel-heading">
      {custom && <button className="icon-button" type="button" aria-label="Back to colors" title="Back" onClick={() => setCustom(false)}><ChevronLeft size={17} /></button>}
      <h2 ref={heading} tabIndex={-1}>{custom ? 'Custom color' : `Color ${slot + 1}`}</h2>
      {!custom && <button className="button ghost spool-toggle" type="button" aria-label="Use this color"
        aria-pressed={current.enabled!==false} disabled={!canToggle}
        title={canToggle?undefined:'Keep at least one color'} onClick={onToggle}><Power size={15} aria-hidden="true"/>
        {current.enabled===false?'Off':'On'}</button>}
      <button className="icon-button" type="button" aria-label="Close color picker" title="Close" onClick={onClose}><X size={17} /></button>
    </header>
    {custom ? <form className="custom-spool" onSubmit={e => {
      e.preventDefault()
      if (!photo || hasSample) onChoose({ name:'Custom '+color.toUpperCase(), color, density: 1.24, optics: .32, source: 'approximate' })
    }}>
      <div className="custom-color">
        <label className="manual-swatch" style={{backgroundColor: color}}><input aria-label="Pick a color" type="color" value={color} onChange={e => { setColor(e.target.value); setHasSample(true) }} /></label>
        <button type="button" className="button ghost" onClick={() => scan.current?.click()}><Camera size={15} /> Sample photo</button>
        <input ref={scan} hidden type="file" accept="image/png,image/jpeg" onChange={e => {
          const file = e.target.files?.[0]
          setPhotoError('')
          if (file && file.size <= 20_000_000) { setPoint([.5, .5]); setHasSample(false); setPhoto(file) }
          else if (file) setPhotoError('Choose a photo under 20 MB.')
          e.target.value = ''
        }} />
      </div>
      {photo && <div className="photo-sampling">
        <p>Pick a point on the filament.</p>
        <div className="photo-preview">
          <canvas ref={canvas} tabIndex={0} aria-label="Sample photo with the arrow keys" onPointerDown={e => {
            const rect = e.currentTarget.getBoundingClientRect()
            sample((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
          }} onKeyDown={e => {
            const moves: Record<string, [number, number]> = {ArrowLeft:[-.025,0], ArrowRight:[.025,0], ArrowUp:[0,-.025], ArrowDown:[0,.025], Enter:[0,0]}
            const move = moves[e.key]
            if (!move) return
            e.preventDefault()
            sample(point[0] + move[0], point[1] + move[1])
          }} />
          <span className="sample-point" style={{left: point[0]*100+'%', top:point[1]*100+'%'}} aria-hidden="true" />
        </div>
      </div>}
      {photoError && <p role="alert">{photoError}</p>}
      <button className="button primary" title="Uses estimated filament properties" disabled={Boolean(photo && !hasSample)}>Use color</button>
    </form> : <>
      <label className="spool-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Find a color" placeholder="Find a color" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <div className="picker-actions">
        {!terms.length && <button type="button" className="quiet" aria-pressed={all} onClick={() => setAll(!all)}><ListFilter size={15} aria-hidden="true"/>{all ? 'Popular colors' : 'All colors'}</button>}
        <button type="button" className="quiet" onClick={() => { setCustom(true); setColor(current.color) }}><Plus size={16} /> Custom color</button>
      </div>
      {catalogs.map(({name}) => {
        const group = choices.filter(spool => spool.family === name)
        return group.length ? <div className="swatch-group" key={name}>
          <h3>Bambu {name}</h3>
          <div className="swatch-grid">{group.map(spool => <Swatch key={spool.name} spool={spool} label={spool.label} active={current} onChoose={onChoose} />)}</div>
        </div> : null
      })}
      {terms.length > 0 && choices.length === 0 && <p className="picker-empty">No matching colors.</p>}
    </>}
  </section>
}

function Swatch({spool, label, active, onChoose}: {spool: Spool; label: string; active: Spool; onChoose:(spool: Spool)=>void}) {
  return <button type="button" className="spool-choice" title={spool.name} aria-label={spool.name}
    aria-pressed={active.name === spool.name && active.color.toLowerCase() === spool.color.toLowerCase()} onClick={() => onChoose(spool)}>
    <span style={{backgroundColor: spool.color}} aria-hidden="true" />
    <span>{label}</span>
  </button>
}
