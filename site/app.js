// The installed app: it saves the site to read it without a connection, and says when there is a new version.
// In a normal visit it saves nothing, because the whole site is several megabytes.
{
  const t = {
    en: { saving: 'Saving everything, to read it without a connection…', saved: 'Saved. You can read it without a connection.', fresh: 'There is a new version.', update: 'Update', later: 'Later', ok: 'OK' },
    es: { saving: 'Guardando todo, para leer sin conexión…', saved: 'Listo. Ya puedes leer sin conexión.', fresh: 'Hay una versión nueva.', update: 'Actualizar', later: 'Después', ok: 'Entendido' },
  }[document.documentElement.lang];
  const root = new URL('.', document.currentScript.src).href;
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  // The bar of the phone has the color of the top of the page. In a normal visit the browser chooses it.
  if (installed) {
    const bar = document.createElement('meta');
    bar.name = 'theme-color';
    const color = e => getComputedStyle(e).backgroundColor;
    const paint = () => { bar.content = [document.getElementById('top'), document.body].map(color).find(c => c !== 'rgba(0, 0, 0, 0)'); };
    paint();
    document.head.append(bar);
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paint);
  }

  // One message at a time, at the bottom of the window.
  const note = document.createElement('div');
  note.className = 'app-note';
  note.setAttribute('role', 'status');
  const say = (text = '', ...buttons) => {
    note.replaceChildren();
    if (!text) return;
    const words = document.createElement('p');
    words.textContent = text;
    note.append(words, ...buttons.map(([name, act]) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = name;
      button.onclick = act;
      return button;
    }));
  };

  // "Later" is for this visit. The next time that the app opens, it asks again.
  const LATER = `${root}later`;
  const waits = () => { try { return sessionStorage.getItem(LATER); } catch { return null; } };
  const offer = app => {
    if (waits()) return;
    say(t.fresh, [t.update, () => {
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      app.waiting?.postMessage('use');
    }], [t.later, () => { try { sessionStorage.setItem(LATER, '1'); } catch { /* it asks again on the next page */ } say(); }]);
  };

  let followed;
  const follow = (app, worker) => {
    if (worker === followed) return;
    followed = worker;
    const first = !app.active;
    if (first) say(t.saving);
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && !first) offer(app);
      if (worker.state === 'activated' && first) say(t.saved, [t.ok, () => say()]);
      // It could not download everything. It continues from there with the next page, or when the connection is back.
      if (worker.state === 'redundant' && first) { say(); addEventListener('online', begin, { once: true }); }
    });
  };

  const start = async () => {
    const app = await navigator.serviceWorker.register(`${root}sw.js`, { scope: root, updateViaCache: 'none' });
    if (app.installing) follow(app, app.installing);
    if (app.waiting && app.active) offer(app);
    app.addEventListener('updatefound', () => follow(app, app.installing));
    app.active?.postMessage('fill');
    navigator.storage?.persist?.();
    // A phone can keep the app open for days, so it also looks when the reader comes back.
    const look = () => { if (!document.hidden && navigator.onLine) app.update().catch(() => {}); };
    look();
    document.addEventListener('visibilitychange', look);
    addEventListener('online', look);
  };
  const begin = () => { document.body.append(note); start().catch(() => say()); };

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    if (installed) begin();
    else {
      addEventListener('appinstalled', begin, { once: true });
      // Installed before, and open now in the browser: the saved pages also need the new versions.
      navigator.serviceWorker.getRegistration(root).then(app => { if (app?.scope === root) begin(); }).catch(() => {});
    }
  }
}
