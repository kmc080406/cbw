import test from 'node:test'
import assert from 'node:assert/strict'
import lookup from '../api/lookup.js'
import start from '../api/discord/start.js'
import callback from '../api/discord/callback.js'
import { protect, roster } from '../lib/roster.js'
import { authorize } from '../lib/discord.js'
import { arrivalChannel, tournamentSite, welcomeMessage } from '../lib/welcome.js'

const site = 'https://test.invalid'
const fixtures = [
  { name:'Example A', role:'선수', team:'GEN', position:'미드', nickname:'Example', discordUsername:'test_a' },
  { name:'Example B', role:'선수', team:'GEN', position:'탑', nickname:'Demo', discordId:'12345678900000002' },
  { name:'Example C', role:'코치', team:'GEN' },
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
  DISCORD_BOT_TOKEN:'test-token', BLOB_READ_WRITE_TOKEN:'', UPSTASH_REDIS_REST_URL:store,UPSTASH_REDIS_REST_TOKEN:'fake'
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
async function lookupCookie(name,origin=site) {
  const res=await run(lookup,{headers:{origin,'content-type':'application/json'},body:{name}})
  assert.equal(res.status,200)
  assert.ok(res.data.members.every(m=>m.name===null))
  return res.headers['Set-Cookie']?.split(';')[0]
}
function reveal(name,cookie,origin=site) {
  return run(lookup,{headers:{origin,cookie,'content-type':'application/json'},body:{name,includeTeam:true}})
}
test('pass reveals only the matching registered spelling for a live lookup',async()=>{
  const card = (name,cookie,extra={})=>run(lookup,{
    headers:{origin:site,'content-type':'application/json',cookie},
    body:{name,includeCard:true,...extra}
  })
  for (const entry of fixtures) {
    const cookie = await lookupCookie(entry.name)
    assert.equal((await card(entry.name,'')).status,403)
    const different = await lookupCookie(entry.name==='Example A'?'Example B':'Example A')
    assert.equal((await card(entry.name,different)).status,403)
    const ok = await card(entry.name.toLowerCase().replace(' ','  '),cookie,{includeTeam:true})
    assert.equal(ok.status,200)
    assert.deepEqual(ok.data,{realName:entry.name})
  }
})

test('a decomposed Korean name resolves to canonical Hangul on a pass without changing the initial response',async()=>{
  const korean='가나다'
  process.env.CBW_ROSTER_JSON=JSON.stringify(protect([{name:korean,role:'해설'}],env.CBW_SESSION_SECRET))
  const name=korean.normalize('NFD')
  const initial=await run(lookup,{body:{name}})
  assert.equal(initial.status,200)
  assert.ok(!('realName' in initial.data))
  const cookie=initial.headers['Set-Cookie'].split(';')[0]
  const result=await run(lookup,{headers:{origin:site,'content-type':'application/json',cookie},body:{name,includeCard:true}})
  assert.deepEqual(result.data,{realName:korean})
})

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
function mockDiscord({user=player,roles=fakeRoles,existing=false,memberRoles=[],pending=false,throttle=false,
  skipRole=false,welcomeStatus=200,intercept}={}) {
  const log=[]
  const bindings=new Map()
  const member={roles:[...memberRoles],nick:null,pending}
  const asJson=v=>Response.json(v)
  const empty=()=>new Response(null,{status:204})
  const memberURL=guild+'/members/'+user.id
  test.mock.method(globalThis,'fetch',async(url,opts)=>{
    const method=opts.method||'GET'
    const body=typeof opts.body==='string'?JSON.parse(opts.body):null
    log.push({url,method,body})
    const injected=intercept?.(url,method)
    if (injected) return injected
    if (url!==store) {
      assert.match(opts.headers['User-Agent'],/^DiscordBot /)
      assert.equal(opts.headers['Content-Type'],url.startsWith(tokenURL)?'application/x-www-form-urlencoded':'application/json')
    }
    if (url===tokenURL+'/revoke') assert.match(opts.headers.Authorization,/^Basic /)
    if (throttle && url===guild+'/roles') {
      throttle=false
      return new Response(null,{status:429,headers:{'Retry-After':'0'}})
    }
    if(url===tokenURL)return asJson({access_token:'fake-token',scope:'guilds.join identify'})
    if(url===tokenURL+'/revoke')return empty()
    if(url===api+'/users/@me')return asJson(user)
    if(url===store){
      const [cmd,,count,entryKey,idKey,id,entry]=body
      assert.equal(cmd,'EVAL')
      assert.equal(count,'2')
      if ((bindings.has(entryKey) && bindings.get(entryKey)!==id) ||
          (bindings.has(idKey) && bindings.get(idKey)!==entry)) return asJson({result:0})
      bindings.set(entryKey,id)
      bindings.set(idKey,entry)
      return asJson({result:1})
    }
    if(opts.headers.Authorization!=='Bot test-token')throw new Error()
    if(url===api+'/channels/'+arrivalChannel+'/messages' && method==='POST')
      return Response.json({},{status:welcomeStatus,headers:{'Retry-After':'0'}})
    if(url===guild+'/roles')return asJson(roles)
    if(url===memberURL && method==='PUT')return existing?empty():asJson(member)
    if(url===memberURL && method==='GET')return asJson(member)
    if(url===memberURL && method==='PATCH'){member.nick=body.nick;return asJson(member)}
    if(url.startsWith(memberURL+'/roles/') && method==='PUT'){
      if (!skipRole) member.roles.push(url.split('/').at(-1))
      return empty()
    }
    throw new Error('Unexpected request')
  })
  return {log,member}
}

// Exercise the live-site gate only after fetch has been replaced by the mock.
function mockWelcome(t,options) {
  const {member,log}=mockDiscord(options)
  const previous=process.env.VERCEL_ENV
  t.after(()=>{
    if (previous==null) delete process.env.VERCEL_ENV
    else process.env.VERCEL_ENV=previous
    process.env.CBW_ORIGIN=site
  })
  process.env.CBW_ORIGIN=tournamentSite
  process.env.VERCEL_ENV='production'
  const arrivals=()=>log.filter(item=>item.url.startsWith(api+'/channels/'))
  const join=()=>authorize(roster()[0],'demo')
  return {member,log,arrivals,join}
}

test('post a silent welcome only after verifying newly assigned roles',async t=>{
  const {join,log,arrivals}=mockWelcome(t,{existing:true,memberRoles:[fakeRoles[0].id]})
  assert.equal(await join(),'success')
  const [sent]=arrivals()
  assert.equal(sent.url,api+'/channels/'+arrivalChannel+'/messages')
  assert.equal(sent.method,'POST')
  const verified=log[log.indexOf(sent)-1]
  assert.equal(verified.method,'GET')
  assert.equal(verified.url,guild+'/members/'+player.id)
  const {body}=sent
  assert.equal(body.flags,4096)
  assert.deepEqual(body.allowed_mentions,{parse:[]})
  assert.equal(body.enforce_nonce,true)
  assert.match(body.nonce,/^[\w-]{24}$/)
  assert.doesNotMatch(JSON.stringify(body),/Example A|test_a|12345678900000001|fake-token|nameHash|nameEnc|<@/)
  assert.equal(body.embeds.length,1)
  const [card]=body.embeds
  assert.match(card.author.name,/GEN.*MID/)
  assert.match(card.title,/Example/)
  assert.equal(card.color,0xe5bd72)
  assert.equal(card.thumbnail.url,tournamentSite+'/teams/GEN.png')
  assert.match(card.description,/경기 일정 보기/)
  assert.equal(await join(),'success')
  assert.equal(arrivals().length,1)
})
test('concurrent confirmations use the same Discord deduplication nonce',async t=>{
  const {join,arrivals}=mockWelcome(t)
  assert.deepEqual(await Promise.all([join(),join()]),['success','success'])
  assert.equal(new Set(arrivals().map(m=>m.body.nonce)).size,1)
  assert.ok(arrivals().every(m=>m.body.enforce_nonce))
})
test('welcome is suppressed on previews and non-tournament origins',async t=>{
  const {join,arrivals,member}=mockWelcome(t)
  process.env.VERCEL_ENV='preview'
  assert.equal(await join(),'success')
  member.roles=[]
  process.env.VERCEL_ENV='production'
  process.env.CBW_ORIGIN=site
  assert.equal(await join(),'success')
  assert.equal(arrivals().length,0)
})
for (const [condition,options,status] of [
  ['non-human account',{user:{...player,bot:true}},'mismatch'],
  ['role conflict',{memberRoles:[fakeRoles[2].id]},'mismatch'],
  ['pending membership',{pending:true},'pending'],
  ['missing role on readback',{skipRole:true},'assignment']
]) test('no welcome on '+condition,async t=>{
  const {join,arrivals}=mockWelcome(t,options)
  assert.equal(await join(),status)
  assert.equal(arrivals().length,0)
})
test('welcome failure does not retry, interrupt admission or skip token revocation',async t=>{
  const {join,log,arrivals}=mockWelcome(t,{welcomeStatus:429})
  const warn=test.mock.method(console,'warn',()=>{})
  assert.equal(await join(),'success')
  assert.equal(arrivals().length,1)
  assert.equal(warn.mock.callCount(),1)
  assert.equal(log.at(-1).url,tokenURL+'/revoke')
})
test('a caster joins the broadcast role, gets a single guide to the booth and keeps their own nickname',async t=>{
  const {member,arrivals}=mockWelcome(t,{user:{...player,username:'test_d'}})
  const caster=roster().find(r=>r.role==='해설')
  assert.equal(await authorize(caster,'demo'),'success')
  assert.deepEqual(member.roles,[fakeRoles[5].id])
  assert.equal(member.nick,null)
  assert.equal(await authorize(caster,'demo'),'success')
  assert.equal(arrivals().length,1)
  const card=arrivals()[0].body.embeds[0]
  assert.match(card.description,/해설준비.*해설 부스/)
  assert.doesNotMatch(JSON.stringify(card),/Example D|test_d|팀 채팅/)
})

test('casters and coaches get role-specific instructions without personal details',()=>{
  const embed=row=>welcomeMessage(row,'test-guild','test-nonce').embeds[0]
  const caster=embed({...fixtures[3],nickname:'not-a-tournament-alias'})
  assert.match(caster.author.name,/CASTER/)
  assert.match(caster.description,/해설준비/)
  const coach=embed({...fixtures[2],nickname:'CoachD'})
  assert.match(coach.author.name,/GEN.*COACH/)
  assert.match(coach.title,/CoachD/)
  assert.match(coach.description,/선수/)
  assert.doesNotMatch(JSON.stringify([caster,coach]),/not-a-tournament-alias|Example|test_d|undefined|null/)
})

test('lookup exposes only display data in position order, normalizes spaces',async()=>{
  const res=await run(lookup,{body:{name:'  EXAMPLE  A '}})
  assert.deepEqual(res.data,{role:'선수',team:'GEN',nickname:'Example',position:'미드',
    members:[{role:'선수',name:null,position:'탑',nickname:'Demo'},
      {role:'선수',name:null,position:'미드',nickname:'Example'},
      {role:'코치',name:null,position:'코치',nickname:null}],
    discordReady:true})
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
  assert.equal(await result({...req,url:req.url+'&error=access_denied'}),'/?join=cancelled')
  assert.equal(await result({...req,url:req.url+'&error=unknown&error_description=secret'}),'/?join=error')
  assert.equal(await result({...req,url:req.url.replace('code=demo','code=')}),'/?join=grant')
  const later=Date.now()+601000
  test.mock.method(Date,'now',()=>later)
  assert.equal(await result(req),'/?join=expired')
  assert.equal(log.length,0)
})
const memberURL=guild+'/members/'+player.id
for (const [target,verb,status,label] of [
  [tokenURL,'POST',400,'grant'],
  [tokenURL,'POST',503,'error'],
  [api+'/users/@me','GET',401,'grant'],
  [store,'POST',503,'storage'],
  [guild+'/roles','GET',429,'throttled'],
  [memberURL,'PUT',403,'membership'],
  [memberURL,'GET',503,'membership'],
  [memberURL,'PATCH',403,'assignment'],
  [memberURL+'/roles/'+fakeRoles[0].id,'PUT',429,'throttled'],
  [memberURL+'/roles/'+fakeRoles[0].id,'PUT',403,'assignment']
]) test('only a fixed '+label+' result on '+verb+' '+status,async()=>{
  const {log}=mockDiscord({existing:true,intercept:(url,method)=>{
    if (url===target && method===verb) return Response.json({error:'secret',retry_after:0},{status,
      headers:{'Retry-After':'0'}})
  }})
  assert.equal(await result(await auth()),'/?join='+label)
  const attempts=log.filter(item=>item.url===target && item.method===verb)
  assert.equal(attempts.length,verb==='GET' && [503,429].includes(status)?2:1)
  if (target!==tokenURL) assert.equal(log.at(-1).url,tokenURL+'/revoke')
  if (target===store) assert.ok(!log.some(item=>item.url===memberURL))
})
test('transient final verification retries a read without repeating writes or welcome',async t=>{
  let reads=0
  const {join,log,arrivals}=mockWelcome(t,{intercept:(url,method)=>{
    if(url===memberURL && method==='GET' && ++reads===1) return new Response(null,{status:502})
  }})
  assert.equal(await join(),'success')
  assert.equal(reads,2)
  assert.equal(log.filter(item=>item.method==='PUT').length,3)
  assert.equal(log.filter(item=>item.method==='PATCH').length,1)
  assert.equal(arrivals().length,1)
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
for (const [kind,fields] of [
  ['bot',{bot:true}],['system',{system:true}],['malformed ID',{id:'invalid'}],['missing ID',{id:undefined}]
]) test('reject '+kind+' before binding or contacting the guild',async()=>{
  const {log}=mockDiscord({user:{...player,...fields}})
  assert.equal(await result(await auth()),'/?join=mismatch')
  assert.equal(log.some(c=>c.url===store || c.url.startsWith(guild)),false)
  assert.equal(log.at(-1).url,tokenURL+'/revoke')
})
test('different ID from the survey preserves existing roles with no duplicate role PUT',async()=>{
  const {log,member}=mockDiscord({user:{...player,username:'changed'},
    existing:true,memberRoles:['unrelated',fakeRoles[0].id,fakeRoles[1].id]})
  assert.notEqual(player.id,fixtures[1].discordId)
  assert.equal(await result(await auth({name:'Example B'})),'/?join=success')
  assert.ok(log.some(c=>c.url===store))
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
  assert.equal(await result(await auth()),'/?join=assignment')
  assert.equal(log.some(c=>c.method==='PUT'),false)
})
test('new roles can inherit the public permission set without granting extra access',async()=>{
  const everyone = {id:'1583101646051741768',name:'@everyone',permissions:'3072'}
  mockDiscord({roles:[everyone,...fakeRoles.map(r=>({...r,permissions:'1024'}))]})
  assert.equal(await result(await auth()),'/?join=success')
})
test('caster with a different username receives no team and no forced nickname',async()=>{
  const {member,log}=mockDiscord({user:{...player,username:'new_caster'}})
  assert.equal(await result(await auth({name:'Example D'})),'/?join=success')
  assert.ok(log.some(c=>c.url===store))
  assert.deepEqual(member.roles,[fakeRoles[5].id])
  assert.equal(member.nick,null)
})
test('every registration requires persistent storage at lookup, start and callback',async()=>{
  const {log}=mockDiscord()
  const requests=await Promise.all(fixtures.map(({name})=>auth({name})))
  delete process.env.UPSTASH_REDIS_REST_TOKEN
  delete process.env.UPSTASH_REDIS_REST_URL
  for (const {name} of fixtures) {
    assert.equal((await run(lookup,{body:{name}})).data.discordReady,false)
    assert.equal((await run(start,{body:{name}})).status,503)
  }
  for (const req of requests) assert.equal(await result(req),'/?join=unavailable')
  assert.equal(log.length,0)
})
test('legacy roster hashes are ignored and never required for Discord authorization',async()=>{
  const rows=protect(fixtures,env.CBW_SESSION_SECRET)
  rows[2].codeHash='a'.repeat(64)
  assert.ok(!('codeHash' in protect(rows,env.CBW_SESSION_SECRET)[2]))
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows)
  const body={name:'Example C'}
  const {data}=await run(lookup,{body})
  assert.doesNotMatch(JSON.stringify(data),/needsCode|codeHash/)
  assert.equal(data.discordReady,true)
  await auth(body)
})
test('unbound survey names and IDs are ignored but a bound Discord ID cannot take another registration',async()=>{
  const user={...player,id:fixtures[1].discordId}
  const {log}=mockDiscord({user})
  assert.equal(await result(await auth({name:'Example C'})),'/?join=success')
  log.length=0
  for (const name of ['Example A','Example B']) {
    assert.equal(await result(await auth({name})),'/?join=mismatch')
  }
  assert.equal(log.filter(c=>c.url===store).length,2)
  assert.ok(!log.some(c=>c.url.startsWith(guild+'/members/')))
})
test('name-only start binds the first Discord account and rejects a second claimant',async()=>{
  const body={name:'Example C'}
  const user={...player,username:'unknown'}
  const {log,member}=mockDiscord({user})
  assert.equal(await result(await auth(body)),'/?join=success')
  assert.deepEqual(member.roles,[fakeRoles[4].id,fakeRoles[1].id])
  assert.equal(member.nick,null)
  const claim=log.find(c=>c.url===store).body
  assert.doesNotMatch(JSON.stringify(claim),/Example C|unknown|12345678900000001/)
  user.username='renamed'
  assert.equal(await result(await auth(body)),'/?join=success')
  log.length=0
  user.id='12345678900000003'
  assert.equal(await result(await auth(body)),'/?join=mismatch')
  assert.ok(log.some(c=>c.url===store))
  assert.ok(!log.some(c=>c.url.startsWith(guild+'/members/')))
})
test('protected registrations omit names and usernames and preserve OAuth and lookup',async()=>{
  const rows=protect(fixtures,env.CBW_SESSION_SECRET)
  const encoded=JSON.stringify(rows)
  assert.doesNotMatch(encoded,/Example [ABCD]|test_a|test_d/)
  assert.ok(rows[0].nameHash && rows[0].discordUsernameHash)
  assert.throws(()=>protect([...rows,{...fixtures[0],name:'  example  a  '}],env.CBW_SESSION_SECRET))
  assert.throws(()=>protect([...rows,{name:'Extra',role:'해설',discordUsername:'test_d'}],env.CBW_SESSION_SECRET))
  const request=await auth()
  process.env.CBW_ROSTER_JSON=encoded
  const info=await run(lookup,{body:{name:' EXAMPLE A '}})
  assert.equal(info.data.nickname,'Example')
  mockDiscord()
  assert.equal(await result(request),'/?join=success')
  delete process.env.CBW_SESSION_SECRET
  assert.equal((await run(lookup)).status,503)
  process.env.CBW_ROSTER_JSON=JSON.stringify(fixtures)
  assert.equal((await run(lookup)).data.nickname,'Example')
})
test('protected player accepts a new username and then checks only the bound ID even after a rename',async()=>{
  process.env.CBW_ROSTER_JSON=JSON.stringify(protect(fixtures,env.CBW_SESSION_SECRET))
  const user={...player,username:'not_registered',global_name:'different'}
  const {log,member}=mockDiscord({user})
  assert.equal(await result(await auth()),'/?join=success')
  assert.deepEqual(member.roles,[fakeRoles[0].id,fakeRoles[1].id])
  user.username='renamed'
  assert.equal(await result(await auth()),'/?join=success')
  const claims=log.filter(c=>c.url===store)
  assert.equal(claims.length,2)
  assert.deepEqual(claims[0].body,claims[1].body)
  assert.doesNotMatch(JSON.stringify(claims),/test_a|not_registered|renamed|different|12345678900000001/)
  log.length=0
  Object.assign(user,{id:'12345678900000003',username:fixtures[0].discordUsername})
  assert.equal(await result(await auth()),'/?join=mismatch')
  assert.ok(log.some(c=>c.url===store))
  assert.ok(!log.some(c=>c.url.startsWith(guild+'/members/')))
})
test('explicit team lookup decrypts only the same team, coach last, no foreign metadata',async()=>{
  const plain=[...fixtures,{role:'선수',name:'Other Person',team:'DK',position:'탑',nickname:'Other',discordUsername:'foreign'}]
  const rows=protect(plain,env.CBW_SESSION_SECRET)
  const fresh=protect(plain,env.CBW_SESSION_SECRET)
  assert.notEqual(rows[0].nameEnc,fresh[0].nameEnc)
  assert.equal(rows[0].nameHash,fresh[0].nameHash)
  rows.at(-1).nameEnc='broken'
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows)
  const show=async(name='Example C')=>reveal(name,await lookupCookie(name))
  const hidden=await run(lookup,{body:{name:'Example C',includeTeam:'true'}})
  assert.ok(hidden.data.members.every(m=>m.name===null))
  const {data}=await show()
  assert.deepEqual(data.members.map(m=>m.name),['Example B','Example A','Example C'])
  assert.equal(data.members.at(-1).position,'코치')
  assert.doesNotMatch(JSON.stringify(data),/Other|foreign|Hash|Enc|discordUsername|discordId|test_a/)
  assert.deepEqual((await show('Example D')).data.members,[])
  assert.equal((await show('Other Person')).status,503)
  rows[0].nameEnc=rows[1].nameEnc
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows)
  assert.equal((await show()).status,503)
  process.env.CBW_ROSTER_JSON=JSON.stringify(rows.map(({nameEnc,...rest})=>rest))
  const previous=await show()
  assert.ok(previous.data.members.every(m=>m.name===null))
  assert.equal(previous.data.members[0].nickname,'Demo')
})
test('lookup cookie requires same person and team, stays independent of Discord and other tabs',async()=>{
  const first=await run(lookup)
  assert.match(first.headers['Set-Cookie'],/^__Secure-cbw-lookup-.+; Path=\/api\/lookup; Max-Age=600; HttpOnly; SameSite=Strict; Secure$/)
  assert.doesNotMatch(first.headers['Set-Cookie'],/Example|test_a|\bGEN\b/)
  assert.equal((await run(lookup,{body:{name:'missing'}})).headers['Set-Cookie'],undefined)
  const a=first.headers['Set-Cookie'].split(';')[0]
  const b=await lookupCookie('Example B')
  const discord=(await auth()).headers.cookie
  assert.notEqual(a.split('=')[0],b.split('=')[0])
  const jar=[discord,b,a].join('; ')
  const seen=await reveal('  EXAMPLE A  ',jar)
  assert.equal(seen.data.members[0].name,'Example B')
  assert.equal(seen.headers['Set-Cookie'],undefined)
  assert.equal((await reveal('Example B',jar)).status,200)
  const changed=a.slice(0,-1)+(a.endsWith('z')?'x':'z')
  for (const invalid of [undefined,'',b,changed,discord,'invalid']) {
    const failed=await reveal('Example A',invalid)
    assert.equal(failed.status,403)
    assert.equal(failed.data.error,'이름을 다시 조회해 주세요.')
    assert.equal(failed.headers['Set-Cookie'],undefined)
  }
  process.env.CBW_ROSTER_JSON=JSON.stringify(fixtures.map((p,i)=>i?p:{...p,team:'DK'}))
  assert.equal((await reveal('Example A',a)).status,403)
  process.env.CBW_ROSTER_JSON=env.CBW_ROSTER_JSON
  const later=Date.now()+600001
  test.mock.method(Date,'now',()=>later)
  assert.equal((await reveal('Example A',a)).status,403)
})
test('local plaintext preview still requires a lookup and hosted sites never use its fallback secret',async()=>{
  delete process.env.CBW_SESSION_SECRET
  const previous = ['NODE_ENV','VERCEL','VERCEL_ENV'].map(key=>[key,process.env[key]])
  try {
    for (const [key] of previous) delete process.env[key]
    assert.equal(await lookupCookie('Example A'),undefined)
    assert.equal((await reveal('Example A')).status,403)
    const origin = process.env.CBW_ORIGIN='http://127.0.0.1:4376'
    const cookie=await lookupCookie('Example A',origin)
    assert.match(cookie,/^cbw-lookup-/)
    assert.equal((await reveal('Example A',undefined,origin)).status,403)
    assert.equal((await reveal('Example A',cookie,origin)).data.members[0].name,'Example B')
    process.env.NODE_ENV='production'
    assert.equal((await reveal('Example A',cookie,origin)).status,403)
    process.env.NODE_ENV='development'
    process.env.VERCEL='1'
    assert.equal((await reveal('Example A',cookie,origin)).status,403)
  } finally {
    for (const [key,value] of previous) {
      if (value===undefined) delete process.env[key]
      else process.env[key]=value
    }
  }
})
test('named coach with a new username receives only the assigned nickname after rate limit retry',async()=>{
  const plain=fixtures.map(row=>row.role==='코치'?{...row,nickname:'CoachD',discordUsername:'coach'}:row)
  process.env.CBW_ROSTER_JSON=JSON.stringify(plain)
  const {member,log}=mockDiscord({user:{...player,username:'coach_new'},throttle:true})
  assert.equal(await result(await auth({name:'Example C'})),'/?join=success')
  assert.ok(log.some(c=>c.url===store))
  assert.equal(log.filter(item=>item.url===guild+'/roles').length,2)
  assert.equal(member.nick,'CoachD')
  assert.deepEqual(member.roles,[fakeRoles[4].id,fakeRoles[1].id])
})
test('failed guesses are capped independently from normal shared-school traffic',async()=>{
  const headers={origin:site,'content-type':'application/json','x-real-ip':'192.0.2.2'}
  for (let i=0;i<37;i++) assert.equal((await run(lookup,{headers})).status,200)
  for (let i=0;i<12;i++) assert.equal((await run(lookup,{headers,body:{name:'No '+i}})).status,404)
  assert.equal((await run(lookup,{headers})).status,429)
  assert.equal((await run(start,{headers})).status,429)
  assert.equal((await run(lookup)).status,200)
})
