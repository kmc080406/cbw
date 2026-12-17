import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import lookup from '../api/lookup.js'
import start from '../api/discord/start.js'
import callback from '../api/discord/callback.js'
import { protect } from '../lib/roster.js'

const site = 'https://test.invalid'
const demoCode = 'a-random-test-value-1245'
const digest = createHash('sha256').update(demoCode).digest('hex')
const fixtures = [
  { name:'Example A', role:'선수', team:'GEN', position:'미드', nickname:'Example', discordUsername:'test_a' },
  { name:'Example B', role:'선수', team:'GEN', position:'탑', nickname:'Demo', discordId:'12345678900000002' },
  { name:'Example C', role:'코치', team:'GEN', codeHash:digest },
  { name:'Example D', role:'해설', discordUsername:'test_d' }
]
const fakeRoles = ['선수','GEN','BLG','운영진','코치','해설'].map((name,i)=>({
  id:'2000000000000000'+i, name, permissions:'0', managed:false
}))
const player = {id:'12345678900000001',username:'test_a',discriminator:'0'}
const api = 'https://discord.com/api/v10'
const guild = api+'/guilds/1583101646051741768'
const tokenURL = 'https://discord.com/api/oauth2/token'
const store = 'https://test.upstash.io'
const env = {
  CBW_ORIGIN:site, CBW_SESSION_SECRET:'0'.repeat(32), CBW_ROSTER_JSON:JSON.stringify(fixtures),
  DISCORD_CLIENT_ID:'12345678900000009',DISCORD_CLIENT_SECRET:'test-client',
  DISCORD_BOT_TOKEN:'test-token', UPSTASH_REDIS_REST_URL:'',UPSTASH_REDIS_REST_TOKEN:''
}

test.beforeEach(() => Object.assign(process.env,env))
test.afterEach(() => test.mock.restoreAll())

async function run(fn, data={}) {
  const req = {method:'POST',headers:{origin:site,'content-type':'application/json'},
    body:{name:'example a'},...data}
  const headers = {}
  const res = {
    setHeader(k,v){headers[k]=v},
    end(s){this.data = s ? JSON.parse(s) : undefined}
  }
  await fn(req,res)
  assert.match(headers['Cache-Control'],/no-store/)
  return { status:res.statusCode, data:res.data, headers }
}
async function auth(body={name:'Example A'}) {
  const {status,data,headers} = await run(start,{body})
  assert.equal(status,200)
  const url = new URL(data.url)
  assert.equal(url.origin,'https://discord.com')
  assert.equal(url.searchParams.get('scope'),'identify guilds.join')
  assert.equal(url.searchParams.get('redirect_uri'),site+'/api/discord/callback')
  assert.doesNotMatch(data.url,/Example|test_a|test-client|test-token/)
  assert.match(headers['Set-Cookie'],/^__Host-cbw=.*HttpOnly; SameSite=Lax; Secure/)
  return {
    method:'GET',
    headers:{cookie:headers['Set-Cookie'].split(';')[0]},
    url:'/api/discord/callback?code=demo&state='+url.searchParams.get('state')
  }
}
async function result(req) {
  const {status,headers}=await run(callback,req)
  assert.equal(status,303)
  return headers.Location
}
function mockDiscord({user=player,roles=fakeRoles,existing=false,memberRoles=[],pending=false,bind=1}={}) {
  const log=[]
  const member={roles:[...memberRoles],nick:null,pending}
  const asJson=v=>Response.json(v)
  const empty=()=>new Response(null,{status:204})
  const memberURL=guild+'/members/'+user.id
  test.mock.method(globalThis,'fetch',async(url,opts)=>{
    const method=opts.method||'GET'
    const body=typeof opts.body==='string'?JSON.parse(opts.body):null
    log.push({url,method,body})
    if(url===tokenURL)return asJson({access_token:'fake-token',scope:'guilds.join identify'})
    if(url===tokenURL+'/revoke')return empty()
    if(url===api+'/users/@me')return asJson(user)
    if(url===store)return asJson({result:bind})
    if(opts.headers.Authorization!=='Bot test-token')throw new Error()
    if(url===guild+'/roles')return asJson(roles)
    if(url===memberURL && method==='PUT')return existing?empty():asJson(member)
    if(url===memberURL && method==='GET')return asJson(member)
    if(url===memberURL && method==='PATCH'){member.nick=body.nick;return asJson(member)}
    if(url.startsWith(memberURL+'/roles/') && method==='PUT'){
      member.roles.push(url.split('/').at(-1))
      return empty()
    }
    throw new Error('Unexpected request')
  })
  return {log,member}
}

