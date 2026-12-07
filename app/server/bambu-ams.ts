import { randomBytes } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { isIPv4 } from 'node:net'
import { networkInterfaces } from 'node:os'
import { connect as connectTls, type TLSSocket } from 'node:tls'
import mqtt from 'mqtt-packet'

const serialPattern = /^01[PS][A-Z0-9]{12}$/
const accessPattern = /^[A-Za-z0-9]{8}$/
const port = 8883
const checkMs = 3500
const reportMs = 7000
const pairMs = 30 * 60_000
const pinMs = 5 * 60_000
const topicRoot = 'device/'
const statusRequest = JSON.stringify({pushing:{sequence_id:'0',command:'pushall'}})

export type AmsPrinter = {ip: string; serial: string; name?: string}
type Peer = AmsPrinter & {fingerprint: string}
export type AmsSlot = {
  index: number; state: 'loaded' | 'empty' | 'unknown'
  color?: string; material?: string; remaining?: number
}
type AmsInventory = {slots: AmsSlot[]; skippedExternal?: boolean}
export type AmsSnapshot = AmsPrinter & AmsInventory & {readAt: string}

export class AmsError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}
const noAddress = () => new AmsError(422, 'invalid_lan_ip', 'Enter the P1S’s IPv4 address on this computer’s local network.')
const noPeer = () => new AmsError(503, 'printer_unreachable', 'Couldn’t reach the P1S’s local connection. Check its IP and network.')
const wrongPeer = () => new AmsError(409, 'printer_identity_changed', 'Printer identity changed. Check its IP and serial before connecting.')
const noPair = () => new AmsError(409, 'ams_unpaired', 'Connect to the P1S first.')
const noAms = () => new AmsError(409, 'ams_unavailable', 'No supported four-slot AMS was reported.')
const noReport = () => new AmsError(504, 'ams_no_report', 'The P1S didn’t report its AMS. Try again or use a Bambu Studio palette.')

const toNumber = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0) >>> 0
function privateV4(ip: string) {
  if (!isIPv4(ip)) return false
  const address = toNumber(ip)
  return address >>> 24 === 10 || address >>> 20 === 0xac1 || address >>> 16 === 0xc0a8
}

// No DNS, private-network probing, off-link addresses, router-directed addresses
// or arbitrary ports. An explicit address must be a different host on a local subnet.
export function isOnLocalSubnet(ip: string, interfaces = networkInterfaces()) {
  if (!privateV4(ip)) return false
  const address = toNumber(ip)
  const locals = Object.values(interfaces).flatMap(entries => entries ?? [])
    .filter(nic => nic.family === 'IPv4')
  if (locals.some(nic => nic.address === ip)) return false
  return locals.some(nic => {
    if (nic.internal || !privateV4(nic.address) || !isIPv4(nic.netmask)) return false
    const mask = toNumber(nic.netmask)
    // Ordinary directly connected LANs only; ignore no-mask or /31-/32 routes.
    if (mask < 0xff000000 || mask >= 0xfffffffe) return false
    const network = (toNumber(nic.address) & mask) >>> 0
    const broadcast = (network | ~mask) >>> 0
    return (address & mask) >>> 0 === network && address !== network && address !== broadcast
  })
}

export function parseAdvertisement(payload: Buffer, sourceIp: string, onLink = isOnLocalSubnet): AmsPrinter | undefined {
  if (payload.length > 4096 || !onLink(sourceIp)) return
  const [line,...headers] = payload.toString('utf8').split(/\r?\n/)
  if (line !== 'NOTIFY * HTTP/1.1') return
  const fields = new Map<string,string>()
  for (const header of headers) {
    const colon = header.indexOf(':')
    if (colon < 1) continue
    const name = header.slice(0,colon).toLowerCase().trim()
    if (fields.has(name)) return
    fields.set(name,header.slice(colon+1).trim())
  }
  const serial = fields.get('usn') ?? ''
  if (!serialPattern.test(serial) || fields.get('devmodel.bambu.com') !== 'C12' ||
      !fields.get('nt')?.startsWith('urn:bambulab-com:device:') || fields.get('location') !== sourceIp ||
      fields.get('nts') === 'ssdp:byebye') return
  const name = fields.get('devname.bambu.com')?.replace(/[\u0000-\u001f\u007f]/g,'').slice(0,48)
  return {ip:sourceIp,serial,...(name ? {name} : {})}
}

