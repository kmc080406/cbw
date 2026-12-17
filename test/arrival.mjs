import test from 'node:test'
import assert from 'node:assert/strict'
import { issueInvite, watchInvite } from '../lib/discord.js'
import { protect, roles, teams } from '../lib/roster.js'
import { arrivalChannel, tournamentSite } from '../lib/welcome.js'

const api = 'https://discord.com/api/v10'
const guildId = '1583101646051741768'
const guild = api+'/guilds/'+guildId
const entry = '1583149923036172479'
const invites = api+'/channels/'+entry+'/invites'
const announcements = api+'/channels/'+arrivalChannel+'/messages'
const store = 'https://test.upstash.io'
const markerId = '3100000000000000001'
const user = {id:'3200000000000000001',username:'different'}
const endpoint = guild+'/members/'+user.id
const listMembers = guild+'/members?limit=1000'
const serverRoles = guild+'/roles/'
const unrelated = '3300000000000000001'
const baseRoles = [...roles,...teams,'운영진'].map((name,i)=>({
  name,id:String(3400000000000000000n+BigInt(i)),permissions:'0',managed:false
}))
const roleId = name=>baseRoles.find(r=>r.name===name).id
const player = {role:'선수',team:'GEN',position:'미드',nickname:'ExampleMid'}
const options = {pause:async()=>{},timeout:1000}

function setup(t, registration=player, {badInvite=false,conflict=false,rejected=false,
  ambiguous=false,unused=false,afterClear}={}) {
  Object.assign(process.env,{
    CBW_ORIGIN:tournamentSite, VERCEL_ENV:'production', CBW_SESSION_SECRET:'z'.repeat(32),
    DISCORD_BOT_TOKEN:'test-token', BLOB_READ_WRITE_TOKEN:'',
    UPSTASH_REDIS_REST_URL:store, UPSTASH_REDIS_REST_TOKEN:'test-redis'
  })
  const [row]=protect([{name:'Example Person',discordUsername:'old_handle',...registration}],
    process.env.CBW_SESSION_SECRET)
  const member={user,roles:[unrelated],pending:false,nick:null}
  const members=[member]
  const markers=new Map()
  if (conflict) member.roles.push(roleId('BLG'))
  const calls=[], unexpected=[]
  const at=url=>calls.filter(call=>call.url===url)
  const empty=()=>new Response(null,{status:204})
  let issued=0
  t.mock.method(globalThis,'fetch',async(url,req={})=>{
    const method=req.method||'GET'
    const body=req.body && JSON.parse(req.body)
    calls.push({url,method,body})
    if (url===store && method==='POST' && req.headers.Authorization==='Bearer test-redis')
      return Response.json({result:rejected?0:1})
    if (req.headers.Authorization==='Bot test-token') {
      if (url===guild+'/roles' && method==='POST') {
        const marker={...body,id:String(BigInt(markerId)+BigInt(issued++)),managed:false}
        markers.set(marker.id,marker)
        return Response.json(marker)
      }
      if (url===guild+'/roles' && method==='GET')
        return Response.json([...baseRoles,...markers.values()])
      if (url.startsWith(serverRoles) && method==='DELETE' && markers.delete(url.slice(serverRoles.length)))
        return empty()
      if (url===invites && method==='POST') {
        const [id]=body.role_ids
        if (!badInvite && !unused) member.roles.push(id)
        if (ambiguous) members.push({...member,user:{id:'3200000000000000002'}})
        return Response.json({code:'Demo_'+(122+issued),channel:{id:entry},guild:{id:guildId},
          roles:[{id:badInvite?roleId('운영진'):id}],max_age:180,max_uses:1})
      }
      if (url===listMembers && method==='GET') return Response.json(members)
      if (url===endpoint && method==='GET') return Response.json(member)
      if (url===endpoint && method==='PATCH') {
        member.nick=body.nick
        return Response.json(member)
      }
      if (url.startsWith(endpoint+'/roles/') && method==='PUT') {
        member.roles.push(url.split('/').at(-1))
        return empty()
      }
      if (url.startsWith(endpoint+'/roles/') && method==='DELETE' && markers.has(url.split('/').at(-1))) {
        const target=url.split('/').at(-1)
        member.roles=member.roles.filter(id=>id!==target)
        afterClear?.(markers.get(target),members)
        return empty()
      }
      if (url===announcements && method==='POST') return Response.json({id:'3500000000000000001'})
    }
    unexpected.push({method,url})
    throw new Error('Unexpected offline request')
  })
  t.after(()=>assert.deepEqual(unexpected,[]))
  return {row,member,calls,at,markers}
}

