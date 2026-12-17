import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { BlobPreconditionFailedError, BlobServiceRateLimited } from '@vercel/blob'
import { createBlobBinder } from '../lib/bindings.js'

const hash = v=>createHash('sha256').update(String(v)).digest('base64url')
const instant = async()=>{}
function mock() {
  const db = {
    data:null, version:0, writes:0, reads:0, collisions:0,
    async get(key,opts) {
      assert.equal(key,'cbw/2026/bindings.json')
      assert.deepEqual(opts,{access:'private',useCache:false})
      db.reads++
      if (db.data===null) return null
      return {statusCode:200,stream:new Response(db.data).body,
        blob:{etag:String(db.version),size:db.data.length}}
    },
    async put(key,data,opts) {
      assert.equal(key,'cbw/2026/bindings.json')
      assert.equal(opts.access,'private')
      assert.equal(opts.addRandomSuffix,false)
      if (opts.ifMatch===undefined) {
        assert.equal(opts.allowOverwrite,false)
        if (db.data!==null) {db.collisions++;throw new Error('Already exists')}
      } else if (opts.ifMatch!==String(db.version)) {
        db.collisions++
        throw new BlobPreconditionFailedError()
      }
      db.data=data
      db.version++
      db.writes++
    }
  }
  return db
}

test('37 simultaneous logins use one private read and one conditional create',async()=>{
  const db=mock()
  const bind=createBlobBinder(db,instant)
  const pairs=Array.from({length:37},(_,i)=>[hash('entry'+i),hash('id'+i)])
  assert.ok((await Promise.all(pairs.map(p=>bind(...p)))).every(Boolean))
  assert.deepEqual(JSON.parse(db.data),pairs)
  assert.equal(db.reads,1)
  assert.equal(db.writes,1)
  assert.equal(await bind(...pairs[0]),true)
  assert.equal(await bind(pairs[0][0],hash('other')),false)
  assert.equal(await bind(hash('other'),pairs[0][1]),false)
  assert.equal(db.writes,1)
})

test('workers cannot lose updates at create or ETag conflicts',async()=>{
  const db=mock()
  const a=createBlobBinder(db,instant), b=createBlobBinder(db,instant)
  assert.deepEqual(await Promise.all([a(hash(1),hash(2)),b(hash(3),hash(4))]),[true,true])
  assert.deepEqual(await Promise.all([a(hash(5),hash(6)),b(hash(7),hash(8))]),[true,true])
  assert.deepEqual((await Promise.all([a(hash(9),hash(10)),b(hash(9),hash(11))])).sort(),[false,true])
  assert.equal(JSON.parse(db.data).length,5)
  assert.ok(db.collisions>=3)
})

test('compressed reads still allow the twelfth connection without overwriting an intervening claim',async()=>{
  const pairs=Array.from({length:11},(_,i)=>[hash('seat'+i),hash('account'+i)])
  let revision=1, reads=0, writes=0
  const storage={
    async get(){
      const body=JSON.stringify(pairs)
      assert.ok(body.length>1024)
      reads++
      return {statusCode:200,stream:new Response(body).body,
        blob:{etag:'W/"'+revision+'"',size:body.length}}
    },
    async head(){
      if (reads===1) {
        pairs.push([hash('concurrent'),hash('winner')])
        revision++
      }
      return {etag:'"'+revision+'"'}
    },
    async put(key,body,options){
      assert.equal(options.ifMatch,'"2"')
      const after=JSON.parse(body)
      assert.deepEqual(after.slice(0,12),pairs)
      assert.deepEqual(after[12],[hash('next'),hash('player')])
      writes++
    }
  }
  const bind=createBlobBinder(storage,instant)
  assert.equal(await bind(hash('next'),hash('player')),true)
  assert.equal(reads,2)
  assert.equal(writes,1)
})

test('invalid inputs, corrupted data and permanent failures cannot overwrite claims',async()=>{
  const db=mock()
  const bind=createBlobBinder(db,instant)
  await assert.rejects(bind('bad',hash(1)))
  assert.equal(db.reads,0)
  db.data=JSON.stringify([[hash(1),hash(2)],[hash(1),hash(3)]])
  await assert.rejects(bind(hash(4),hash(5)))
  assert.equal(db.writes,0)
  db.data=null
  db.put=async()=>{throw new Error('Access denied')}
  await assert.rejects(bind(hash(4),hash(5)),/Access denied/)
  db.get=async()=>{throw new Error('Unavailable')}
  await assert.rejects(bind(hash(6),hash(7)),/Unavailable/)
})

test('rate limit delay is honored and repeated CAS retries are bounded',async()=>{
  const db=mock(), delays=[]
  const bind=createBlobBinder(db,async n=>{delays.push(n)})
  await bind(hash(1),hash(2))
  let attempts=0
  db.put=async()=>{
    if (++attempts===1) throw new BlobServiceRateLimited(1)
    throw new BlobPreconditionFailedError()
  }
  await assert.rejects(bind(hash(3),hash(4)),BlobPreconditionFailedError)
  assert.ok(delays.some(n=>n>=1000))
  assert.ok(attempts>1 && attempts<=20)
  assert.equal(db.writes,1)
})
