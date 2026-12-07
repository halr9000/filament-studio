import sharp from 'sharp'
import { cropAperture, cropTransform, clamp } from '../shared/crop'
import { borderColor } from '../shared/palette'
import { renderedProject } from '../shared/appearance'
import { inspectCutout } from './decal-check'
import { polygonMask } from '../shared/shapes'
import { printModes } from '../shared/print-modes'
import { type Project, type Proof } from '../shared/project'
import { predictFrontlitColor } from './vendor/kromacut/calibration'
import { rgbToLab, deltaE2000, type Rgb } from './vendor/kromacut/colorDifference'

export const firstLayer = 0.16
export const regularLayer = 0.08
export const layerTop = (index: number) => Number((firstLayer + index * regularLayer).toFixed(2))
const hexRgb = (hex: string): Rgb => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Rgb
const rgbHex = (rgb: Rgb) => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('')
const byte = (n: number) => Math.round(Math.max(0, Math.min(255, n)))
const rgbKey = (r: number, g: number, b: number) => (r << 16) | (g << 8) | b
const rgbOf = (key: number): Rgb => [key >> 16, (key >> 8) & 255, key & 255]

function inside(p: Project, x: number, y: number, inset: number) {
  const w = p.width / 2 - inset
  const h = p.height / 2 - inset
  if (w <= 0 || h <= 0 || Math.abs(x) >= w || Math.abs(y) >= h) return false
  if (p.shape === 'Ellipse') return (x / w) ** 2 + (y / h) ** 2 < 1
  if (p.shape === 'Arch') {
    const r = Math.min(w, h)
    return y >= -h + r || (x / w) ** 2 + ((y + h - r) / r) ** 2 < 1
  }
  if (p.shape === 'Rounded') {
    const r = Math.max(0, Math.min(p.radius - inset, w, h))
    return Math.hypot(Math.max(0, Math.abs(x) - w + r), Math.max(0, Math.abs(y) - h + r)) <= r
  }
  return true
}

function isAccent(pattern: Project['pattern'], x: number, y: number) {
  const wave = {
    Solid: 0, Rings: Math.sin(Math.hypot(x, y) * 1.65),
    Weave: Math.sin(x * 1.4) * Math.sin(y * 1.4), Strata: Math.sin((x * .35 + y) * 1.7)
  }[pattern]
  return wave>=.5
}

function cleanDiagonalContacts(mask: Uint8Array, columns: number, rows: number) {
  let removed = 0
  for (let y = 0; y < rows - 1; y++) {
    for (let x = 0; x < columns - 1; x++) {
      const a = y * columns + x
      const b = a + 1
      const c = a + columns
      const d = c + 1
      if ((mask[a] && mask[d] && !mask[b] && !mask[c]) ||
          (mask[b] && mask[c] && !mask[a] && !mask[d])) {
        mask[a + (mask[a] ? columns + 1 : columns)] = 0
        removed++
      }
    }
  }
  return removed
}

function countIslands(mask: Uint8Array, columns: number, rows: number) {
  const visited = new Uint8Array(mask.length)
  let count = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || visited[i]) continue
    count++
    const queue = [i]
    visited[i] = 1
    for (let start = 0; start < queue.length; start++) {
      const cell = queue[start]
      const x = cell % columns
      const y = Math.floor(cell / columns)
      const neighbors = [x > 0 ? cell - 1 : -1, x + 1 < columns ? cell + 1 : -1,
        y > 0 ? cell - columns : -1, y + 1 < rows ? cell + columns : -1]
      for (const neighbor of neighbors) {
        if (neighbor < 0 || !mask[neighbor] || visited[neighbor]) continue
        visited[neighbor] = 1
        queue.push(neighbor)
      }
    }
  }
  return count
}

