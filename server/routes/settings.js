const express = require('express');
const router = express.Router();
const { requireRole } = require('../middleware/auth');
const cmsStore = require('../services/cmsStoreService');
const maintenanceSchedulerService = require('../services/maintenanceSchedulerService');
const { setNoStoreHeaders } = require('../middleware/maintenance');

router.get('/', (_req, res) => {
  setNoStoreHeaders(res);
  maintenanceSchedulerService.evaluateAndApplyMaintenanceExpiry({ source: 'settings_get' });
  res.json({ success: true, settings: cmsStore.getSettings({ isAdmin: false }) });
});

router.put('/', requireRole('admin'), (req, res) => {
  setNoStoreHeaders(res);
  try {
    const commsPolicy = require('../services/commsPolicyService');
    const isOwner = commsPolicy.isOwnerActor(req.user);
    if (
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'teamCommunication') ||
        Object.prototype.hasOwnProperty.call(req.body, 'visitorAccessPolicy')) &&
      !isOwner
    ) {
      return res.status(403).json({
        success: false,
        message: 'Only the primary Portfolio Owner can modify workspace communication permissions.'
      });
    }
    const prevShared = Boolean(cmsStore.getSettings({ isAdmin: true })?.teamCommunication?.sharedTeamCommunicationEnabled);
    const settings = cmsStore.updateSettings(req.body || {}, req.user);
    const nextShared = Boolean(settings?.teamCommunication?.sharedTeamCommunicationEnabled);
    maintenanceSchedulerService.rescheduleMaintenanceAutoReopen({ source: 'settings_put' });

    const policyTouched =
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'teamCommunication') ||
        Object.prototype.hasOwnProperty.call(req.body, 'visitorAccessPolicy'));
    if (prevShared !== nextShared || policyTouched) {
      const io = req.app?.get?.('io');
      if (io) {
        io.to('admin-room').emit('comms:config-updated', {
          sharedTeamCommunicationEnabled: nextShared,
          visitorAccessPolicy: settings?.visitorAccessPolicy,
          teamPermissions: settings?.teamCommunication
        });
      }
      if (prevShared !== nextShared) {
        try {
          require('../services/commsNotificationService').createNotification({
            category: 'admin_event',
            severity: 'info',
            title: `Shared Team Communication ${nextShared ? 'Enabled' : 'Disabled'}`,
            message: `${req.user?.name || req.user?.email || 'Workspace Owner'} ${nextShared ? 'enabled' : 'disabled'} Shared Team Channels and Team Announcements.`,
            sourceModule: 'settings',
            actorEmail: req.user?.email || ''
          });
        } catch (_) {}
      }
    }

    const outcome = settings.__maintenanceOutcome || {};
    res.json({
      success: true,
      settings,
      ...(outcome.immediateAutoReopen
        ? {
            autoReopenedImmediately: true,
            maintenanceNotice: 'Scheduled return time has already passed with automatic reopening enabled, so Maintenance Mode was reopened automatically by System Scheduler.'
          }
        : {})
    });
  } catch (err) {
    res.status(err?.status || 400).json({ success: false, message: err?.message || 'Invalid settings payload.' });
  }
});

module.exports = router;
