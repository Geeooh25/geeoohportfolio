const cmsStore = require('./cmsStoreService');
const { computeScheduledReturnTimestamp } = require('../utils/maintenanceUtils');

const MAX_TIMEOUT_MS = 2147483000; // Safe ceiling under Node's 32-bit signed setTimeout limit (~24.8 days)

const SYSTEM_ACTOR = Object.freeze({
  id: 'system',
  email: 'system@geeooh.local',
  name: 'System Scheduler',
  role: 'system'
});

let activeTimer = null;
let activeTargetMs = null;
let evaluating = false;

function clearMaintenanceTimer() {
  if (activeTimer) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
  activeTargetMs = null;
}

function evaluateAndApplyMaintenanceExpiry({ source = 'middleware', nowMs = Date.now() } = {}) {
  if (evaluating) {
    return { reopened: false, reason: 'busy' };
  }
  evaluating = true;
  try {
    const store = cmsStore.loadStore();
    const m = store.settings?.maintenance || {};
    if (!m.enabled || !m.autoDisableAtReturn) {
      clearMaintenanceTimer();
      return { reopened: false, enabled: Boolean(m.enabled) };
    }

    const sched = computeScheduledReturnTimestamp(m, nowMs);
    if (!sched.hasExactTime || !Number.isFinite(sched.returnAtMs) || nowMs < sched.returnAtMs) {
      return { reopened: false, enabled: true, returnAtMs: sched.returnAtMs };
    }

    const reopenedAtIso = new Date(nowMs).toISOString();
    store.settings.maintenance = {
      ...m,
      enabled: false,
      lastReopenedAt: reopenedAtIso,
      lastReopenedMode: 'automatic',
      lastReopenedBy: SYSTEM_ACTOR.name
    };
    store.settings.updatedAt = reopenedAtIso;
    cmsStore.saveStore(store);

    cmsStore.recordActivity({
      actor: SYSTEM_ACTOR,
      action: 'auto_reopen',
      resourceType: 'maintenance',
      resourceId: 'maintenance',
      status: 'success',
      summary: `Maintenance Mode automatically disabled by System Scheduler at scheduled return time (${sched.returnAtIso}, ${sched.timezone})`,
      details: {
        mode: 'automatic',
        triggerSource: String(source || 'timer'),
        scheduledReturnAtMs: sched.returnAtMs,
        scheduledReturnAtIso: sched.returnAtIso,
        actualReopenedAtIso: reopenedAtIso,
        returnDate: m.returnDate || '',
        returnTime: m.returnTime || '',
        returnTimezone: sched.timezone,
        enabledBy: m.enabledBy || '',
        enabledAt: m.enabledAt || '',
        scheduleUpdatedBy: m.scheduleUpdatedBy || '',
        scheduleUpdatedAt: m.scheduleUpdatedAt || ''
      }
    });

    try {
      require('./monitoringService').recordEvent({
        level: 'info',
        category: 'maintenance',
        module: 'maintenance-scheduler',
        action: 'auto_reopen',
        actorName: SYSTEM_ACTOR.name,
        actorRole: SYSTEM_ACTOR.role,
        summary: `Maintenance Mode auto-reopened (${sched.timezone})`,
        details: { triggerSource: String(source || 'timer'), scheduledReturnAtIso: sched.returnAtIso }
      });
    } catch (_) {}

    clearMaintenanceTimer();
    return {
      reopened: true,
      enabled: false,
      settings: store.settings,
      reopenedAtIso,
      scheduledReturnAtIso: sched.returnAtIso
    };
  } catch (err) {
    console.error('[maintenanceScheduler] Failed to evaluate scheduled maintenance expiry:', err?.message || err);
    try {
      require('./monitoringService').captureError({
        source: 'backend',
        category: 'maintenance',
        severity: 'critical',
        module: 'maintenance-scheduler',
        errorType: err?.name || 'MaintenanceSchedulerError',
        message: err?.message || 'Failed to evaluate scheduled maintenance expiry',
        stack: err?.stack || ''
      });
    } catch (_) {}
    return { reopened: false, error: err?.message || 'Evaluation error' };
  } finally {
    evaluating = false;
  }
}

function armTimerForTimestamp(targetMs) {
  const scheduleChunk = () => {
    const remaining = targetMs - Date.now();
    if (remaining <= 0) {
      evaluateAndApplyMaintenanceExpiry({ source: 'timer', nowMs: Date.now() });
      return;
    }
    const delay = Math.min(remaining, MAX_TIMEOUT_MS);
    activeTargetMs = targetMs;
    activeTimer = setTimeout(() => {
      activeTimer = null;
      if (Date.now() < targetMs) {
        scheduleChunk();
        return;
      }
      evaluateAndApplyMaintenanceExpiry({ source: 'timer', nowMs: Date.now() });
    }, delay);
    if (typeof activeTimer.unref === 'function') {
      activeTimer.unref();
    }
  };
  scheduleChunk();
}

function rescheduleMaintenanceAutoReopen({ source = 'schedule' } = {}) {
  clearMaintenanceTimer();
  const store = cmsStore.loadStore();
  const m = store.settings?.maintenance || {};
  const nowMs = Date.now();
  const sched = computeScheduledReturnTimestamp(m, nowMs);

  if (!m.enabled || !m.autoDisableAtReturn || !sched.hasExactTime || !Number.isFinite(sched.returnAtMs)) {
    return { scheduled: false, reason: 'not_applicable' };
  }

  if (nowMs >= sched.returnAtMs) {
    const evalRes = evaluateAndApplyMaintenanceExpiry({ source: `${source}_due`, nowMs });
    return {
      scheduled: false,
      triggeredImmediately: Boolean(evalRes?.reopened),
      ...evalRes
    };
  }

  armTimerForTimestamp(sched.returnAtMs);
  return {
    scheduled: true,
    targetMs: sched.returnAtMs,
    targetIso: sched.returnAtIso
  };
}

function getSchedulerStatus() {
  return {
    hasActiveTimer: Boolean(activeTimer),
    activeTargetMs
  };
}

module.exports = {
  SYSTEM_ACTOR,
  clearMaintenanceTimer,
  evaluateAndApplyMaintenanceExpiry,
  rescheduleMaintenanceAutoReopen,
  getSchedulerStatus
};
