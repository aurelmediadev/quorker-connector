/*
 * Lo que comparten las partes del plugin en el navegador: armar HTML, hablar con Quorker, la sesión
 * del cliente y las ventanas emergentes. Los ajustes llegan en window.acwcConfig (ACWC_Assets).
 *
 * El navegador le habla directo a la API del coworking (Quorker acepta solo la dirección de este
 * sitio). La sesión es un código que da Quorker al ingresar y que solo abre la cuenta de esa
 * persona: se guarda en este navegador (con "Recordarme", 30 días; si no, hasta cerrarlo).
 */
(function () {
  'use strict';

  var cfg = window.acwcConfig || {};
  var SESSION = 'acwc-cuenta';
  var Q = window.Acwc = { cfg: cfg };

  // --- HTML ------------------------------------------------------------------------------

  Q.el = function (tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'text') node.textContent = attrs[key];
      else if (key === 'hidden' || key === 'disabled' || key === 'checked') node[key] = !!attrs[key];
      else if (attrs[key] !== null && attrs[key] !== undefined) node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  };
  var el = Q.el;

  Q.button = function (cls, text, onClick, attrs) {
    var node = el('button', Object.assign({ type: 'button', class: cls, text: text }, attrs || {}));
    node.addEventListener('click', onClick);
    return node;
  };

  Q.field = function (label, input, help) {
    return el('label', { class: 'acwc-field' }, [el('span', { text: label }), input, help ? el('small', { class: 'acwc-muted', text: help }) : null]);
  };

  Q.replace = function (node, children) { node.replaceChildren.apply(node, children.filter(Boolean)); };

  Q.rows = function (rows, cls) {
    return el('dl', { class: cls || 'acwc-booking__summary' }, rows.filter(Boolean).map(function (r) {
      return el('div', { class: r[2] || null }, [el('dt', { text: r[0] }), el('dd', { text: r[1] })]);
    }));
  };

  // --- Fechas y precios ------------------------------------------------------------------

  // Las fechas "AAAA-MM-DD" son las de la sede: se leen y se escriben en UTC para que la zona
  // horaria de quien mira no las corra de día.
  Q.date = function (ymd) { return new Date(ymd + 'T00:00:00Z'); };
  Q.format = function (ymd, options) { return new Intl.DateTimeFormat('es-AR', Object.assign({ timeZone: 'UTC' }, options)).format(Q.date(ymd)); };
  Q.longDate = function (ymd) { return Q.format(ymd, { weekday: 'long', day: 'numeric', month: 'long' }); };
  Q.hours = function (start, end) { return start.replace(/^0/, '').replace(':00', '') + ' a ' + end.replace(/^0/, '').replace(':00', '') + ' h'; };
  /** Un momento ("2026-12-28 13:00:00" en UTC o ISO), en el día del coworking. */
  Q.day = function (at) {
    if (!at) return '';
    var d = new Date(/T/.test(at) ? at : at.replace(' ', 'T') + 'Z');
    var options = { day: '2-digit', month: '2-digit', year: 'numeric' };
    try { return new Intl.DateTimeFormat('es-AR', Object.assign({ timeZone: cfg.timezone || undefined }, options)).format(d); } catch (e) { return new Intl.DateTimeFormat('es-AR', options).format(d); }
  };
  /** El último día de un período que termina a las 0 h del día siguiente. */
  Q.lastDay = function (at) {
    if (!at) return '';
    return Q.day(new Date(new Date(at.replace(' ', 'T') + 'Z').getTime() - 1000).toISOString());
  };
  Q.duration = function (minutes) {
    var h = Math.floor(Math.abs(minutes) / 60);
    var m = Math.abs(minutes) % 60;
    return (minutes < 0 ? '−' : '') + (h || !m ? h + ' h' : '') + (h && m ? ' ' : '') + (m ? m + ' min' : '');
  };
  Q.money = function (cents, currency) {
    try {
      return new Intl.NumberFormat('es-AR', { style: 'currency', currency: currency || cfg.currency || 'ARS', minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
    } catch (e) {
      return '$ ' + (cents / 100).toLocaleString('es-AR');
    }
  };

  // --- Sesión ----------------------------------------------------------------------------

  function read(store) { try { return JSON.parse(store.getItem(SESSION)); } catch (e) { return null; } }

  Q.session = {
    get: function () {
      try { return read(window.localStorage) || read(window.sessionStorage); } catch (e) { return null; }
    },
    set: function (data, remember) {
      try {
        window.localStorage.removeItem(SESSION);
        window.sessionStorage.removeItem(SESSION);
        (remember ? window.localStorage : window.sessionStorage).setItem(SESSION, JSON.stringify(data));
      } catch (e) { /* Sin almacenamiento, la sesión dura lo que la página. */ Q.memory = data; }
    },
    update: function (extra) {
      var data = Q.session.get();
      if (data) Q.session.set(Object.assign(data, extra), !!read(window.localStorage));
    },
    clear: function () {
      Q.memory = null;
      try { window.localStorage.removeItem(SESSION); window.sessionStorage.removeItem(SESSION); } catch (e) { /* Nada guardado. */ }
    },
  };
  Q.user = function () { return Q.memory || Q.session.get(); };

  /** Avisa a todas las partes de la página que alguien ingresó o salió. */
  Q.sessionChanged = function () { window.dispatchEvent(new CustomEvent('acwc:session')); };
  /** Reservó, pagó o se inscribió: Mi cuenta vuelve a leer (y abre esa pestaña, si se pide). */
  Q.updated = function (tab) { window.dispatchEvent(new CustomEvent('acwc:updated', { detail: tab || null })); };
  // Ingresó o salió en otra pestaña.
  window.addEventListener('storage', function (e) { if (e.key === SESSION) Q.sessionChanged(); });

  // --- Quorker ---------------------------------------------------------------------------

  function send(path, options) {
    options = options || {};
    var headers = { Accept: 'application/json' };
    var user = Q.user();
    var body = options.body;
    if (path.indexOf('client/') === 0 && user) headers.Authorization = 'Bearer ' + user.token;
    if (body !== undefined && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return fetch(cfg.api + '/api/v1/' + path, { method: options.method || (body === undefined ? 'GET' : 'POST'), headers: headers, body: body })
      .catch(function () { throw new Error('No pudimos conectarnos. Revisá tu conexión y probá de nuevo.'); })
      .then(function (res) {
        if (res.status === 401 && user && path.indexOf('client/') === 0) {
          Q.session.clear();
          Q.sessionChanged();
        }
        return res;
      });
  }

  Q.request = function (path, options) {
    return send(path, options).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        if (res.ok) return json;
        var first = json.errors ? [].concat(json.errors[Object.keys(json.errors)[0]])[0] : null;
        var text = first || json.message;
        if (res.status === 429) text = 'Hiciste muchos intentos seguidos. Esperá un minuto y probá de nuevo.';
        if (res.status === 401) text = 'Tu sesión venció. Ingresá de nuevo.';
        if (res.status >= 500 || !text) text = 'Algo no salió bien. Probá de nuevo.';
        var error = new Error(text);
        error.status = res.status;
        error.errors = json.errors || {};
        throw error;
      });
    });
  };
  Q.post = function (path, body) { return Q.request(path, { method: 'POST', body: body || {} }); };

  /** Baja un archivo propio (un comprobante): el link solo no alcanza, hay que mandar la sesión. */
  Q.download = function (path, name) {
    return send(path).then(function (res) {
      if (!res.ok) throw new Error('No se pudo bajar el archivo. Probá de nuevo.');
      return res.blob();
    }).then(function (blob) {
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: name });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    });
  };

  /** Esta página, para volver acá después de pagar o desde un mail. */
  Q.here = function () { return window.location.href.split('#')[0]; };
  Q.param = function (name) { return new URLSearchParams(window.location.search).get(name); };
  Q.dropParams = function (names) {
    var url = new URL(window.location.href);
    names.forEach(function (n) { url.searchParams.delete(n); });
    window.history.replaceState(null, '', url.toString());
  };

  // Un código que llegó en la dirección (#acwc-...) se guarda y se saca enseguida de la barra.
  var hash = window.location.hash;
  Q.arrival = {};
  if (/^#acwc-/.test(hash)) {
    new URLSearchParams(hash.slice(1)).forEach(function (value, key) { Q.arrival[key] = value; });
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }

  // --- Formularios -----------------------------------------------------------------------

  Q.error = function () { return el('p', { class: 'acwc-error', hidden: true, role: 'alert' }); };

  /** Manda un formulario: frena el doble clic y muestra el error donde va. */
  Q.onSubmit = function (form, error, submit, fn) {
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      error.hidden = true;
      submit.disabled = true;
      Promise.resolve().then(fn).then(function () { submit.disabled = false; }, function (err) {
        error.textContent = err.message;
        error.hidden = false;
        submit.disabled = false;
        error.scrollIntoView({ block: 'nearest' });
      });
    });
  };

  /** Un botón que pide confirmar en el lugar antes de hacer algo que no se deshace. */
  Q.confirmButton = function (text, question, yes, fn) {
    var wrap = el('span', { class: 'acwc-confirm' });
    var ask = Q.button('acwc-link', text, function () {
      var go = Q.button('acwc-button acwc-button--danger', yes, function () {
        go.disabled = true;
        Promise.resolve().then(fn).catch(function (err) {
          Q.replace(wrap, [ask, el('span', { class: 'acwc-error', role: 'alert', text: err.message })]);
        });
      });
      Q.replace(wrap, [el('span', { text: question }), go, Q.button('acwc-link', 'No', function () { Q.replace(wrap, [ask]); ask.focus(); })]);
      go.focus();
    });
    wrap.appendChild(ask);
    return wrap;
  };

  // --- Ventana emergente -----------------------------------------------------------------

  var open = null;

  /** Una sola a la vez. Se cierra con la cruz o con Escape (no tocando afuera: se perderían los datos). */
  Q.dialog = function (title, onClose) {
    if (open) open.close();
    var heading = el('h2', { class: 'acwc-dialog__title', text: title });
    var body = el('div', { class: 'acwc-dialog__body' });
    var node = el('dialog', { class: 'acwc-dialog', 'aria-label': title }, [
      el('div', { class: 'acwc-dialog__head' }, [heading, Q.button('acwc-dialog__close', '', function () { node.close(); }, { 'aria-label': 'Cerrar' })]),
      body,
    ]);
    var self = { node: node, body: body, close: function () { node.close(); }, title: function (text) { heading.textContent = text; node.setAttribute('aria-label', text); } };
    node.addEventListener('close', function () {
      if (open === self) open = null;
      node.remove();
      document.documentElement.classList.remove('acwc-dialog-open');
      if (onClose) onClose();
    });
    document.body.appendChild(node);
    document.documentElement.classList.add('acwc-dialog-open');
    node.showModal();
    open = self;
    return self;
  };

  Q.closeDialog = function () { if (open) open.close(); };

  // Volver con "Atrás" desde Mercado Pago puede mostrar la página congelada: se carga de nuevo.
  window.addEventListener('pageshow', function (e) { if (e.persisted) window.location.reload(); });

  Q.ready = function (fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  };
})();