test('lookup exposes only display data in position order, normalizes spaces',async()=>{
  const res=await run(lookup,{body:{name:'  EXAMPLE  A '}})
  assert.deepEqual(res.data,{role:'선수',team:'GEN',nickname:'Example',position:'미드',
    members:[{position:'탑',nickname:'Demo'},{position:'미드',nickname:'Example'}],
    needsCode:false,discordReady:true})
  assert.equal((await run(lookup,{body:{name:'other'}})).status,404)
  assert.equal((await run(lookup,{method:'GET'})).status,405)
  assert.equal((await run(lookup,{headers:{origin:'https://other.invalid'}})).status,403)
  assert.equal((await run(lookup,{body:'{bad'})).status,400)
  delete process.env.DISCORD_CLIENT_SECRET
  assert.equal((await run(lookup)).data.discordReady,false)
  assert.equal((await run(start)).status,503)
  process.env.CBW_ROSTER_JSON=JSON.stringify([...fixtures,fixtures[0]])
  assert.equal((await run(lookup)).status,503)
})
test('state or cookie mismatch, expiry, and cancellation cannot exchange an OAuth grant',async()=>{
  const {log}=mockDiscord()
  const req=await auth()
  assert.equal(await result({...req,url:req.url+'x'}),'/?join=expired')
  assert.equal(await result({...req,headers:{}}),'/?join=expired')
  assert.equal(await result({...req,headers:(await auth()).headers}),'/?join=expired')
  assert.equal(await result({...req,url:req.url+'&error=access_denied'}),'/?join=error')
  const later=Date.now()+601000
  test.mock.method(Date,'now',()=>later)
  assert.equal(await result(req),'/?join=expired')
  assert.equal(log.length,0)
})
test('verified user joins, receives only player and assigned team, nickname excludes real name',async()=>{
  const {log,member}=mockDiscord()
  const response=await run(callback,await auth())
  assert.equal(response.headers.Location,'/?join=success')
  assert.match(response.headers['Set-Cookie'],/Max-Age=0/)
  assert.equal(log.at(-1).url,tokenURL+'/revoke')
  assert.deepEqual(member.roles,[fakeRoles[0].id,fakeRoles[1].id])
  assert.deepEqual(log.find(c=>c.method==='PATCH').body,{nick:'Example'})
  assert.doesNotMatch(JSON.stringify(log),/Example A|test_a/)
})
test('display name cannot substitute for the registered username',async()=>{
  const {log}=mockDiscord({user:{...player,username:'other',global_name:'test_a'}})
  assert.equal(await result(await auth()),'/?join=mismatch')
  assert.equal(log.some(c=>c.url.startsWith(guild)),false)
})
test('ID authentication, existing roles preserved and no duplicate role PUT',async()=>{
  const {log,member}=mockDiscord({user:{...player,id:fixtures[1].discordId,username:'changed'},
    existing:true,memberRoles:['unrelated',fakeRoles[0].id,fakeRoles[1].id]})
  assert.equal(await result(await auth({name:'Example B'})),'/?join=success')
  assert.equal(log.some(c=>c.url.includes('/roles/')),false)
  assert.equal(member.nick,'Demo')
  assert.ok(member.roles.includes('unrelated'))
})
test('existing members of another team are not changed',async()=>{
  const {member}=mockDiscord({existing:true,memberRoles:[fakeRoles[2].id]})
  assert.equal(await result(await auth()),'/?join=mismatch')
  assert.equal(member.nick,null)
  assert.deepEqual(member.roles,[fakeRoles[2].id])
})
test('membership screening must be completed before getting roles',async()=>{
  const {member}=mockDiscord({pending:true})
  assert.equal(await result(await auth()),'/?join=pending')
  assert.deepEqual(member.roles,[])
  assert.equal(member.nick,null)
})
test('renamed privileged role with identical name cannot be granted',async()=>{
  const {log}=mockDiscord({roles:fakeRoles.map(r=>r.name==='GEN'?{...r,permissions:'8'}:r)})
  assert.equal(await result(await auth()),'/?join=error')
  assert.equal(log.some(c=>c.method==='PUT'),false)
})
test('new roles can inherit the public permission set without granting extra access',async()=>{
  const everyone = {id:'1583101646051741768',name:'@everyone',permissions:'3072'}
  mockDiscord({roles:[everyone,...fakeRoles.map(r=>({...r,permissions:'1024'}))]})
  assert.equal(await result(await auth()),'/?join=success')
})
test('caster receives no team and no forced nickname',async()=>{
  const {member}=mockDiscord({user:{...player,username:'test_d'}})
  assert.equal(await result(await auth({name:'Example D'})),'/?join=success')
  assert.deepEqual(member.roles,[fakeRoles[5].id])
  assert.equal(member.nick,null)
})
test('code entry requires persistent claim, rejects replay on a different account',async()=>{
  const body={name:'Example C',code:demoCode}
  assert.equal((await run(start,{body})).status,503)
  Object.assign(process.env,{UPSTASH_REDIS_REST_URL:store,UPSTASH_REDIS_REST_TOKEN:'fake'})
  assert.equal((await run(start,{body:{...body,code:'invalid'}})).status,403)
  const {log}=mockDiscord({user:{...player,username:'unknown'},bind:0})
  assert.equal(await result(await auth(body)),'/?join=mismatch')
  assert.equal(log.some(c=>c.method==='PUT'),false)
  const claim=log.find(c=>c.url===store).body
  assert.equal(claim[0],'EVAL')
  assert.doesNotMatch(JSON.stringify(claim),/Example C|unknown|12345678900000001|a-random-test/)
})
test('valid code and successful atomic claim give coach access only to their team',async()=>{
  Object.assign(process.env,{UPSTASH_REDIS_REST_URL:store,UPSTASH_REDIS_REST_TOKEN:'fake'})
  const {member}=mockDiscord({user:{...player,username:'unknown'}})
  assert.equal(await result(await auth({name:'Example C',code:demoCode})),'/?join=success')
  assert.deepEqual(member.roles,[fakeRoles[4].id,fakeRoles[1].id])
  assert.equal(member.nick,null)
})
test('protected registrations omit names and usernames and preserve OAuth and lookup',async()=>{
  const rows=protect(fixtures,env.CBW_SESSION_SECRET)
  const encoded=JSON.stringify(rows)
  assert.doesNotMatch(encoded,/Example [ABCD]|test_a|test_d/)
  assert.ok(rows[0].nameHash && rows[0].discordUsernameHash)
  assert.equal(rows[2].codeHash,digest)
  assert.throws(()=>protect([...rows,{...fixtures[0],name:'  example  a  '}],env.CBW_SESSION_SECRET))
  assert.throws(()=>protect([...rows,{name:'Extra',role:'해설',discordUsername:'test_d'}],env.CBW_SESSION_SECRET))
  const request=await auth()
  process.env.CBW_ROSTER_JSON=encoded
  const info=await run(lookup,{body:{name:' EXAMPLE A '}})
  assert.equal(info.data.nickname,'Example')
  assert.equal(info.data.needsCode,false)
  mockDiscord()
  assert.equal(await result(request),'/?join=success')
  delete process.env.CBW_SESSION_SECRET
  assert.equal((await run(lookup)).status,503)
  process.env.CBW_ROSTER_JSON=JSON.stringify(fixtures)
  assert.equal((await run(lookup)).data.nickname,'Example')
})
test('protected registrations still reject mismatched Discord identities',async()=>{
  process.env.CBW_ROSTER_JSON=JSON.stringify(protect(fixtures,env.CBW_SESSION_SECRET))
  const {log}=mockDiscord({user:{...player,username:'not_registered'}})
  assert.equal(await result(await auth()),'/?join=mismatch')
  assert.equal(log.some(c=>c.url.startsWith(guild)),false)
})
