/*
 * Schedi owner PWA service worker.
 * Handles Web Push for upcoming-appointment reminders and opens /login on tap.
 * Booking alerts stay on /firebase-messaging-sw.js with a separate scope.
 */
var PORTAL_URL = 'https://schedi.app/login';
var ICON = '/assets/homescreen-icon.png';

self.addEventListener('install', function (event) {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', function (event) {
  event.waitUntil(self.clients.claim());
});

function payloadFromEvent(event) {
  var data = { title: 'Schedi', body: 'You have an upcoming appointment.', url: PORTAL_URL };
  if (!event || !event.data) return data;
  try {
    var parsed = event.data.json();
    if (parsed && typeof parsed === 'object') {
      if (parsed.title) data.title = String(parsed.title);
      if (parsed.body) data.body = String(parsed.body);
      if (parsed.url) data.url = String(parsed.url);
      if (parsed.icon) data.icon = String(parsed.icon);
    }
  } catch (e) {
    try {
      var text = event.data.text();
      if (text) data.body = String(text);
    } catch (e2) {}
  }
  if (!/^https:\/\/schedi\.app\//.test(data.url) && data.url !== '/login') data.url = PORTAL_URL;
  if (data.url === '/login') data.url = PORTAL_URL;
  return data;
}

self.addEventListener('push', function (event) {
  var payload = payloadFromEvent(event);
  event.waitUntil(self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: payload.icon || ICON,
    badge: ICON,
    tag: 'schedi-owner-reminder',
    renotify: true,
    data: { url: payload.url || PORTAL_URL }
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = PORTAL_URL;
  try {
    var d = event.notification && event.notification.data;
    if (d && d.url && (/^https:\/\/schedi\.app\//.test(d.url) || d.url === '/login')) {
      url = d.url === '/login' ? PORTAL_URL : d.url;
    }
  } catch (e) {}
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (wins) {
    for (var i = 0; i < wins.length; i++) {
      var w = wins[i];
      try {
        var u = new URL(w.url);
        if (u.origin === 'https://schedi.app' && /^\/(login|portal)(\/|$)/.test(u.pathname) && 'focus' in w) {
          return w.focus();
        }
      } catch (e) {}
    }
    return self.clients.openWindow ? self.clients.openWindow(url) : undefined;
  }));
});