async function photoReader(source: Buffer,p:Project) {
  const {data,info}=await sharp(source).rotate(p.rotation).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  const frame=cropAperture(p)
  const {scale,x:shiftX,y:shiftY}=cropTransform(p,frame,info)
  const maxX=info.width-1,maxY=info.height-1
  // Sampling the source directly bounds memory even for a very wide or heavily zoomed image.
  return (x:number,y:number) => {
    const u=(x-shiftX)/scale + info.width/2 - .5
    const v=(y-shiftY)/scale + info.height/2 - .5
    if (u<-.5 || v<-.5 || u>maxX+.5 || v>maxY+.5) return undefined
    const px=clamp(u,0,maxX),py=clamp(v,0,maxY)
    const x0=Math.floor(px),y0=Math.floor(py),x1=Math.min(maxX,x0+1),y1=Math.min(maxY,y0+1)
    const f=px-x0,g=py-y0
    const points=[(y0*info.width+x0)*4,(y0*info.width+x1)*4,(y1*info.width+x0)*4,(y1*info.width+x1)*4]
    const weights=[(1-f)*(1-g),f*(1-g),(1-f)*g,f*g]
    let a=0,r=0,gc=0,b=0
    for(let i=0;i<4;i++){
      const k=points[i],w=weights[i]*data[k+3]/255
      a+=w;r+=data[k]*w;gc+=data[k+1]*w;b+=data[k+2]*w
    }
    return a>0 ? {alpha:a,rgb:[r/a,gc/a,b/a] as Rgb} : undefined
  }
}

function proofImages(sample: Awaited<ReturnType<typeof photoReader>>, p: Project, print: Buffer, columns: number, rows: number) {
  const png = (data: Buffer, width: number, height: number) => sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer()
  const aperture=cropAperture(p)
  const scale=640/Math.max(aperture.width,aperture.height)
  const sourceW=Math.max(1,Math.round(aperture.width*scale))
  const sourceH=Math.max(1,Math.round(aperture.height*scale))
  const originalPixels=Buffer.alloc(sourceW*sourceH*4)
  for(let y=0;y<sourceH;y++) for(let x=0;x<sourceW;x++){
    const q=sample(((x+.5)/sourceW-.5)*aperture.width,((y+.5)/sourceH-.5)*aperture.height)
    if(q) originalPixels.set([...q.rgb.map(byte),byte(q.alpha*255)],(y*sourceW+x)*4)
  }
  return Promise.all([png(originalPixels,sourceW,sourceH),png(print,columns,rows)])
}

function compose(sample: Awaited<ReturnType<typeof photoReader>>, p: Project, columns: number, rows: number) {
  const inset = p.mat + p.frame
  const contains = polygonMask(p.shape,p.width,p.height) ?? ((x:number,y:number,border:number)=>inside(p,x,y,border))
  const rgba = Buffer.alloc(columns * rows * 4)
  const mask = new Uint8Array(columns * rows)
  const accentPixels = new Uint8Array(mask.length)
  const mat = hexRgb(borderColor(p,'mat').spool.color)
  const accent = p.pattern==='Solid' ? mat : hexRgb(borderColor(p,'accent').spool.color)
  const frame = hexRgb(borderColor(p,'frame').spool.color)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const x = ((col + .5) / columns - .5) * p.width
      const y = ((row + .5) / rows - .5) * p.height
      if (!contains(x,y,0)) continue
      const i = row * columns + col
      let rgb = mat
      if (contains(x,y,inset)) {
        const photo=sample(x,y)
        const alpha=photo?.alpha ?? 0
        if (p.decal && alpha * 255 < p.alpha) continue
        if (photo) {
          const [r,g,b]=photo.rgb
          const luma = .2126*r + .7152*g + .0722*b
          rgb = rgb.map((background, k) => {
            const saturated = luma + (photo.rgb[k] - luma) * (1 + p.saturation / 100)
            const adjusted = (saturated - 128) * (1 + p.contrast / 65) + 128 + p.exposure * 2
            return byte(byte(adjusted) * alpha + background * (1 - alpha))
          }) as Rgb
        }
      } else if (p.decal) {
        continue
      } else if (!contains(x,y,p.frame)) {
        rgb = frame
      } else if (isAccent(p.pattern, x, y)) {
        rgb = accent
        accentPixels[i] = 1
      }
      rgba.set([...rgb, 255], i * 4)
      mask[i] = 1
    }
  }
  let removed = 0
  for (let changed = cleanDiagonalContacts(mask, columns, rows); changed; changed = cleanDiagonalContacts(mask, columns, rows)) removed += changed
  for (let i = 0; i < mask.length; i++) if (!mask[i]) rgba[i * 4 + 3] = 0
  return { rgba, mask, accentPixels, mat, removed }
}

