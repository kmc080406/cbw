import { createServer } from 'node:http'
import { readFile, realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import lookup from '../api/lookup.js'
import start from '../api/discord/start.js'
import callback from '../api/discord/callback.js'

const host = '127.0.0.1'
const port = Number(process.env.PORT || 4376)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT')
const origin = 'http://' + host + ':' + port
process.env.CBW_ORIGIN ||= origin
const root = await realpath(fileURLToPath(new URL('../', import.meta.url)))
const publicRoot = await realpath(resolve(root, 'public'))
const config = JSON.parse(await readFile(resolve(root, 'vercel.json'), 'utf8'))

if (process.env.CBW_ROSTER_PATH) {
  if (process.env.CBW_ROSTER_JSON) throw new Error('Set only one roster source')
  const source = await realpath(resolve(root, process.env.CBW_ROSTER_PATH))
  if (source.startsWith(root + sep)) throw new Error('Keep the roster outside the project')
  process.env.CBW_ROSTER_JSON = (await readFile(source, 'utf8')).replace(/^\uFEFF/, '')
}

const routes = new Map([
  ['/api/lookup', lookup],
  ['/api/discord/start', start],
  ['/api/discord/callback', callback]
])
const types = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  woff2: 'font/woff2'
}
const assets = /^\/(?:index\.html|app\.js|navigation\.js|pass\.js|finals-cup\.webp|styles\.css|cbw\.png|cbw\.svg|cup\.svg|metal\.webp|tournament\.jpg|stage-(?:600|800)\.woff2|teams\/(?:GEN|BLG|DK|IG|T1|HLE|LYON)\.png)$/
const maxBody = 1024
function fail(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ error }))
}

const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
  try {
    for (const { key, value } of config.headers[0].headers) res.setHeader(key, value)
    res.setHeader('Cache-Control', 'private, no-store')
    if (![host + ':' + port, 'localhost:' + port].includes(req.headers.host))
      return fail(res, 403, '잘못된 요청입니다.')
    const url = new URL(req.url, origin)
    if (url.origin !== origin) return fail(res, 400, '잘못된 요청입니다.')
    const handle = routes.get(url.pathname)
    if (handle) {
      req.headers['x-real-ip'] = req.socket.remoteAddress
      req.query = Object.fromEntries(url.searchParams)
      if (req.method === 'POST') {
        const parts = []
        let bytes = 0
        for await (const part of req) {
          bytes += part.length
          if (bytes > maxBody) return fail(res, 413, '입력한 내용을 확인해 주세요.')
          parts.push(part)
        }
        const data = Buffer.concat(parts).toString('utf8')
        try { req.body = JSON.parse(data) } catch { return fail(res, 400, '잘못된 요청입니다.') }
      }
      return await handle(req, res)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD')
      return fail(res, 405, '지원하지 않는 요청입니다.')
    }
    const asset = url.pathname === '/' ? '/index.html' : url.pathname
    if (!assets.test(asset)) return fail(res, 404, '페이지를 찾을 수 없습니다.')
    const file = await realpath(resolve(publicRoot, asset.slice(1)))
    if (!file.startsWith(publicRoot + sep)) return fail(res, 404, '페이지를 찾을 수 없습니다.')
    const content = await readFile(file)
    res.setHeader('Content-Type', types[asset.split('.').pop()])
    res.setHeader('Content-Length', content.length)
    res.end(req.method === 'HEAD' ? undefined : content)
  } catch (error) {
    if (res.headersSent) return res.end()
    if (error.code === 'ENOENT') return fail(res, 404, '페이지를 찾을 수 없습니다.')
    fail(res, 500, '잠시 뒤 다시 시도해 주세요.')
  }
})
server.listen(port, host, () => console.log('CBW ' + origin))