let discovery: Promise<AmsPrinter[]> | undefined
function discover() {
  if (discovery) return discovery
  discovery = new Promise<AmsPrinter[]>(resolve => {
    const found = new Map<string,AmsPrinter>()
    const sockets = [2021,1990].map(udpPort => {
      const socket = createSocket({type:'udp4',reuseAddr:true})
      socket.on('error', () => {}) // Bambu Studio can hold the port; manual IP still works.
      socket.on('message', (payload, peer) => {
        if(found.size >= 12) return
        const device = parseAdvertisement(payload,peer.address)
        if (device) found.set(device.ip,device)
      })
      socket.bind(udpPort,'0.0.0.0',() => {
        try { socket.addMembership('239.255.255.250') } catch { /* broadcast still works */ }
      })
      return socket
    })
    setTimeout(() => {
      for(const socket of sockets) { try { socket.close() } catch { /* failed to bind */ } }
      resolve([...found.values()])
    },7000)
  }).finally(() => {discovery=undefined})
  return discovery
}

function scalarId(input: unknown) {
  return typeof input === 'number' && Number.isInteger(input) ? input :
    typeof input === 'string' && /^\d{1,2}$/.test(input) ? Number(input) : -1
}

export function parseAmsReport(body: unknown): AmsInventory | undefined {
  const print = (body as {print?: any} | null)?.print
  const ams = print?.ams
  if (!Array.isArray(ams?.ams) || typeof ams.tray_exist_bits !== 'string' || !/^[\da-f]{1,4}$/i.test(ams.tray_exist_bits)) return
  if (ams.ams.length !== 1) throw noAms()
  const unit = ams.ams[0], id = scalarId(unit?.id)
  if (id < 0 || id > 3 || !Array.isArray(unit.tray) || unit.tray.length > 4) throw noAms()
  const exist = parseInt(ams.tray_exist_bits,16)
  const slots = Array.from({length:4},(_,index): AmsSlot => {
    if (!(exist & (1 << (id * 4 + index)))) return {index,state:'empty'}
    const tray = unit.tray.find((tray: any) => scalarId(tray?.id) === index)
    const color = typeof tray?.tray_color === 'string' && /^(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(tray.tray_color) &&
      !(tray.tray_color.length===8 && tray.tray_color.endsWith('00'))
      ? '#'+tray.tray_color.slice(0,6).toUpperCase() : undefined
    const material = typeof tray?.tray_type === 'string' && /^[a-z0-9][a-z0-9 -]{0,23}$/i.test(tray.tray_type.trim())
      ? tray.tray_type.trim() : undefined
    const remaining = typeof tray?.remain === 'number' && Number.isInteger(tray.remain) && tray.remain >= 0 && tray.remain <=100
      ? tray.remain : undefined
    return {index,state: color && material ? 'loaded' : 'unknown',...(color ? {color} : {}),
      ...(material ? {material} : {}),...(remaining === undefined ? {} : {remaining})}
  })
  const skippedExternal = typeof print?.vt_tray?.tray_type === 'string' && !!print.vt_tray.tray_type.trim()
  return {slots,...(skippedExternal ? {skippedExternal:true} : {})}
}

function tlsPeer(ip: string, expected?: Peer, signal?: AbortSignal): Promise<{socket: TLSSocket; peer: Peer}> {
  if (!isOnLocalSubnet(ip)) return Promise.reject(noAddress())
  if (signal?.aborted) return Promise.reject(noPair())
  return new Promise((resolve,reject) => {
    // Bambu presents a device leaf that isn't publicly trusted. Pin the
    // credential-free check's cert and validate again before writing CONNECT.
    const socket = connectTls({host:ip,port,rejectUnauthorized:false,minVersion:'TLSv1.2'})
    const timer = setTimeout(() => fail(noPeer()),checkMs)
    const cancel = () => fail(noPair())
    signal?.addEventListener('abort',cancel,{once:true})
    function clean() {clearTimeout(timer);signal?.removeEventListener('abort',cancel)}
    function fail(error: AmsError) {clean();socket.destroy();reject(error)}
    socket.on('error', () => fail(noPeer()))
    socket.once('close', () => fail(noPeer()))
    socket.once('secureConnect', () => {
      const cert = socket.getPeerCertificate()
      const cn = cert?.subject?.CN
      const serial = typeof cn === 'string' ? cn.replace(/\.bambulab\.com$/i,'') : ''
      if (!serialPattern.test(serial) || !cert.fingerprint256) {
        return fail(new AmsError(422,'unsupported_printer','The address didn’t identify a Bambu Lab P1S.'))
      }
      if (expected && (serial !== expected.serial || cert.fingerprint256 !== expected.fingerprint)) return fail(wrongPeer())
      clean()
      resolve({socket,peer:{ip,serial,fingerprint:cert.fingerprint256}})
    })
  })
}

async function probe(ip: string, signal?: AbortSignal) {
  const {socket,peer} = await tlsPeer(ip,undefined,signal)
  socket.destroy()
  return peer
}

async function readInventory(peer: Peer, code: Buffer, signal?: AbortSignal) {
  const {socket} = await tlsPeer(peer.ip,peer,signal)
  return inventoryOverSocket(socket,peer.serial,code,reportMs,signal)
}

// No generic publish interface. Only request the currently authenticated
// printer's status; subscribe to that one printer's report topic.
export function inventoryOverSocket(socket: TLSSocket, serial: string, code: Buffer, timeout=reportMs, signal?: AbortSignal): Promise<AmsInventory> {
  return new Promise((resolve,reject) => {
    const report=topicRoot+serial+'/report'
    const parser=mqtt.parser({protocolVersion:4})
    let received=0, finished=false, stage=0
    const timer=setTimeout(() => finish(noReport()),timeout)
    const cancel=() => finish(noPair())
    function finish(error?: AmsError, inventory?: AmsInventory) {
      if(finished) return
      finished=true
      clearTimeout(timer)
      signal?.removeEventListener('abort',cancel)
      socket.destroy()
      if(error) reject(error)
      else resolve(inventory!)
    }
    if (signal?.aborted) return cancel()
    signal?.addEventListener('abort',cancel,{once:true})
    if(serial.length!==15 || !serialPattern.test(serial) || code.length!==8 ||
      !code.every(c => (c>=48 && c<=57) || (c>=65 && c<=90) || (c>=97 && c<=122))) return finish(noPair())
    parser.on('error',() => finish(noReport()))
    parser.on('packet',(packet: any) => {
      if(finished) return
      if(stage===0 && packet.cmd==='connack'){
        if(packet.returnCode!==0) return finish(new AmsError(401,'ams_auth_failed','The P1S rejected the LAN access code.'))
        stage=1
        socket.write(mqtt.generate({cmd:'subscribe',messageId:1,subscriptions:[{topic:report,qos:0}]}))
      } else if(stage===1 && packet.cmd==='suback' && packet.messageId===1){
        if(packet.granted?.[0]!==0) return finish(noReport())
        stage=2
        socket.write(mqtt.generate({cmd:'publish',topic:topicRoot+serial+'/request',qos:0,payload:statusRequest}))
      } else if(stage===2 && packet.cmd==='publish' && packet.topic===report && !packet.retain){
        let body: unknown
        try { body=JSON.parse(packet.payload.toString('utf8')) } catch { return }
        try {
          const inventory=parseAmsReport(body)
          if(inventory) finish(undefined,inventory)
        } catch(error) {finish(error instanceof AmsError ? error : noReport())}
      }
    })
    socket.on('data', chunk => {
      received+=chunk.length
      if(received>512*1024) return finish(noReport())
      try {parser.parse(chunk)} catch {finish(noReport())}
    })
    socket.once('error',() => finish(noReport()))
    socket.once('close',() => finish(noReport()))
    // Encode this short fixed CONNECT frame directly so the MQTT library
    // never gets the access code, even if its debug logging is enabled.
    const clientId=Buffer.from('filament-'+randomBytes(6).toString('hex'),'ascii')
    const fields=Buffer.from('\u0000\u0004MQTT\u0004\u00c2\u0000\u000a','latin1')
    const packet=Buffer.concat([
      Buffer.from([0x10,fields.length+2+clientId.length+2+4+2+code.length]), fields,
      Buffer.from([0,clientId.length]),clientId,
      Buffer.from('\u0000\u0004bblp\u0000\u0008','ascii'),code
    ])
    socket.write(packet,() => packet.fill(0))
  })
}

export function createAmsSession(transport={discover,probe,readInventory}, onLink=isOnLocalSubnet) {
  let checked: {peer:Peer;expires:number} | undefined
  let pairing: {peer:Peer;code:Buffer;snapshot:AmsSnapshot;timer:NodeJS.Timeout} | undefined
  let activeOperation: AbortController | undefined
  function clearPairing() {
    checked=undefined
    if (!pairing) return
    clearTimeout(pairing.timer)
    pairing.code.fill(0)
    pairing=undefined
  }
  function disconnect() {activeOperation?.abort();clearPairing()}
  const guarded=async<T>(run: (signal:AbortSignal) => Promise<T>) => {
    if(activeOperation) throw new AmsError(409,'ams_busy','Wait for the current printer check.')
    const operation=new AbortController()
    activeOperation=operation
    try {return await run(operation.signal)} finally {activeOperation=undefined}
  }
  const snapshot=(peer:Peer, inventory:AmsInventory):AmsSnapshot =>
    ({ip:peer.ip,serial:peer.serial,readAt:new Date().toISOString(),...inventory})
  return {
    discover: transport.discover,
    async check(ip:string) {
      if(!onLink(ip)) throw noAddress()
      return guarded(async signal => {
        checked=undefined
        const peer=await transport.probe(ip,signal)
        if(signal.aborted) throw noPair()
        if(peer.ip!==ip || peer.serial.length!==15 || !serialPattern.test(peer.serial)) throw wrongPeer()
        if(pairing && (pairing.peer.ip!==ip || pairing.peer.fingerprint!==peer.fingerprint)) clearPairing()
        checked={peer,expires:Date.now()+pinMs}
        return {ip,serial:peer.serial}
      })
    },
    async connect(ip:string,serial:string,accessCode:string) {
      if(!onLink(ip)) throw noAddress()
      if(accessCode.length!==8 || !accessPattern.test(accessCode))
        throw new AmsError(422,'invalid_access_code','Enter the 8-character LAN access code.')
      return guarded(async signal => {
        if(!checked || checked.expires<Date.now() || checked.peer.ip!==ip || checked.peer.serial!==serial)
          throw new AmsError(409,'ams_check_required','Check this P1S’s address before entering its access code.')
        const {peer}=checked
        const code=Buffer.from(accessCode,'ascii')
        let retained=false
        try {
          const result=snapshot(peer,await transport.readInventory(peer,code,signal))
          if(signal.aborted) throw noPair()
          clearPairing()
          const timer=setTimeout(() => {if(pairing?.code===code) disconnect()},pairMs)
          timer.unref()
          pairing={peer,code,snapshot:result,timer}
          retained=true
          return result
        } finally {if(!retained) code.fill(0)}
      })
    },
    snapshot() {if(!pairing) throw noPair();return pairing.snapshot},
    async refresh() {
      return guarded(async signal => {
        if(!pairing) throw noPair()
        const active=pairing
        try {
          const result=snapshot(active.peer,await transport.readInventory(active.peer,active.code,signal))
          if(signal.aborted || pairing!==active) throw noPair()
          active.snapshot=result
          return result
        } catch(error) {
          if(pairing===active && error instanceof AmsError && ['printer_identity_changed','ams_auth_failed'].includes(error.code)) disconnect()
          throw error
        }
      })
    },
    disconnect
  }
}