function assertCleaned(calls,id,unused=false) {
  const removed=calls.filter(c=>c.url===serverRoles+id && c.method==='DELETE')
  assert.equal(removed.length,1)
  const end=calls.indexOf(removed[0])
  const start=calls.findIndex(c=>unused ? c.url===invites && c.body.role_ids[0]===id :
    c.url===endpoint+'/roles/'+id && c.method==='DELETE')
  assert.ok(start>=0 && end>start)
  const reads=calls.slice(start+1,end).filter(c=>c.method==='GET')
  assert.ok(reads.some(c=>c.url===guild+'/roles'))
  assert.ok(reads.some(c=>c.url===listMembers))
}

function expire(t,row,id) {
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  return watchInvite(row,id,{timeout:1000,pause:async ms=>{now+=ms}})
}

for (const registration of [player,{role:'코치',team:'T1',nickname:'ExampleCoach'},{role:'해설'}]) {
  test('single-use invite assigns '+registration.role+' despite a changed Discord username',async t=>{
    const {row,member,at,calls}=setup(t,registration)
    const invite=await issueInvite(row)
    assert.equal(invite.url,'https://discord.gg/Demo_123')
    assert.equal(invite.markerId,markerId)
    const role=at(guild+'/roles').find(c=>c.method==='POST').body
    assert.equal(role.permissions,'0')
    assert.ok(role.name)
    const [create]=at(invites)
    assert.deepEqual(create.body.role_ids,[markerId])
    assert.equal(create.body.unique,true)
    assert.equal(create.body.max_uses,1)
    assert.equal(create.body.max_age,180)
    assert.doesNotMatch(JSON.stringify([role,create.body]),/Example Person|old_handle|ExampleCoach|ExampleMid/)
    assert.equal(await watchInvite(row,invite.markerId,options),'success')
    assert.deepEqual(member.roles,[unrelated,roleId(registration.role),
      ...(registration.team?[roleId(registration.team)]:[])])
    assert.equal(member.nick,registration.nickname??null)
    assert.deepEqual(at(endpoint).filter(c=>c.method==='PATCH').map(c=>c.body),
      registration.nickname?[{nick:registration.nickname}]:[])
    assert.equal(at(store).length,1)
    assert.equal(at(store)[0].body[0],'EVAL')
    assert.doesNotMatch(JSON.stringify(at(store)),/Example Person|old_handle|different|3200000000000000001/)
    assert.equal(at(announcements).length,1)
    const [sent]=at(announcements)
    assert.equal(sent.body.flags,4096)
    assert.deepEqual(sent.body.allowed_mentions,{parse:[]})
    assert.doesNotMatch(JSON.stringify(sent.body),/Example Person|old_handle|different|3200000000000000001|Demo_123/)
    const [card]=sent.body.embeds
    assert.ok(card.title.includes(registration.nickname||'중계진'))
    const readback=calls.findLastIndex(c=>c.url===endpoint && c.method==='GET')
    assert.ok(readback>calls.findLastIndex(c=>c.method==='PUT'))
    assert.ok(calls.indexOf(sent)>readback)
    assert.equal(at(endpoint+'/roles/'+markerId).filter(c=>c.method==='DELETE').length,1)
    assertCleaned(calls,markerId)
  })
}

test('invite with a mismatched granted role is rejected before it can be handed out',async t=>{
  const {row,at,calls}=setup(t,player,{badInvite:true})
  await assert.rejects(issueInvite(row))
  assert.equal(at(invites).length,1)
  assert.equal(at(store).length,0)
  assert.equal(at(announcements).length,0)
  if (at(serverRoles+markerId).length) assertCleaned(calls,markerId,true)
})

