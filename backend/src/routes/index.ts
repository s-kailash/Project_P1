import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import {
  authenticate,
  authorize,
  requireUserSession,
  resolveWorkspace,
} from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import {
  apiRateLimit,
  authRateLimit,
  publicAuthRateLimit,
  webhookTestRateLimit,
} from '../middleware/rateLimit.js';
import { authController, requireCsrfHeader } from '../controllers/auth.controller.js';
import { workspaceController } from '../controllers/workspace.controller.js';
import { serviceController, teamController } from '../controllers/catalog.controller.js';
import { incidentController } from '../controllers/incident.controller.js';
import {
  analyticsController,
  apiKeyController,
  auditController,
  webhookController,
} from '../controllers/governance.controller.js';
import * as v from '../validators/index.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_BYTES, files: 1, fields: 5 },
});

// ─── Public / session routes (no workspace context) ─────────────────────────

const auth = Router();
auth.use(publicAuthRateLimit);
auth.post(
  '/register',
  authRateLimit,
  validate({ body: v.registerSchema }),
  authController.register,
);
auth.post('/login', authRateLimit, validate({ body: v.loginSchema }), authController.login);
auth.post('/refresh', requireCsrfHeader, authController.refresh);
auth.post('/logout', requireCsrfHeader, authController.logout);
auth.post('/verify-email', validate({ body: v.tokenSchema }), authController.verifyEmail);
auth.post(
  '/forgot-password',
  authRateLimit,
  validate({ body: v.forgotPasswordSchema }),
  authController.forgotPassword,
);
auth.post(
  '/reset-password',
  validate({ body: v.resetPasswordSchema }),
  authController.resetPassword,
);
auth.get('/me', authenticate, requireUserSession, authController.me);
auth.post(
  '/resend-verification',
  authenticate,
  requireUserSession,
  authController.resendVerification,
);

const account = Router();
account.post(
  '/invitations/preview',
  publicAuthRateLimit,
  validate({ body: v.tokenSchema }),
  workspaceController.previewInvitation,
);
// Explicit per-route middleware: a path-less `use` here would also run for workspace routes.
const userSession = [authenticate, requireUserSession, apiRateLimit];
account.post(
  '/workspaces',
  ...userSession,
  validate({ body: v.workspaceSchema }),
  workspaceController.create,
);
account.post(
  '/invitations/accept',
  ...userSession,
  validate({ body: v.tokenSchema }),
  workspaceController.acceptInvitation,
);

// ─── Workspace-scoped routes (tenant resolved & verified per request) ──────

const ws = Router();
ws.use(authenticate, apiRateLimit, resolveWorkspace);

ws.get('/workspaces/current', authorize('workspace:read'), workspaceController.current);
ws.patch(
  '/workspaces/current',
  authorize('workspace:manage'),
  validate({ body: v.workspaceSchema }),
  workspaceController.update,
);

ws.get('/members', authorize('member:read'), workspaceController.listMembers);
ws.patch(
  '/members/:userId',
  authorize('member:manage'),
  validate({ params: v.userIdParams, body: v.changeRoleSchema }),
  workspaceController.changeRole,
);
ws.delete(
  '/members/:userId',
  validate({ params: v.userIdParams }),
  (req, res, next) => {
    // Leaving a workspace yourself needs no special permission; removing others does.
    if (req.params.userId === req.auth?.userId) return next();
    return authorize('member:manage')(req, res, next);
  },
  workspaceController.removeMember,
);

ws.get('/invitations', authorize('member:invite'), workspaceController.listInvitations);
ws.post(
  '/invitations',
  authorize('member:invite'),
  validate({ body: v.inviteSchema }),
  workspaceController.invite,
);
ws.delete(
  '/invitations/:id',
  authorize('member:invite'),
  validate({ params: v.idParams }),
  workspaceController.revokeInvitation,
);

ws.get('/teams', authorize('team:read'), teamController.list);
ws.post(
  '/teams',
  authorize('team:manage'),
  validate({ body: v.teamCreateSchema }),
  teamController.create,
);
ws.patch(
  '/teams/:id',
  authorize('team:manage'),
  validate({ params: v.idParams, body: v.teamUpdateSchema }),
  teamController.update,
);
ws.delete(
  '/teams/:id',
  authorize('team:manage'),
  validate({ params: v.idParams }),
  teamController.remove,
);
ws.post(
  '/teams/:id/members',
  authorize('team:manage'),
  validate({ params: v.idParams, body: v.teamMemberSchema }),
  teamController.addMember,
);
ws.delete(
  '/teams/:id/members/:userId',
  authorize('team:manage'),
  validate({ params: v.teamMemberParams }),
  teamController.removeMember,
);

