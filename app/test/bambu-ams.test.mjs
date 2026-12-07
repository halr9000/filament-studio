import test from 'node:test'
import assert from 'node:assert/strict'
import { Duplex } from 'node:stream'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import mqtt from 'mqtt-packet'
import { AmsError, isOnLocalSubnet, parseAdvertisement, parseAmsReport, createAmsSession, inventoryOverSocket } from '../server/bambu-ams.ts'

const ip='192.168.50.23', serial='01PABCDEFGHIJKL', code='EXAMPLE8'
const interfaces={wifi:[{family:'IPv4',address:'192.168.50.6',netmask:'255.255.255.0',internal:false}]}
const onLink=host=>isOnLocalSubnet(host,interfaces)
const body = {print:{ams:{tray_exist_bits:'b',ams:[{id:'0',tray:[
  {id:'0',tray_color:'A1B2C3FF',tray_type:'PLA',remain:61},
  {id:'1',tray_color:'GARBAGE',tray_type:''},
  {id:'2',tray_color:'FFFFFF00',tray_type:'PLA',remain:77},
  {id:'3',tray_color:'AABBCCFF',tray_type:'PETG',remain:-1},
]}]},vt_tray:{tray_type:'PLA'}}}

test('only distinct RFC1918 IPv4 hosts on attached subnets pass; no DNS, payload ports, or broadcasts',()=>{
  assert.equal(onLink(ip),true)
  for(const invalid of ['127.0.0.1','::1','localhost','192.168.50.6','192.168.50.0','192.168.50.255','192.168.51.2','192.168.50.23:8884','8.8.8.8','192.168.050.23','169.254.0.21']) {
    assert.equal(onLink(invalid),false,invalid)
  }
})

test('discovery accepts only matching P1S sender, address and serial; never follows an advertised URL',()=>{
  const advert = (location=ip,model='C12',id=serial) => Buffer.from([
    'NOTIFY * HTTP/1.1','NT: urn:bambulab-com:device:3dprinter:1','NTS: ssdp:alive',
    'USN: '+id,'Location: '+location,'DevModel.bambu.com: '+model,'DevName.bambu.com: Example',''
  ].join('\r\n'))
  assert.deepEqual(parseAdvertisement(advert(),ip,onLink),{ip,serial,name:'Example'})
  assert.equal(parseAdvertisement(advert('http://'+ip+':8883'),ip,onLink),undefined)
  assert.equal(parseAdvertisement(advert('192.168.50.29'),ip,onLink),undefined)
  assert.equal(parseAdvertisement(advert(ip,'C11'),ip,onLink),undefined)
  assert.equal(parseAdvertisement(advert(ip,'C12','dev/+/report'),ip,onLink),undefined)
  assert.equal(parseAdvertisement(advert('192.168.51.4'),'192.168.51.4',onLink),undefined)
})

test('physical tray presence overrides stale material, recognizes unknowns, and skips external spool',()=>{
  assert.deepEqual(parseAmsReport(body),{slots:[
    {index:0,state:'loaded',color:'#A1B2C3',material:'PLA',remaining:61},
    {index:1,state:'unknown'},
    {index:2,state:'empty'},
    {index:3,state:'loaded',color:'#AABBCC',material:'PETG'},
  ],skippedExternal:true})
  assert.equal(parseAmsReport({print:{ams:{ams:[{id:'0'}]}}}),undefined)
  assert.throws(()=>parseAmsReport({print:{ams:{tray_exist_bits:'0',ams:[]}}}),/four-slot AMS/)
  assert.throws(()=>parseAmsReport({print:{ams:{tray_exist_bits:'0',ams:[{id:'0'},{id:'1'}]}}}),/four-slot AMS/)
})

test('pairing requires credential-free check and refresh stays pinned to one printer',async()=>{
  const peer={ip,serial,fingerprint:'EXAMPLE CERT FINGERPRINT'}
  let contacts=0, credentialRef, changed=false
  const ams=createAmsSession({
    discover:async()=>[{ip,serial}],
    probe:async input=>{assert.equal(input,ip);return peer},
    readInventory:async (p, secret)=>{
      contacts++
      assert.deepEqual(p,peer)
      assert.equal(secret.toString('ascii'),code)
      credentialRef=secret
      if(changed) throw new AmsError(409,'printer_identity_changed','Certificate changed')
      return parseAmsReport(body)
    }
  },onLink)
  await assert.rejects(ams.connect(ip,serial,code),{code:'ams_check_required'})
  await assert.rejects(ams.check('8.8.8.8'),{code:'invalid_lan_ip'})
  assert.equal(contacts,0)
  assert.deepEqual(await ams.check(ip),{ip,serial})
  await assert.rejects(ams.connect('192.168.50.29',serial,code),{code:'ams_check_required'})
  await assert.rejects(ams.connect(ip,'01P123456789ABC',code),{code:'ams_check_required'})
  assert.equal(contacts,0)
  const snapshot=await ams.connect(ip,serial,code)
  assert.equal(snapshot.serial,serial)
  assert.equal(JSON.stringify(snapshot).includes(code),false)
  assert.equal(JSON.stringify(snapshot).includes(peer.fingerprint),false)
  assert.deepEqual(ams.snapshot(),snapshot)
  assert.equal(contacts,1)
  await ams.refresh()
  assert.equal(contacts,2)
  changed=true
  await assert.rejects(ams.refresh(),{code:'printer_identity_changed'})
  assert.deepEqual([...credentialRef],Array(8).fill(0))
  assert.throws(()=>ams.snapshot(),{code:'ams_unpaired'})
})