function orders(available: number[], maxBands: number, prefix: number[] = []): number[][] {
  if (prefix.length === maxBands) return [prefix]
  const longer = available.filter(slot => !prefix.includes(slot)).flatMap(slot => orders(available, maxBands, [...prefix, slot]))
  return prefix.length >= 2 ? [prefix, ...longer] : longer
}

const distance = (a: ReturnType<typeof rgbToLab>, b: ReturnType<typeof rgbToLab>) =>
  (a.L - b.L) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2

export async function optimize(source: Buffer, project: Project) {
  const p=renderedProject(project)
  const profile = printModes[p.mode]
  const columns = Math.ceil(p.width / profile.pitch)
  const rows = Math.ceil(p.height / profile.pitch)
  const sample=await photoReader(source,p)
  const {rgba, mask, accentPixels, mat, removed} = compose(sample, p, columns, rows)
  const decalIssue = p.decal ? inspectCutout(mask, columns, rows, p.width, p.height) : undefined
  if (decalIssue?.kind === 'empty') {
    const [original, preview] = await proofImages(sample, p, rgba, columns, rows)
    const proof: Omit<Proof, 'original' | 'preview'> = {
      width:p.width, height:p.height, peak:0, layers:[], swaps:0, minutes:[0,0],
      grams:[0,0,0,0], length:[0,0,0,0], deltaE:0, warnings:[], decalIssue
    }
    return { proof, original, preview, heightField:new Uint8Array(mask.length), columns, rows }
  }
  const counts = new Map<number, number>()
  const available = p.spools.flatMap((spool, i) => spool.enabled === false ? [] : [i])
  let accentCount = 0
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    if (accentPixels[i]) {accentCount++; continue}
    const j = i * 4
    const key = rgbKey(rgba[j] & 248, rgba[j + 1] & 248, rgba[j + 2] & 248)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  // The print has one global filament order. Give each possible accent equal
  // weight when fitting that order, so picking one never refits the photo.
  if (accentCount) for (const slot of available) {
    const [r,g,b] = hexRgb(p.spools[slot].color)
    const key = rgbKey(r & 248, g & 248, b & 248)
    counts.set(key, (counts.get(key) ?? 0) + accentCount / available.length)
  }
  if (!counts.size) throw new Error('The cutout is empty. Lower the alpha threshold or use a PNG with visible artwork.')
  const points = [...counts].sort((a,b) => b[1] - a[1]).slice(0, 180).map(([key,n]) => ({ lab: rgbToLab(rgbOf(key)), n }))
  const weight = points.reduce((sum, point) => sum + point.n, 0)
  const maxBands=p.allColors ? available.length : Math.min(profile.bands,available.length)
  const candidates = orders(available,maxBands).filter(order=>!p.allColors || order.length===available.length).map(order => {
    const slots = order.flatMap((slot, band) => Array(band === 0 ? 2 : profile.layers).fill(slot) as number[])
    let current = hexRgb(p.spools[slots[0]].color)
    const palette = slots.map((slot, index) => {
      const spool = p.spools[slot]
      if (index) current = predictFrontlitColor(spool.color, 1, regularLayer, [spool.optics, spool.optics, spool.optics], rgbHex(current))
      return { rgb: current, lab: rgbToLab(current) }
    })
    const error = points.reduce((sum, point) => sum + point.n * Math.sqrt(
      Math.min(...palette.slice(1).map(color => distance(point.lab, color.lab)))), 0) / weight
    return { slots, palette, score: error + profile.penalty * (order.length - 1) }
  }).sort((a,b) => a.score - b.score)

  const { slots, palette } = candidates[0]
  const heightField = new Uint8Array(mask.length)
  const print = Buffer.alloc(rgba.length)
  const assigned = new Map<number, {best: number; error: number}>()
  function layerFor(key: number) {
    let choice = assigned.get(key)
    if (!choice) {
      const rgb = rgbOf(key)
      const lab = rgbToLab(rgb)
      let best = 1
      for (let k = 2; k < palette.length; k++) {
        if (distance(lab, palette[k].lab) < distance(lab, palette[best].lab)) best = k
      }
      choice = { best, error: deltaE2000(rgb, palette[best].rgb) }
      assigned.set(key, choice)
    }
    return choice
  }
  let peak = 0
  let totalError = 0
  let pixels = 0
  const backgroundHeight = layerFor(rgbKey(...mat)).best+1
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const j = i * 4
    heightField[i] = accentPixels[i] ? backgroundHeight : layerFor(rgbKey(rgba[j], rgba[j + 1], rgba[j + 2])).best + 1
  }
  let raisedSwatch=false
  let forced: {left: number; top: number; size: number; height: number} | undefined
  if (p.allColors && available.length>1 && !decalIssue?.blocked) {
    const lastColor=slots[slots.length-1]
    const lastStart=slots.indexOf(lastColor)+1
    // Guarantee enough continuous last-color area to actually survive slicing.
    // Prefer an area already assigned to that band, otherwise the least visible change.
    const size=Math.max(3,Math.ceil(2/profile.pitch))
    const stride=columns+1
    const penalties=new Float64Array(stride*(rows+1))
    const holes=new Uint32Array(penalties.length)
    for(let y=0;y<rows;y++){
      let penalty=0,gaps=0
      for(let x=0;x<columns;x++){
        const i=y*columns+x,j=(y+1)*stride+x+1
        if(!mask[i]) gaps++
        else if(heightField[i]<lastStart){
          const rgb=accentPixels[i] ? mat : [rgba[i*4],rgba[i*4+1],rgba[i*4+2]] as Rgb
          penalty+=1+Math.max(0,deltaE2000(rgb,palette[lastStart-1].rgb)-deltaE2000(rgb,palette[heightField[i]-1].rgb))
        }
        penalties[j]=penalties[j-stride]+penalty
        holes[j]=holes[j-stride]+gaps
      }
    }
    const sum=(a:Float64Array|Uint32Array,x:number,y:number) =>
      a[(y+size)*stride+x+size]-a[y*stride+x+size]-a[(y+size)*stride+x]+a[y*stride+x]
    let best=Infinity, ax=0,ay=0
    for(let y=0;y<=rows-size;y++) for(let x=0;x<=columns-size;x++){
      if(sum(holes,x,y)) continue
      const score=sum(penalties,x,y)
      if(score<best){best=score;ax=x;ay=y}
    }
    if(!Number.isFinite(best)) throw new Error('This cutout has no continuous area wide enough for every color. Try Auto colors or a larger canvas.')
    forced = {left:ax, top:ay, size, height:lastStart}
    for(let y=ay;y<ay+size;y++) for(let x=ax;x<ax+size;x++){
      const i=y*columns+x
      if(heightField[i]<lastStart){heightField[i]=lastStart;raisedSwatch=true}
    }
  }
  // Avoid a non-manifold vertical edge where two higher steps touch only at a corner.
  let adjusted = 0
  for (let z = palette.length; z > 2; z--) {
    let changed: boolean
    do {
      changed = false
      for (let y = 0; y < rows - 1; y++) {
        for (let x = 0; x < columns - 1; x++) {
          const a = y * columns + x
          const b = a + 1
          const c = a + columns
          const d = c + 1
          const ha = heightField[a] >= z, hb = heightField[b] >= z
          const hc = heightField[c] >= z, hd = heightField[d] >= z
          if (!(ha && hd && !hb && !hc) && !(hb && hc && !ha && !hd)) continue
          const first = ha ? b : a
          const second = ha ? c : d
          const bridge = heightField[first] >= heightField[second] ? first : second
          if (heightField[bridge]) {
            heightField[bridge] = z
            changed = true
            adjusted++
          }
        }
      }
    } while (changed)
  }
  if (accentCount) {
    // Heal the neutral mat before setting accents. If the pattern introduces
    // a corner-only contact, revert a mat cell without touching the art.
    const neutral = heightField.slice()
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || !accentPixels[i]) continue
      const j = i*4, x=i%columns, y=Math.floor(i/columns)
      const layer = layerFor(rgbKey(rgba[j], rgba[j+1], rgba[j+2])).best+1
      const reserved = forced && x>=forced.left && x<forced.left+forced.size && y>=forced.top && y<forced.top+forced.size
      if(layer!==backgroundHeight) heightField[i] = Math.max(layer, reserved ? forced!.height : 0)
    }
    const retry: number[] = []
    const check = (a: number) => {
      const b=a+1,c=a+columns,d=c+1
      const lows = Math.min(Math.max(heightField[a],heightField[d]), Math.max(heightField[b],heightField[c]))
      const highs = Math.max(Math.min(heightField[a],heightField[d]), Math.min(heightField[b],heightField[c]))
      if (highs<=lows) return
      const restore=[a,b,c,d].find(i => (heightField[i]>lows)!==(neutral[i]>lows))
      if(restore===undefined) return // Already present in the neutral relief.
      heightField[restore]=neutral[restore]
      adjusted++
      const x=restore%columns,y=Math.floor(restore/columns)
      for(let u=Math.max(0,x-1);u<=Math.min(columns-2,x);u++)
        for(let v=Math.max(0,y-1);v<=Math.min(rows-2,y);v++) retry.push(v*columns+u)
    }
    for(let y=0;y<rows-1;y++) for(let x=0;x<columns-1;x++) check(y*columns+x)
    // Every repair reverts one changed accent, so this always converges.
    for(let i=0;i<retry.length;i++) check(retry[i])
  }
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue
    const j = i * 4
    const key = rgbKey(rgba[j], rgba[j + 1], rgba[j + 2])
    const choice = assigned.get(key)!
    const selected = heightField[i] - 1
    print.set([...palette[selected].rgb, 255], j)
    peak = Math.max(peak, selected + 1)
    totalError += selected === choice.best ? choice.error : deltaE2000(rgbOf(key), palette[selected].rgb)
    pixels++
  }
  const plan = slots.slice(0, peak).map((slot, index) => ({ index, slot: slot + 1, top: layerTop(index) }))
  const swaps = plan.filter((layer, i) => i && layer.slot !== plan[i - 1].slot).length
  const area = p.width * p.height / mask.length
  const volume = [0, 0, 0, 0]
  const cells = new Array<number>(peak).fill(0)
  for (const layers of heightField) if (layers) cells[layers - 1]++
  let active = 0
  for (let z = peak - 1; z >= 0; z--) {
    active += cells[z]
    volume[slots[z]] += active * area * (z === 0 ? firstLayer : regularLayer)
  }
  const grams = volume.map((v, i) => v * p.spools[i].density / 1000)
  const length = volume.map(v => v / (Math.PI * (.875 ** 2) * 1000))
  const total = volume.reduce((sum, part) => sum + part, 0)
  const minutes: [number, number] = [
    Math.ceil(6 + total / 240 + 1.3 * swaps), Math.ceil(10 + total / 115 + 3 * swaps)
  ]
  const warnings = ['Spool optics are estimated. Color may differ on the printer.', 'Time is approximate. Material excludes brim, prime and purge.']
  const islands = p.decal ? decalIssue?.pieces ?? 1 : countIslands(mask, columns, rows)
  if (islands > 1) warnings.push(`The outline contains ${islands} separate pieces.`)
  if (removed) warnings.push('Diagonal-only contacts were trimmed at relief resolution.')
  if (raisedSwatch) warnings.push('Use every enabled color raised a small part of the relief to retain the final color. Check the proof.')
  if (adjusted) warnings.push('Some relief steps were joined to avoid corner-only contact.')

  const [original, preview] = await proofImages(sample,p,print,columns,rows)
  const proof: Omit<Proof, 'original' | 'preview'> = {
    width: p.width, height: p.height, peak: layerTop(peak - 1), layers: plan, swaps,
    minutes, grams, length, deltaE: Number((totalError / pixels).toFixed(1)), warnings, decalIssue
  }
  return { proof, original, preview, heightField, columns, rows }
}
