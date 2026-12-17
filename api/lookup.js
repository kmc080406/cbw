import { timingSafeEqual } from 'node:crypto'
import { details, origin, post } from '../lib/roster.js'

function allowNames(body) {
  if (body.includeTeam !== true) return false
  const key = process.env.CBW_ROSTER_ACCESS
  if (key === undefined) {
    const host = new URL(origin()).hostname
    return ['127.0.0.1','localhost'].includes(host) &&
      process.env.NODE_ENV !== 'production' && !process.env.VERCEL && !process.env.VERCEL_ENV
  }
  if (key.length < 32 || typeof body.access !== 'string') return false
  const expected = Buffer.from(key)
  const supplied = Buffer.from(body.access)
  return supplied.length === expected.length && timingSafeEqual(supplied,expected)
}

export default post('lookup', ({send,row,all,body}) => send(details(row,all,allowNames(body))))