test('reissued invite uses a fresh marker without a duplicate welcome or team change',async t=>{
  const {row,at,calls}=setup(t)
  const first=await issueInvite(row)
  assert.equal(await watchInvite(row,first.markerId,options),'success')
  const again=await issueInvite(row)
  assert.notEqual(again.markerId,first.markerId)
  assert.equal(at(guild+'/roles').filter(c=>c.method==='POST').length,2)
  assert.equal(at(invites).length,2)
  assert.equal(await watchInvite(row,again.markerId,options),'success')
  assert.equal(at(endpoint).filter(c=>c.method==='PATCH').length,1)
  assert.equal(calls.filter(c=>c.method==='PUT').length,2)
  assertCleaned(calls,first.markerId)
  assertCleaned(calls,again.markerId)
  assert.equal(at(announcements).length,1)
})

for (const opt of ['conflict','rejected']) {
  test('no nickname, role or welcome write on '+opt+' invite claim',async t=>{
    const {row,member,at,calls}=setup(t,player,{[opt]:true})
    const initial=structuredClone(member)
    const invite=await issueInvite(row)
    assert.equal(await watchInvite(row,invite.markerId,options),'conflict')
    assert.deepEqual(member,initial)
    assert.deepEqual(calls.filter(c=>c.url.startsWith(endpoint) && c.method!=='GET')
      .map(c=>[c.method,c.url]),[['DELETE',endpoint+'/roles/'+markerId]])
    assert.equal(at(announcements).length,0)
    assert.equal(at(store).length,opt==='rejected'?1:0)
    assertCleaned(calls,markerId)
  })
}

test('ambiguous invite is never assigned by join order',async t=>{
  const {row,at,calls}=setup(t,player,{ambiguous:true})
  const invite=await issueInvite(row)
  assert.equal(await watchInvite(row,invite.markerId,options),'ambiguous')
  assert.ok(!calls.some(c=>c.url.startsWith(guild+'/members/')))
  assert.ok(!calls.some(c=>c.method==='DELETE'))
  assert.equal(at(store).length,0)
  assert.equal(at(announcements).length,0)
})

test('expired invite does not claim a pending member or send a welcome',async t=>{
  const {row,member,at,calls}=setup(t)
  const invite=await issueInvite(row)
  member.pending=true
  assert.equal(await expire(t,row,invite.markerId),'expired')
  assert.ok(!calls.some(c=>c.url.startsWith(guild+'/members/')))
  assert.ok(!calls.some(c=>c.method==='DELETE'))
  assert.equal(at(store).length,0)
  assert.equal(at(announcements).length,0)
})

test('unused expiry removes only its own receipt, leaving an independent invite intact',async t=>{
  const {row,calls,at,markers}=setup(t,player,{unused:true})
  const first=await issueInvite(row)
  const second=await issueInvite(row)
  assert.notEqual(first.markerId,second.markerId)
  assert.equal(await expire(t,row,first.markerId),'expired')
  assertCleaned(calls,first.markerId,true)
  assert.deepEqual([...markers.keys()],[second.markerId])
  assert.equal(calls.filter(c=>c.method==='DELETE').length,1)
  assert.equal(at(store).length,0)
  assert.equal(at(announcements).length,0)
})

for (const [condition,afterClear] of [
  ['renamed',marker=>{marker.name='Repurposed'}],
  ['privileged',marker=>{marker.permissions='8'}],
  ['managed',marker=>{marker.managed=true}],
  ['not verifiably empty due to a missing role list',(_marker,members)=>{members.push({})}],
  ['not verifiably empty due to pagination',(_marker,members)=>{
    members.push(...Array.from({length:999},()=>({roles:[]})))
  }],
  ['occupied again',(marker,members)=>{
    members.push({user:{id:'3200000000000000002',bot:true},roles:[marker.id]})
  }]
]) test('post-assignment cleanup preserves a receipt that is '+condition,async t=>{
  const {row,at,markers}=setup(t,player,{afterClear})
  const invite=await issueInvite(row)
  assert.equal(await watchInvite(row,invite.markerId,options),'success')
  assert.equal(at(endpoint+'/roles/'+markerId).filter(c=>c.method==='DELETE').length,1)
  assert.equal(at(serverRoles+markerId).filter(c=>c.method==='DELETE').length,0)
  assert.ok(markers.has(markerId))
})
