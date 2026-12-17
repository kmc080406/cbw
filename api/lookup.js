import { details, post } from '../lib/roster.js'

export default post('lookup', ({send,row,all}) => send(details(row,all)))
