type ClipboardImageItem = Pick<ClipboardItem,'types'|'getType'>
type PasteFiles = Pick<DataTransfer,'files'|'items'>

export async function readClipboardImage(items:readonly ClipboardImageItem[]):Promise<File|undefined> {
  for(const item of items) {
    const mime=item.types.find(type=>type==='image/png' || type==='image/jpeg')
    if(!mime)continue
    const blob=await item.getType(mime)
    return new File([blob],mime==='image/png'?'Pasted image.png':'Pasted image.jpg',{type:mime})
  }
}
export function pastedImage(clipboard:PasteFiles|null|undefined):File|undefined {
  return Array.from(clipboard?.files ?? []).find(file=>file.type.startsWith('image/')) ??
    Array.from(clipboard?.items ?? []).find(item=>item.kind==='file' && item.type.startsWith('image/'))?.getAsFile() ?? undefined
}