ws.get(
  '/services',
  authorize('service:read'),
  validate({ query: v.serviceListQuery }),
  serviceController.list,
);
ws.post(
  '/services',
  authorize('service:manage'),
  validate({ body: v.serviceCreateSchema }),
  serviceController.create,
);
ws.get(
  '/services/:id',
  authorize('service:read'),
  validate({ params: v.idParams }),
  serviceController.get,
);
ws.patch(
  '/services/:id',
  authorize('service:manage'),
  validate({ params: v.idParams, body: v.serviceUpdateSchema }),
  serviceController.update,
);
ws.delete(
  '/services/:id',
  authorize('service:manage'),
  validate({ params: v.idParams }),
  serviceController.remove,
);

ws.get(
  '/incidents',
  authorize('incident:read'),
  validate({ query: v.incidentListQuery }),
  incidentController.list,
);
ws.post(
  '/incidents',
  authorize('incident:create'),
  validate({ body: v.incidentCreateSchema }),
  incidentController.create,
);
ws.get(
  '/incidents/:id',
  authorize('incident:read'),
  validate({ params: v.idParams }),
  incidentController.get,
);
ws.patch(
  '/incidents/:id',
  authorize('incident:update'),
  validate({ params: v.idParams, body: v.incidentUpdateSchema }),
  incidentController.update,
);
ws.delete(
  '/incidents/:id',
  authorize('incident:delete'),
  validate({ params: v.idParams }),
  incidentController.remove,
);
ws.get(
  '/incidents/:id/timeline',
  authorize('incident:read'),
  validate({ params: v.idParams }),
  incidentController.timeline,
);
ws.get(
  '/incidents/:id/comments',
  authorize('incident:read'),
  validate({ params: v.idParams }),
  incidentController.listComments,
);
ws.post(
  '/incidents/:id/comments',
  authorize('comment:create'),
  validate({ params: v.idParams, body: v.commentSchema }),
  incidentController.addComment,
);
ws.post(
  '/incidents/:id/responders',
  authorize('incident:update'),
  validate({ params: v.idParams, body: v.responderSchema }),
  incidentController.addResponder,
);
ws.delete(
  '/incidents/:id/responders/:userId',
  authorize('incident:update'),
  validate({ params: v.responderParams }),
  incidentController.removeResponder,
);
ws.get(
  '/incidents/:id/attachments',
  authorize('incident:read'),
  validate({ params: v.idParams }),
  incidentController.listAttachments,
);
ws.post(
  '/incidents/:id/attachments',
  authorize('attachment:upload'),
  validate({ params: v.idParams }),
  upload.single('file'),
  incidentController.uploadAttachment,
);
ws.get(
  '/incidents/:id/attachments/:attachmentId/download',
  authorize('incident:read'),
  validate({ params: v.attachmentParams }),
  incidentController.downloadAttachment,
);
ws.delete(
  '/incidents/:id/attachments/:attachmentId',
  authorize('attachment:upload'),
  validate({ params: v.attachmentParams }),
  incidentController.removeAttachment,
);

ws.get('/analytics/dashboard', authorize('analytics:read'), analyticsController.dashboard);
ws.get(
  '/audit-logs',
  authorize('audit:read'),
  validate({ query: v.auditListQuery }),
  auditController.list,
);

ws.get('/webhooks', authorize('webhook:manage'), webhookController.list);
ws.post(
  '/webhooks',
  authorize('webhook:manage'),
  validate({ body: v.webhookCreateSchema }),
  webhookController.create,
);
ws.patch(
  '/webhooks/:id',
  authorize('webhook:manage'),
  validate({ params: v.idParams, body: v.webhookUpdateSchema }),
  webhookController.update,
);
ws.delete(
  '/webhooks/:id',
  authorize('webhook:manage'),
  validate({ params: v.idParams }),
  webhookController.remove,
);
ws.post(
  '/webhooks/:id/test',
  authorize('webhook:manage'),
  webhookTestRateLimit,
  validate({ params: v.idParams }),
  webhookController.test,
);
ws.get(
  '/webhooks/:id/deliveries',
  authorize('webhook:manage'),
  validate({ params: v.idParams, query: v.paginationSchema }),
  webhookController.deliveries,
);

ws.get('/api-keys', authorize('apikey:manage'), apiKeyController.list);
ws.post(
  '/api-keys',
  authorize('apikey:manage'),
  requireUserSession,
  validate({ body: v.apiKeyCreateSchema }),
  apiKeyController.create,
);
ws.delete(
  '/api-keys/:id',
  authorize('apikey:manage'),
  validate({ params: v.idParams }),
  apiKeyController.revoke,
);

export const apiRouter = Router();
apiRouter.use('/auth', auth);
apiRouter.use(account);
apiRouter.use(ws);
