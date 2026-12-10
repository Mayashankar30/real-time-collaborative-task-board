import { Router } from 'express'
import {
  acceptInvitationController,
  previewInvitationController,
  rejectInvitationController,
} from '../controllers/workspace.controller.js'
import { requireAuthentication } from '../middleware/auth.middleware.js'
import { requireTrustedOrigin } from '../middleware/trusted-origin.middleware.js'

export const invitationRouter = Router()
invitationRouter.use(requireAuthentication, requireTrustedOrigin)
invitationRouter.post('/preview', previewInvitationController)
invitationRouter.post('/accept', acceptInvitationController)
invitationRouter.post('/reject', rejectInvitationController)
