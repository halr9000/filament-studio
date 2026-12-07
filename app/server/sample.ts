import sharp from 'sharp'

// A reproducible print study with four inks, varying line weights and broad tone areas.
export async function sampleArtwork() {
  const bands = [
    { color: '#d0a077', points: '0,310 82,264 152,259 226,202 269,238 358,155 401,196 436,217 495,270 543,236 614,270 700,249' },
    { color: '#9c8963', points: '0,359 95,326 145,342 234,312 287,348 353,291 418,283 459,335 515,320 573,281 700,322' },
    { color: '#64745a', points: '0,407 69,382 143,400 219,372 299,416 371,387 450,358 546,372 604,348 700,350' },
    { color: '#455747', points: '0,454 70,422 150,453 232,475 325,467 420,420 471,426 524,403 615,384 700,398' },
    { color: '#343a31', points: '0,495 74,476 179,535 247,550 341,537 455,490 566,474 644,448 700,431' },
    { color: '#242922', points: '0,558 80,581 170,620 260,623 382,605 467,577 550,556 642,512 700,484' }
  ]
  const mountain = bands.map(({color, points}, index) => {
    const polygon = `${points} 700,700 0,700`
    const strokes = Array.from({length: 36}, (_, line) => {
      const y = 158 + line * 15 + index * 8
      return `<path d="M-10 ${y} C145 ${y + 87} 210 ${y + 45} 305 ${y + 68} S550 ${y - 40} 710 ${y - 41}" opacity="${line % 3 === 0 ? '.55' : '.32'}"/>`
    })
    return `<clipPath id="band${index}"><polygon points="${polygon}"/></clipPath><polygon fill="${color}" points="${polygon}"/><g clip-path="url(#band${index})" fill="none" stroke="${index > 3 ? '#84906c' : '#f0dba9'}" stroke-width="2.8">${strokes.join('')}</g>`
  })
  const sky = Array.from({length: 23}, (_, i) => {
    const y = 20 + i * 13
    return `<path d="M0 ${y} Q350 ${y - 7} 700 ${y + 2}"/>`
  })
  const trees = Array.from({length: 22}, (_, i) => {
    const x = 445 + i * 12
    const y = 649 - Math.floor(i * 4.7)
    const h = 15 + ((i * 43) % 52)
    return `<path d="M${x} ${y - h} l${h * .22} ${h * .67} h-${h * .13} l${h * .16} ${h * .2} h-${h * .5} l${h * .16} -${h * .2} h-${h * .13}z"/>`
  })
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="700" height="700" viewBox="0 0 700 700">
    <rect width="700" height="700" fill="#d1a77d"/>
    <g fill="none" stroke="#ead0a3" stroke-width="2" opacity=".53">${sky.join('')}</g>
    <circle cx="422" cy="179" r="101" fill="#f1d9a1"/>
    <circle cx="422" cy="179" r="112" fill="none" stroke="#eed2a1" stroke-width="2" opacity=".75"/>
    ${mountain.join('')}
    <g fill="#252b23">${trees.join('')}</g>
  </svg>`)).png().toBuffer()
}
