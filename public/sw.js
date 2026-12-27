/* GEEOOH Communications Centre Service Worker (Web Push + Deep-Link Focus Only) */
/* Intentionally does NOT intercept fetch events so dynamic APIs/pages never cache stale content. */

self.addEventListener('install', function (event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', function (event) {
  var payload = {};
  try {
    if (event.data) {
      payload = event.data.json();
    }
  } catch (_) {
    try {
      payload = { title: 'GEEOOH Communications', body: event.data ? event.data.text() : '' };
    } catch (_) {
      payload = {};
    }
  }

  var title = String(payload.title || 'GEEOOH Communications Centre');
  var body = String(payload.body || 'New update in your workspace.');
  var targetUrl = String(payload.url || '/pages/admin/messages');
  var tag = String(payload.tag || ('geeooh_' + (payload.category || 'general') + '_' + Date.now()));

  var options = {
    body: body,
    icon: payload.icon || '/assets/images/favicon-32x32.png',
    badge: payload.badge || '/assets/images/favicon-32x32.png',
    tag: tag,
    renotify: true,
    requireInteraction: payload.category === 'ai_handover' || payload.priority === 'important',
    data: {
      url: targetUrl,
      category: payload.category || 'general',
      conversationId: payload.conversationId || null,
      area: payload.area || null
    }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var data = (event.notification && event.notification.data) || {};
  var rawUrl = String(data.url || '/pages/admin/messages');
  var targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (clientList) {
      var messagesClient = null;
      var adminClient = null;
      for (var i = 0; i < clientList.length; i++) {
        var c = clientList[i];
        try {
          var u = new URL(c.url);
          if (u.origin !== self.location.origin) continue;
          if (/\/pages\/admin\/messages/i.test(u.pathname) || /\/admin\/messages\.html/i.test(u.pathname)) {
            messagesClient = c;
            break;
          }
          if (/\/pages\/admin\//i.test(u.pathname) || /\/admin\//i.test(u.pathname)) {
            adminClient = adminClient || c;
          }
        } catch (_) {}
      }

      var chosen = messagesClient || adminClient;
      if (chosen) {
        return chosen.focus().then(function (focused) {
          var targetClient = focused || chosen;
          if (messagesClient) {
            targetClient.postMessage({
              type: 'geeooh:push-navigate',
              url: targetUrl,
              conversationId: data.conversationId || null,
              area: data.area || null
            });
            return targetClient;
          }
          if (typeof targetClient.navigate === 'function') {
            return targetClient.navigate(targetUrl);
          }
          return self.clients.openWindow(targetUrl);
        }).catch(function () {
          return self.clients.openWindow(targetUrl);
        });
      }

      return self.clients.openWindow(targetUrl);
    })
  );
});