test('MQTT sends an authenticated connect, subscribes to one topic, and publishes only the status read',async()=>{
  const outbound=mqtt.parser()
  const written=[]
  const report='device/'+serial+'/report'
  const socket=new Duplex({read(){},write(data,_encoding,callback){outbound.parse(data);callback()}})
  const reply = packet => queueMicrotask(() => socket.push(mqtt.generate(packet)))
  outbound.on('packet', packet=>{
    written.push(packet.cmd)
    if(packet.cmd==='connect'){
      assert.equal(packet.protocolVersion,4)
      assert.equal(packet.username,'bblp')
      assert.equal(packet.password.toString('ascii'),code)
      reply({cmd:'connack',returnCode:0,sessionPresent:false})
    }
    if(packet.cmd==='subscribe'){
      assert.deepEqual(packet.subscriptions,[{topic:report,qos:0}])
      reply({cmd:'suback',messageId:1,granted:[0]})
    }
    if(packet.cmd==='publish'){
      assert.equal(packet.topic,'device/'+serial+'/request')
      assert.deepEqual(JSON.parse(packet.payload.toString('utf8')),{pushing:{sequence_id:'0',command:'pushall'}})
      reply({cmd:'publish',topic:'device/OTHER/report',qos:0,payload:JSON.stringify(body)})
      reply({cmd:'publish',topic:report,qos:0,payload:JSON.stringify({print:{ams:{tray_exist_bits:'1'}}})})
      reply({cmd:'publish',topic:report,qos:0,payload:JSON.stringify(body)})
    }
  })
  const result=await inventoryOverSocket(socket,serial,Buffer.from(code),300)
  assert.deepEqual(result,parseAmsReport(body))
  assert.deepEqual(written,['connect','subscribe','publish'])
  assert.equal(socket.destroyed,true)
})

test('HTTP AMS endpoints reject off-LAN, unpaired and cross-origin requests without contacting a device', {timeout:20000}, async()=>{
  const data=await mkdtemp(join(tmpdir(),'filament-ams-'))
  const child=spawn(process.execPath,['--import','tsx','server/index.ts'], {
    env:{...process.env,PORT:'0',FILAMENT_STUDIO_DATA_DIR:data},stdio:['ignore','pipe','pipe']
  })
  let logs=''
  child.stderr.on('data',chunk=>logs+=chunk)
  try {
    const base=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error(logs||'No ready URL')),10000)
      child.once('exit',number=>{clearTimeout(timer);reject(new Error('Server exited '+number))})
      child.stdout.on('data',chunk=>{
        const url=String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
        if(url){clearTimeout(timer);resolve(url)}
      })
    })
    const root=base+'/v1/bambu/ams'
    const send=(suffix,value,other={})=>fetch(root+suffix,{
      method:'POST',headers:{'Content-Type':'application/json',...other},body:JSON.stringify(value)
    })
    const unpaired=await fetch(root)
    assert.equal(unpaired.status,409)
    assert.equal(unpaired.headers.get('cache-control'),'no-store')
    assert.equal((await send('/refresh',{})).status,409)
    assert.equal((await send('/check',{ip:'8.8.8.8'})).status,422)
    const denied=await send('/connect',{ip:'8.8.8.8',serial,accessCode:code})
    assert.equal(denied.status,422)
    assert.equal((await denied.text()).includes(code),false)
    assert.equal((await send('/check',{ip:'127.0.0.1'},{Origin:'https://unrelated.invalid'})).status,403)
    assert.equal((await fetch(root,{method:'DELETE'})).status,204)
    assert.equal(logs.includes(code),false)
    const docs=await fetch(base+'/openapi.json').then(r=>r.json())
    assert.equal(docs.paths['/v1/bambu/ams/connect'].post.requestBody.content['application/json'].schema.properties.accessCode.writeOnly,true)
  } finally {
    if(child.exitCode===null && child.signalCode===null){
      const exited=once(child,'exit')
      child.kill()
      await exited
    }
    await rm(data,{recursive:true,force:true,maxRetries:4,retryDelay:100})
  }
})
