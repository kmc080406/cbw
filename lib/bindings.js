import { get, put, head, BlobPreconditionFailedError, BlobServiceRateLimited } from '@vercel/blob'
import { setTimeout as pause } from 'node:timers/promises'

const key = 'cbw/2026/bindings.json'
const digest = s => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s)
const readOptions = { access: 'private', useCache: false }
const maxAttempts = 18

// A compressed GET can carry W/"..." while Blob's write API expects the
// original strong revision. Only use HEAD when it identifies the same body.
// A concurrent writer must still invalidate this read and force a fresh one.
export async function writeRevision(storage, path, etag) {
  if (!etag.startsWith('W/')) return etag
  const current = await storage.head(path)
  if (!current?.etag || !current.etag.startsWith('"') || current.etag !== etag.slice(2))
    throw new BlobPreconditionFailedError()
  return current.etag
}

// The only stored fields are pairs of domain-separated HMACs. Never rebuild
// a corrupt store from an empty list: that would let someone claim a seat twice.
async function readPairs(result) {
  if (result === null) return []
  if (result.statusCode !== 200 || !result.stream || !result.blob?.etag ||
      result.blob.size > 65536) throw new Error('Invalid binding store response')
  const pairs = await new Response(result.stream).json()
  const entries = new Set()
  const users = new Set()
  if (!Array.isArray(pairs)) throw new Error('Invalid binding store')
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(digest) ||
        entries.has(pair[0]) || users.has(pair[1])) throw new Error('Invalid binding pair')
    entries.add(pair[0])
    users.add(pair[1])
  }
  return pairs
}

async function commit(storage, batch, sleep) {
  let firstWriteError
  for (let attempt=0; attempt<maxAttempts; attempt++) {
    let creating = false
    let delay = 0
    try {
      const current = await storage.get(key,readOptions)
      // Some SDK versions report a racing first create as a generic BlobError.
      // Retry it only if a subsequent read proves a blob was actually created.
      if (firstWriteError && current === null) throw firstWriteError
      const pairs = await readPairs(current)
      const before = pairs.length
      const answers = batch.map(({entry,id}) => {
        const match = pairs.find(([a,b])=>a===entry || b===id)
        if (match) return match[0]===entry && match[1]===id
        pairs.push([entry,id])
        return true
      })
      if (pairs.length > before) {
        creating = current === null
        const body = JSON.stringify(pairs)
        if (Buffer.byteLength(body)>65536) throw new Error('Binding store at capacity')
        await storage.put(key,body,{
          access:'private', addRandomSuffix:false, contentType:'application/json',
          ...(creating ? {allowOverwrite:false} :
            {ifMatch:await writeRevision(storage,key,current.blob.etag)})
        })
      }
      return answers
    } catch (error) {
      if (attempt+1 === maxAttempts) throw error
      if (error instanceof BlobServiceRateLimited) {
        if (error.retryAfter > 3) throw error
        delay = error.retryAfter * 1000
      } else if (!(error instanceof BlobPreconditionFailedError)) {
        if (!creating) throw error
        firstWriteError = error
      }
      const jitter = Math.random()*Math.min(850,35*2**attempt)
      await sleep(delay+15+Math.floor(jitter))
    }
  }
}

// Coalesce simultaneous requests in this worker. Different workers race only
// on the conditional write, recomputing every result from a fresh read on retry.
export function createBlobBinder(storage, sleep=pause) {
  const queue = []
  let active = false
  async function drain() {
    active = true
    while (queue.length) {
      await sleep(20)
      const batch = queue.splice(0)
      try {
        const results = await commit(storage,batch,sleep)
        batch.forEach((item,i)=>item.resolve(results[i]))
      } catch (error) {
        batch.forEach(item=>item.reject(error))
      }
    }
    active = false
  }
  return async function bind(entry,id) {
    if (!digest(entry) || !digest(id)) throw new Error('Invalid binding digest')
    return new Promise((resolve,reject)=>{
      queue.push({entry,id,resolve,reject})
      if (!active) void drain()
    })
  }
}

const bind = createBlobBinder({get,put,head})
export async function bindBlob(entry,id) {
  return bind(entry,id)
}
