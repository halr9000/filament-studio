export const exampleIds = ['arch','portrait'] as const
export type ExampleId = (typeof exampleIds)[number]
export const examples = {
  arch: {id:'arch', title:'Delicate Arch', kind:'Landscape', file:'delicate-arch.jpg'},
  portrait: {id:'portrait', title:'Mona Lisa', kind:'Portrait', file:'mona-lisa.jpg'},
} as const
