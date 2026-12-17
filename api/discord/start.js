import { waitUntil } from '@vercel/functions'
import { post, ready } from '../../lib/roster.js'
import { issueInvite, watchInvite } from '../../lib/discord.js'

export default post('start', async ({ row, error, send }) => {
  if (!ready()) return error(503,'디스코드 초대를 준비하고 있어요.')
  try {
    const { url, markerId } = await issueInvite(row)
    waitUntil(watchInvite(row,markerId).catch(()=>console.warn('CBW: assignment deferred')))
    return send({url})
  } catch (e) {
    console.warn('CBW: invite unavailable', Number(e.status)||0)
    return error(503,'초대를 만들지 못했어요. 잠시 후 다시 눌러 주세요.')
  }
})
