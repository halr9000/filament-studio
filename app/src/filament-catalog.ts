import type { Spool } from '../shared/project'

// Vendor sRGB swatches. The optical and density defaults are studio estimates.
export const catalogs = [
  {
    name: 'PLA Basic',
    source: 'https://store.bblcdn.eu/s8/default/903b60b06ac142e9b1b49ad53cfa4c82/Bambu_PLA_Basic_Hex_Code.pdf',
    colors: [
      ['Jade White', '#FFFFFF'], ['Beige', '#F7E6DE'], ['Light Gray', '#D1D3D5'], ['Black', '#000000'],
      ['Red', '#C12E1F'], ['Orange', '#FF6A13'], ['Sunflower Yellow', '#FEC600'], ['Bambu Green', '#00AE42'],
      ['Mistletoe Green', '#3F8E43'], ['Turquoise', '#00B1B7'], ['Cobalt Blue', '#0056B8'], ['Purple', '#5E43B7'],
      ['Silver', '#A6A9AA'], ['Gray', '#8E9089'], ['Magenta', '#EC008C'], ['Pink', '#F55A74'], ['Hot Pink', '#F5547C'],
      ['Pumpkin Orange', '#FF9016'], ['Gold', '#E4BD68'], ['Yellow', '#F4EE2A'], ['Bright Green', '#BECF00'],
      ['Bronze', '#847D48'], ['Cocoa Brown', '#6F5034'], ['Brown', '#9D432C'], ['Maroon Red', '#9D2235'],
      ['Cyan', '#0086D6'], ['Blue', '#0A2989'], ['Indigo Purple', '#482960'], ['Blue Grey', '#5B6579'], ['Dark Gray', '#545454']
    ]
  },
  {
    name: 'PLA Matte',
    source: 'https://store.bblcdn.eu/s8/default/f131f643495b417197832b291fc7b068/Bambu_PLA_Matte_Hex_Code.pdf',
    colors: [
      ['Ivory White', '#FFFFFF'], ['Bone White', '#CBC6B8'], ['Desert Tan', '#E8DBB7'], ['Charcoal', '#000000'],
      ['Terracotta', '#B15533'], ['Latte Brown', '#D3B7A7'], ['Lemon Yellow', '#F7D959'], ['Dark Green', '#68724D'],
      ['Grass Green', '#61C680'], ['Sky Blue', '#56B7E6'], ['Marine Blue', '#0078BF'], ['Lilac Purple', '#AE96D4'],
      ['Caramel', '#AE835B'], ['Dark Brown', '#7D6556'], ['Dark Chocolate', '#4D3324'], ['Sakura Pink', '#E8AFCF'],
      ['Mandarin Orange', '#F99963'], ['Plum', '#950051'], ['Scarlet Red', '#DE4343'], ['Dark Red', '#BB3D43'],
      ['Apple Green', '#C2E189'], ['Ice Blue', '#A3D8E1'], ['Dark Blue', '#042F56'], ['Ash Gray', '#9B9EA0'],
      ['Nardo Gray', '#757575']
    ]
  }
] as const

export const catalogSpools = catalogs.flatMap(group => group.colors.map(([name, color], index) => ({
  name: `Bambu ${group.name.slice(4)} ${name}`,
  label: name,
  family: group.name,
  color, density: 1.24, optics: .32, source: 'vendor' as const, quick: index < 8
})))

export function spoolProfile(spool: Spool): Spool {
  const { name, color, optics, density, source } = spool
  return { name, color, optics, density, source }
}
