/* Dá um Check: recebe os avisos do celular. Não guarda cópia da página, para ela abrir sempre atualizada. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data.json(); } catch (err) { /* aviso sem conteúdo */ }
  const tarefas = [self.registration.showNotification(d.title || "Dá um Check", {
    body: d.body || "Tem novidade esperando você", icon: "icones/icone-192.png", badge: "icones/selo-96.png",
    lang: "pt-BR", tag: d.tag || "posts-novos", renotify: true
  })];
  if (d.total && self.navigator.setAppBadge) tarefas.push(self.navigator.setAppBadge(d.total).catch(() => {}));
  e.waitUntil(Promise.all(tarefas));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(js => {
    const j = js.find(c => c.url.startsWith(self.registration.scope));
    return j ? j.focus() : self.clients.openWindow(self.registration.scope);
  }));
});
