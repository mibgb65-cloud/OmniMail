import { Hono } from 'hono'
import type { AppContext } from '../../app/context'
import { clientIp } from '../../shared/http/api-helpers'
import {
  createCustomMailAccount,
  deleteCustomMailAccount,
  getCustomMailMessage,
  getCustomMailSentMessage,
  listCustomMailAccounts,
  listCustomMailInbox,
  listCustomMailSent,
  renameCustomMailAccount,
  sendCustomMailMessage,
  updateCustomMailCredential,
  verifyCustomMailAccount,
} from './custom-mail-api'

export const customMailRoutes = new Hono<AppContext>()

customMailRoutes.get('/custom-mail/accounts', (context) => (
  listCustomMailAccounts(context.env, context.get('user'))
))
customMailRoutes.post('/custom-mail/accounts', (context) => createCustomMailAccount(
  context.env,
  context.get('user'),
  context.req.raw,
  clientIp(context.req.raw.headers),
))
customMailRoutes.patch('/custom-mail/accounts/:id', (context) => renameCustomMailAccount(
  context.env,
  context.get('user'),
  context.req.param('id'),
  context.req.raw,
  clientIp(context.req.raw.headers),
))
customMailRoutes.put('/custom-mail/accounts/:id/credential', (context) => (
  updateCustomMailCredential(
    context.env,
    context.get('user'),
    context.req.param('id'),
    context.req.raw,
    clientIp(context.req.raw.headers),
  )
))
customMailRoutes.post('/custom-mail/accounts/:id/verify', (context) => verifyCustomMailAccount(
  context.env,
  context.get('user'),
  context.req.param('id'),
  clientIp(context.req.raw.headers),
))
customMailRoutes.delete('/custom-mail/accounts/:id', (context) => deleteCustomMailAccount(
  context.env,
  context.get('user'),
  context.req.param('id'),
  clientIp(context.req.raw.headers),
))
customMailRoutes.get('/custom-mail/accounts/:id/inbox', (context) => (
  listCustomMailInbox(context.env, context.get('user'), context.req.param('id'), context.req.raw)
))
customMailRoutes.get('/custom-mail/accounts/:id/inbox/:uid', (context) => (
  getCustomMailMessage(
    context.env,
    context.get('user'),
    context.req.param('id'),
    context.req.param('uid'),
  )
))
customMailRoutes.get('/custom-mail/accounts/:id/sent', (context) => (
  listCustomMailSent(context.env, context.get('user'), context.req.param('id'), context.req.raw)
))
customMailRoutes.get('/custom-mail/accounts/:id/sent/:messageId', (context) => (
  getCustomMailSentMessage(
    context.env,
    context.get('user'),
    context.req.param('id'),
    context.req.param('messageId'),
  )
))
customMailRoutes.post('/custom-mail/accounts/:id/messages', (context) => sendCustomMailMessage(
  context.env,
  context.get('user'),
  context.req.param('id'),
  context.req.raw,
  clientIp(context.req.raw.headers),
))
