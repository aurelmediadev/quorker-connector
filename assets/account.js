/*
 * Mi cuenta ([quorker_mi_cuenta]), contratar un plan ([quorker_planes]) y lo que llega de un mail o
 * de Mercado Pago (pagos, entradas, confirmar la cuenta, contraseña nueva). Todo sin salir del sitio.
 *
 * También escucha los clics en los botones de reservar, de planes y de ingresar de toda la página:
 *   ?espacio=… (página Reservar), #acwc-reservar, #acwc-reservar=espacio, #acwc-plan=número,
 *   #acwc-ingresar y #acwc-crear-cuenta.
 */
(function () {
  'use strict';

  var Q = window.Acwc;
  var el = Q.el;
  var button = Q.button;
  var field = Q.field;
  var rows = Q.rows;

  /** Con la aclaración del IVA que configura el coworking en Quorker (o la escrita en los ajustes del plugin). */
  function price(cents, item) {
    var note = (item && item.price_suffix) || Q.cfg.note;
    return Q.money(cents) + (note ? ' ' + note : '');
  }
  function muted(text) { return el('p', { class: 'acwc-muted', text: text }); }
  function list(items) { return el('ul', { class: 'acwc-list' }, items); }
  function lines(texts) { return texts.length ? el('ul', { class: 'acwc-plan__list' }, texts.map(function (t) { return el('li', { text: t }); })) : null; }

  function interval(plan) {
    var n = plan.interval_count || 1;
    var unit = { day: ['día', 'días'], week: ['semana', 'semanas'], month: ['mes', 'meses'], year: ['año', 'años'] }[plan.interval_unit] || ['mes', 'meses'];
    return n === 1 ? 'por ' + unit[0] : 'cada ' + n + ' ' + unit[1];
  }

  /** Va a pagar, o avisa que no hizo falta. */
  function pay(path, body, free) {
    return Q.post(path, Object.assign({ return_url: Q.here() }, body || {})).then(function (r) {
      var url = r.payment ? r.payment.checkout_url : null;
      if (url) {
        window.location.href = url;
        return new Promise(function () { /* Se está yendo a Mercado Pago. */ });
      }
      return free(r);
    });
  }

  // --- Contratar un plan -----------------------------------------------------------------

  Q.plan = function (id) {
    var dialog = Q.dialog('Tu plan');
    Q.replace(dialog.body, [muted('Un momento…')]);
    Q.request('public/plans').then(function (catalog) {
      var plan = catalog.plans.filter(function (p) { return p.id === id; })[0];
      if (!plan) return Q.replace(dialog.body, [el('p', { class: 'acwc-notice', text: 'Ese plan ya no está disponible.' })]);
      dialog.title('Plan ' + plan.name);
      var main = el('div', { class: 'acwc-register' });
      Q.replace(dialog.body, [el('div', { class: 'acwc-purchase' }, [main, el('aside', { class: 'acwc-booking__aside' }, [
        el('h3', { text: plan.name }),
        plan.description ? el('p', { text: plan.description }) : null,
        lines((plan.included_minutes > 0 ? [Q.duration(plan.included_minutes) + ' para reservar'] : []).concat(plan.inclusions || [])),
        rows([
          plan.trial_days > 0 ? ['De prueba', plan.trial_days + ' días'] : null,
          ['Precio', price(plan.price_cents, plan) + ' ' + interval(plan), 'acwc-booking__total'],
        ]),
      ])])]);

      if (!plan.online_signup || (!catalog.can_pay_online && plan.price_cents > 0 && !plan.trial_days)) {
        return Q.replace(main, [el('div', { class: 'acwc-form' }, [
          el('h3', { text: 'Sumate a este plan' }),
          el('p', { text: plan.contact_url ? 'Escribinos y lo dejamos listo: el mensaje ya va con el plan que elegiste.' : 'Comunicate con el coworking para contratarlo.' }),
          plan.contact_url ? el('a', { class: 'acwc-button', href: plan.contact_url, target: '_blank', rel: 'noopener', text: plan.contact_url.indexOf('mailto:') === 0 ? 'Escribir por email' : 'Escribir por WhatsApp' }) : null,
        ])]);
      }

      function confirm() {
        var user = Q.user();
        var coupon = el('input', { name: 'coupon', maxlength: '40', autocomplete: 'off' });
        var terms = el('input', { type: 'checkbox', required: 'required' });
        var error = Q.error();
        var paid = plan.price_cents > 0 && !plan.trial_days;
        var submit = el('button', { type: 'submit', class: 'acwc-button', text: paid ? Q.cfg.pay : 'Empezar' });
        var form = el('form', { class: 'acwc-form' }, [
          el('h3', { text: 'Confirmá tu plan', tabindex: '-1' }),
          el('p', { class: 'acwc-muted', text: 'Queda a nombre de ' + [user.first_name, user.last_name].filter(Boolean).join(' ') + ' (' + user.email + ').' }),
          paid ? field('¿Tenés un cupón? (opcional)', coupon) : null,
          el('label', { class: 'acwc-check' }, [terms, el('span', { text: 'Acepto ' }, [Q.cfg.terms ? el('a', { href: Q.cfg.terms, target: '_blank', rel: 'noopener', text: 'los términos y condiciones' }) : el('span', { text: 'los términos y condiciones' })])]),
          error,
          el('div', { class: 'acwc-actions' }, [submit]),
        ]);
        Q.onSubmit(form, error, submit, function () {
          return pay('client/portal/membership/subscribe', { plan_id: plan.id, coupon: coupon.value.trim() || null }, function () {
            Q.replace(main, [el('div', { class: 'acwc-form' }, [
              el('h3', { text: '¡Listo! Ya tenés tu plan' }),
              el('p', { role: 'status', text: (plan.kind === 'mail' ? 'Te vamos a asignar tu locker y a avisar cuando llegue algo.' : 'Podés empezar a reservar con tus horas.') }),
              el('div', { class: 'acwc-actions' }, [button('acwc-button', 'Reservar', function () { Q.book(); }), el('a', { class: 'acwc-link', href: '#acwc-ingresar', text: 'Ver mi cuenta' })]),
            ])]);
            Q.sessionChanged();
          });
        });
        Q.replace(main, [form]);
        form.querySelector('h3').focus();
      }
      if (Q.user()) confirm();
      else Q.auth(main, { view: 'signup', plan: plan.id, note: 'Ingresá para contratar el plan.', done: confirm });
    }).catch(function (err) { Q.replace(dialog.body, [el('p', { class: 'acwc-error', role: 'alert', text: err.message })]); });
    return dialog;
  };

  // --- Cómo quedó un pago ----------------------------------------------------------------

  Q.payment = function (reference) {
    var dialog = Q.dialog('Tu pago', function () { Q.dropParams(['acwc_pago']); });
    var tries = 0;
    function show(title, text, actions) {
      Q.replace(dialog.body, [el('h3', { text: title }), el('p', { role: 'status', text: text }), el('div', { class: 'acwc-actions' }, actions || [])]);
    }
    function close(text) { return button('acwc-button', text || 'Cerrar', function () { dialog.close(); }); }
    function check() {
      if (!dialog.node.isConnected) return;
      Q.request('client/portal/payments/' + encodeURIComponent(reference)).then(function (p) {
        if (p.status === 'pending') {
          show('Todavía no vemos el pago', 'Si ya pagaste, puede tardar unos minutos y esto se actualiza solo. Si no, podés volver a intentarlo.', [p.checkout_url ? el('a', { class: 'acwc-button', href: p.checkout_url, text: 'Volver a intentar el pago' }) : null]);
          if (tries++ < 24) setTimeout(check, 5000);
          return;
        }
        if (p.status === 'approved' || p.status === 'partially_refunded') {
          show('¡Pago recibido!', p.description + ': ' + Q.money(p.paid_cents, p.currency) + '. Te mandamos el comprobante por email.', [close('Listo')]);
          Q.sessionChanged();
          return;
        }
        show('El pago no se completó', 'No se te cobró nada. Podés intentarlo de nuevo desde tu cuenta.', [close()]);
      }).catch(function (err) {
        if (err.status === 404) return show('No encontramos ese pago', 'Puede ser de otra cuenta. Ingresá con el email con el que pagaste.', [close()]);
        show('No pudimos ver tu pago', err.message, [button('acwc-button', 'Probar de nuevo', check)]);
      });
    }
    if (Q.user()) {
      Q.replace(dialog.body, [muted('Buscando tu pago…')]);
      check();
    } else {
      Q.auth(dialog.body, { focus: false, note: 'Gracias. Si el pago se completó, te mandamos el comprobante por email. Ingresá para ver cómo quedó.', done: check });
    }
  };

  // --- Entradas --------------------------------------------------------------------------

  /** Las entradas de una inscripción, con sus QR. No pide cuenta: el código del link alcanza. */
  Q.tickets = function (root, token, changed) {
    var tries = 0;
    function paint(r) {
      var actions = [
        r.checkout_url ? el('a', { class: 'acwc-button', href: r.checkout_url, text: Q.cfg.pay }) : null,
        r.can_cancel ? Q.confirmButton('Cancelar mi inscripción', '¿Cancelar la inscripción?', 'Sí, cancelar', function () {
          return Q.post('public/registrations/' + token + '/cancel').then(function (fresh) { paint(fresh); if (changed) changed(); });
        }) : null,
      ];
      var note = { pending_payment: 'Falta el pago. Si ya pagaste, puede tardar unos minutos y esto se actualiza solo.', canceled: 'Esta inscripción está cancelada.' }[r.status]
        || (r.status !== 'confirmed' ? r.status_label : 'Mostrá el QR en la entrada, desde el celular o impreso.');
      Q.replace(root, [
        el('h3', { text: r.event.title }),
        el('p', { text: Q.longDate(r.event.date) + ', de ' + Q.hours(r.event.start, r.event.end) + (r.event.location_name || r.event.venue ? ' · ' + (r.event.venue || r.event.location_name) : '') }),
        el('p', { class: 'acwc-notice', role: 'status', text: note }),
        r.tickets.length ? el('div', { class: 'acwc-tickets' }, r.tickets.map(function (t) {
          return el('figure', { class: 'acwc-ticket' }, [
            el('img', { src: t.qr_url, alt: 'QR de la entrada de ' + (t.name || 'invitado'), width: '220', height: '220' }),
            el('figcaption', {}, [el('strong', { text: t.name || '' }), el('span', { text: t.type || '' }), el('span', { class: 'acwc-muted', text: t.code + (t.used ? ' · ya ingresó' : '') })]),
          ]);
        })) : null,
        el('div', { class: 'acwc-actions' }, actions),
      ]);
      if (r.status === 'pending_payment' && tries++ < 24) setTimeout(function () { if (root.isConnected) refresh(); }, 5000);
    }
    function refresh() {
      return Q.request('public/registrations/' + encodeURIComponent(token)).then(paint, function (err) {
        if (!tries) Q.replace(root, [el('p', { class: 'acwc-error', role: 'alert', text: err.status === 404 ? 'No encontramos esa inscripción.' : err.message })]);
      });
    }
    Q.replace(root, [muted('Buscando tus entradas…')]);
    return refresh();
  };
  Q.ticketsDialog = function (token, changed) {
    var dialog = Q.dialog('Tus entradas', function () { Q.dropParams(['acwc_entradas']); });
    Q.tickets(dialog.body, token, changed);
  };

  // --- Mi cuenta -------------------------------------------------------------------------

  // Los mails de Quorker terminan en #bookings, #plan…: abren esa pestaña.
  var SECTIONS = { bookings: 'reservas', plan: 'membresia', hours: 'membresia', payments: 'pagos', events: 'entradas', mail: 'correspondencia', profile: 'datos' };

  Q.account = function (root) {
    var tab = SECTIONS[window.location.hash.slice(1)] || 'resumen';
    var me = null;
    var catalog = null;
    var message = null;
    var panel;
    var turn = 0;

    function load() {
      if (!Q.user()) {
        me = null;
        Q.auth(root, { focus: false, done: function () { /* Se dibuja con el aviso de que ingresó. */ } });
        return;
      }
      var mine = ++turn;
      if (!me) Q.replace(root, [muted('Cargando tu cuenta…')]);
      return Promise.all([Q.request('client/portal/me'), Q.request('client/portal/plans')]).then(function (r) {
        if (mine !== turn) return;
        me = r[0];
        catalog = r[1];
        paint();
      }).catch(function (err) {
        if (mine !== turn || err.status === 401) return;
        Q.replace(root, [el('p', { class: 'acwc-error', role: 'alert', text: err.message }), el('div', { class: 'acwc-actions' }, [button('acwc-link', 'Probar de nuevo', load), button('acwc-link', 'Salir', logout)])]);
      });
    }

    function logout() {
      var end = Q.post('client/auth/logout').catch(function () { /* Igual se olvida acá. */ });
      return end.then(function () { Q.session.clear(); Q.sessionChanged(); });
    }

    /** Algo cambió: vuelve a leer y muestra el aviso arriba. */
    function done(text) { message = text; return load(); }

    var tabs = {
      resumen: ['Resumen', summary],
      reservas: ['Reservas', bookings],
      membresia: ['Membresía', function () { return membership(); }],
      correspondencia: ['Correspondencia', mail],
      entradas: ['Entradas', events],
      pagos: ['Pagos', payments],
      credito: ['Crédito a favor', credits],
      datos: ['Mis datos', profile],
    };

    function paint() {
      var keys = Object.keys(tabs).filter(function (k) { return k === 'correspondencia' ? !!me.mail : k !== 'entradas' || !me.modules || me.modules.events !== false; });
      if (keys.indexOf(tab) === -1) tab = 'resumen';
      panel = el('div', { class: 'acwc-account__panel', role: 'tabpanel', id: 'acwc-panel', tabindex: '-1' });
      var nav = el('div', { class: 'acwc-account__tabs', role: 'tablist', 'aria-label': 'Secciones de mi cuenta' }, keys.map(function (k) {
        return button('acwc-account__tab', tabs[k][0], function () { select(k); }, { role: 'tab', 'data-tab': k, 'aria-controls': 'acwc-panel' });
      }));
      nav.addEventListener('keydown', function (e) {
        var step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        var next = keys[(keys.indexOf(tab) + step + keys.length) % keys.length];
        select(next);
        nav.querySelector('[data-tab=' + next + ']').focus();
      });
      function select(k) {
        tab = k;
        message = null;
        section(nav);
      }
      Q.replace(root, [
        el('div', { class: 'acwc-account__head' }, [
          el('h2', { class: 'acwc-account__hello', text: 'Hola, ' + me.member.first_name }),
          el('div', { class: 'acwc-actions' }, [button('acwc-button', 'Nueva reserva', function () { Q.book(); }), button('acwc-link', 'Salir', logout)]),
        ]),
        nav, panel,
      ]);
      section(nav);
    }

    function section(nav) {
      nav.querySelectorAll('[role=tab]').forEach(function (t) {
        var on = t.dataset.tab === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        t.tabIndex = on ? 0 : -1;
      });
      panel.setAttribute('aria-label', tabs[tab][0]);
      var note = message ? el('p', { class: 'acwc-notice', role: 'status', text: message }) : null;
      var target = panel;
      var key = tab;
      function fill(nodes) { if (target.isConnected && key === tab) Q.replace(target, [note].concat(nodes)); }
      var result = tabs[tab][1]();
      if (Array.isArray(result)) return fill(result);
      fill([muted('Cargando…')]);
      result.then(fill, function (err) { fill([el('p', { class: 'acwc-error', role: 'alert', text: err.message })]); });
    }

    function go(k) { tab = k; message = null; paint(); }

    function block(title, nodes) { return el('section', { class: 'acwc-account__block' }, [title ? el('h3', { text: title }) : null].concat(nodes)); }

    // --- Secciones ---

    function hoursLeft(ms) {
      if (ms.buckets.length > 1) return ms.buckets.map(function (b) { return b.name + ': ' + (b.unlimited ? 'ilimitado' : Q.duration(b.balance_minutes || 0)); }).join(' · ');
      if (ms.buckets.length && ms.buckets[0].unlimited) return 'Ilimitadas';
      return Q.duration(ms.balance_minutes || 0) + (ms.included_minutes ? ' de ' + Q.duration(ms.included_minutes) : '');
    }

    function summary() {
      var ms = me.membership;
      var next = me.upcoming.slice(0, 3);
      var waiting = me.mail ? me.mail.items.filter(function (i) { return !i.delivered_at; }).length : 0;
      return [
        waiting ? el('div', { class: 'acwc-notice' }, [el('p', { text: 'Tenés correspondencia para retirar (' + waiting + ').' }), button('acwc-link', 'Ver', function () { go('correspondencia'); })]) : null,
        block('Próximas reservas', next.length ? [list(next.map(bookingItem)), button('acwc-link', 'Ver todas', function () { go('reservas'); })] : [muted('No tenés reservas por venir.')]),
        ms ? block('Tu membresía', [rows([
          ['Plan', ms.plan_name], ['Estado', ms.status_label], ['Horas que te quedan', hoursLeft(ms)],
          ms.period_ends_at ? ['Hasta', Q.lastDay(ms.period_ends_at)] : null,
        ]), button('acwc-link', 'Ver mi membresía', function () { go('membresia'); })])
          : catalog.plans.length ? block('Tu membresía', [muted('Todavía no tenés un plan.'), button('acwc-link', 'Ver los planes', function () { go('membresia'); })]) : null,
      ].concat(me.companies.filter(function (c) { return c.membership; }).map(function (c) {
        return block(c.company_name, [rows([['Plan', c.membership.plan_name], ['Horas que quedan', hoursLeft(c.membership)]])]);
      }));
    }

    function bookingItem(b) {
      var future = new Date(b.starts_at.replace(' ', 'T') + 'Z') > new Date();
      var alive = ['pending_payment', 'pending_approval', 'confirmed'].indexOf(b.status) !== -1;
      return el('li', { class: 'acwc-item', 'data-status': b.status }, [
        el('div', {}, [
          el('strong', { text: b.space_name }),
          el('span', { text: Q.longDate(b.date) + ', de ' + Q.hours(b.start, b.end) }),
          el('span', { class: 'acwc-muted', text: b.location_name + (b.price_cents ? ' · ' + price(b.price_cents) : '') + (b.balance_cents && alive ? ' · saldo en el coworking: ' + price(b.balance_cents) : '') }),
        ]),
        el('span', { class: 'acwc-badge', text: b.status_label }),
        future && alive ? el('div', { class: 'acwc-actions' }, [
          b.status === 'pending_payment' ? action('acwc-button', 'Pagar', function () { return pay('client/portal/bookings/' + b.id + '/pay', {}, function () { return done('La reserva ya está paga.'); }); }) : null,
          b.status === 'confirmed' ? action('acwc-link', 'Agregar a mi calendario', function () { return Q.download('client/portal/bookings/' + b.id + '/ics', 'reserva.ics'); }) : null,
          Q.confirmButton('Cancelar', '¿Cancelar esta reserva?', 'Sí, cancelar', function () {
            return Q.post('client/portal/bookings/' + b.id + '/cancel').then(function (r) { return done(r.hours_refunded ? 'Cancelamos la reserva y te devolvimos las horas.' : 'Cancelamos la reserva.'); });
          }),
        ]) : null,
      ]);
    }

    /** Un botón que hace algo y, si falla, lo dice al lado. */
    function action(cls, text, fn) {
      var error = el('span', { class: 'acwc-error', hidden: true, role: 'alert' });
      var b = button(cls, text, function () {
        b.disabled = true;
        error.hidden = true;
        Promise.resolve().then(fn).catch(function (err) { error.textContent = err.message; error.hidden = false; }).then(function () { b.disabled = false; });
      });
      return el('span', { class: 'acwc-action' }, [b, error]);
    }

    function bookings() {
      return Promise.all([Q.request('client/portal/bookings'), Q.request('client/portal/bookings?scope=past')]).then(function (r) {
        return [
          block('Por venir', [r[0].length ? list(r[0].map(bookingItem)) : muted('No tenés reservas por venir.')]),
          r[1].length ? block('Anteriores', [list(r[1].map(bookingItem))]) : null,
        ];
      });
    }

    function planLines(p) {
      var out = (p.allowances || []).map(function (a) { return a.name + ': ' + (a.unlimited ? 'ilimitado' : Q.duration(a.minutes || 0)) + (a.windows_label ? ' (' + a.windows_label + ')' : ''); });
      if (!out.length && p.included_minutes > 0) out.push(Q.duration(p.included_minutes) + ' para reservar');
      return out.concat((p.inclusions || []).map(function (i) { return i.text; }));
    }

    function planCard(p, footer) {
      return el('article', { class: 'acwc-card acwc-plan' }, [el('div', { class: 'acwc-card__body' }, [
        el('h3', { class: 'acwc-card__title', text: p.name }),
        el('p', { class: 'acwc-plan__price' }, [el('strong', { text: price(p.price_cents, p) }), el('span', { class: 'acwc-muted', text: ' ' + interval(p) })]),
        p.description ? el('p', { text: p.description }) : null,
        lines(planLines(p)), footer,
      ])]);
    }

    /** Su domicilio de correspondencia: el locker, lo que llegó y su plan (una membresía aparte). */
    function mail() {
      var box = me.mail;
      function item(i) { return i.kind_label + (i.sender ? ' de ' + i.sender : ''); }
      var waiting = box.items.filter(function (i) { return !i.delivered_at; });
      var delivered = box.items.filter(function (i) { return i.delivered_at; });
      return [block('Para retirar', [
        box.locker ? el('p', { text: 'Tu locker es el ' + box.locker.code + ', en ' + [box.locker.location, box.locker.address].filter(Boolean).join(', ') + '.' }) : null,
        waiting.length ? list(waiting.map(function (i) {
          return el('li', { class: 'acwc-item' }, [el('div', {}, [el('strong', { text: item(i) }), el('span', { class: 'acwc-muted', text: 'Llegó el ' + Q.day(i.received_at) })])]);
        })) : muted('No tenés nada para retirar. Cuando llegue algo, te avisamos por email.'),
        delivered.length ? el('details', {}, [el('summary', { text: 'Lo que ya retiraste' }), lines(delivered.map(function (i) { return item(i) + ' · ' + Q.day(i.delivered_at); }))]) : null,
      ])].concat(membership('mail'));
    }

    /** Sin line, la membresía; con 'mail', el domicilio de correspondencia (los mismos pedidos). */
    function membership(line) {
      var ms = line ? me.mail : me.membership;
      var extra = line ? { line: line } : {};
      function body(data) { return Object.assign({}, data, extra); }
      var plans = catalog.plans.filter(function (p) { return ms ? (p.kind === 'mail') === !!line : p.kind !== 'mail' || !me.mail; });
      if (!ms) {
        if (!plans.length) return [muted('Consultá en el coworking por los planes disponibles.')];
        return [block('Elegí tu plan', [el('div', { class: 'acwc-cards' }, plans.map(function (p) {
          return planCard(p, el('div', { class: 'acwc-actions' }, [button('acwc-button', Q.cfg.planLabel, function () { Q.plan(p.id); })]));
        }))])];
      }
      var auto = ms.auto_renewal || {};
      var pending = ms.pending_period;
      var usable = ['active', 'past_due'].indexOf(ms.status) !== -1;
      var out = [block('Tu plan', [
        rows([
          ['Plan', ms.plan_name], ['Estado', ms.status_label], !line || ms.included_minutes ? ['Horas que te quedan', hoursLeft(ms)] : null,
          ms.period_ends_at ? ['Período hasta', Q.lastDay(ms.period_ends_at)] : null,
          ms.paused_until ? ['En pausa hasta', Q.day(ms.paused_until)] : null,
          ms.next_plan_name ? ['Próximo plan', ms.next_plan_name] : null,
        ]),
        lines((ms.inclusions || []).map(function (i) { return i.text; })),
        pending && pending.amount_cents > 0 ? el('div', { class: 'acwc-notice' }, [
          el('p', { text: 'Tenés un período por pagar: ' + price(pending.amount_cents) + '.' }),
          catalog.can_pay_online ? action('acwc-button', Q.cfg.pay, function () { return pay('client/portal/membership/periods/' + pending.id + '/pay', extra, function () { return done('El período ya está pago.'); }); }) : muted('Pagalo en el coworking.'),
        ]) : null,
      ].concat((ms.installments || []).map(function (i) {
        return el('div', { class: 'acwc-notice' }, [
          el('p', { text: 'Cuota ' + i.seq + ': ' + price(i.amount_cents) + (i.overdue ? ' (vencida)' : ', vence el ' + Q.format(i.due_on.slice(0, 10), { day: 'numeric', month: 'long' })) }),
          catalog.can_pay_online ? action('acwc-button', 'Pagar la cuota', function () { return pay('client/portal/membership/installments/' + i.id + '/pay', extra, function () { return done('La cuota ya está paga.'); }); }) : null,
        ]);
      })))];

      if (auto.offered) {
        out.push(block('Débito automático', auto.status === 'authorized' ? [
          el('p', { text: 'Tu plan se paga solo con tu tarjeta' + (auto.next_payment_at ? '. Próximo cobro: ' + Q.day(auto.next_payment_at) : '') + '.' }),
          Q.confirmButton('Desactivar', 'Vas a pagar cada período a mano. ¿Desactivar?', 'Sí, desactivar', function () {
            return Q.request('client/portal/membership/auto-renewal' + (line ? '?line=mail' : ''), { method: 'DELETE' }).then(function () { return done('Desactivamos el débito automático.'); });
          }),
        ] : [
          muted('Cargá tu tarjeta en Mercado Pago y no te preocupes por renovar.'),
          action('acwc-link', 'Activar el débito automático', function () {
            return Q.post('client/portal/membership/auto-renewal', body({ return_url: Q.here() })).then(function (r) { if (r.init_point) window.location.href = r.init_point; else return done('Listo.'); });
          }),
        ]));
      }

      if (!line && catalog.can_pay_online && catalog.packs_online && ms.status === 'active' && catalog.packs.length) {
        out.push(block('Sumá horas', [list(catalog.packs.map(function (p) {
          return el('li', { class: 'acwc-item' }, [el('div', {}, [el('strong', { text: p.name }), el('span', { class: 'acwc-muted', text: Q.duration(p.minutes) + ' · ' + price(p.price_cents, p) })]),
            el('div', { class: 'acwc-actions' }, [action('acwc-button', 'Comprar', function () { return pay('client/portal/membership/packs', { pack_id: p.id }, function () { return done('Sumamos las horas a tu cuenta.'); }); })])]);
        }))]));
      }

      var others = plans.filter(function (p) { return p.id !== ms.plan_id; });
      if (catalog.plan_change_online && usable && !ms.cancel_at_period_end && others.length) {
        out.push(el('details', { class: 'acwc-account__block' }, [el('summary', { text: 'Cambiar de plan' }), el('div', { class: 'acwc-cards' }, others.map(function (p) { return planCard(p, change(p, line)); }))]));
      }

      if (!line) out.push(el('details', { class: 'acwc-account__block' }, [el('summary', { text: 'Movimientos de tus horas' }), ledger()]));

      if (ms.cancel_at_period_end) {
        out.push(block('', [el('p', { text: 'Tu membresía termina el ' + Q.lastDay(ms.period_ends_at) + ' y no se renueva.' }), action('acwc-link', 'Seguir con mi plan', function () {
          return Q.post('client/portal/membership/undo-cancel', extra).then(function () { return done('Listo: tu plan sigue como siempre.'); });
        })]));
      } else if (usable) {
        out.push(block('', [Q.confirmButton('Dar de baja mi plan', 'Lo usás hasta el ' + Q.lastDay(ms.period_ends_at) + ' y después no se renueva. ¿Dar de baja?', 'Sí, dar de baja', function () {
          return Q.post('client/portal/membership/cancel', extra).then(function () { return done('Registramos la baja. Podés usar tu plan hasta que termine el período.'); });
        })]));
      }
      return out;
    }

    /** Primero cuánto sale y desde cuándo; después se confirma. */
    function change(p, line) {
      var box = el('div', { class: 'acwc-actions' });
      Q.replace(box, [action('acwc-button', 'Cambiar a este plan', function () {
        return Q.request('client/portal/membership/plan-change?plan_id=' + p.id + (line ? '&line=mail' : '')).then(function (q) {
          var now = q.mode === 'immediate';
          Q.replace(box, [
            el('p', { text: !now ? 'El cambio se aplica en la próxima renovación.' : q.amount_cents > 0 ? 'Pagás hoy la diferencia: ' + price(q.amount_cents) + '.' : 'El cambio se aplica ahora, sin costo.' }),
            now && q.amount_cents > 0 && !q.can_pay_online ? muted('Pedilo en el coworking.') : action('acwc-button', now && q.amount_cents > 0 ? Q.cfg.pay : 'Confirmar el cambio', function () {
              return pay('client/portal/membership/plan-change', line ? { plan_id: p.id, line: line } : { plan_id: p.id }, function (r) { return done(r.mode === 'next_renewal' ? 'Listo: el cambio se aplica en la próxima renovación.' : 'Listo: ya tenés el plan ' + p.name + '.'); });
            }),
          ]);
        });
      })]);
      return box;
    }

    function ledger() {
      var box = el('div', {}, [muted('Cargando…')]);
      Q.request('client/portal/ledger').then(function (groups) {
        var entries = groups.reduce(function (all, g) { return all.concat(g.entries.map(function (e) { return [groups.length > 1 ? g.label : '', e]; })); }, []);
        Q.replace(box, [entries.length ? el('table', { class: 'acw-rates' }, [el('tbody', {}, entries.map(function (x) {
          var e = x[1];
          return el('tr', {}, [el('td', { text: Q.day(e.created_at) }), el('td', { text: [x[0], e.label, e.space_name, e.pack_name].filter(Boolean).join(' · ') }), el('td', { text: (e.minutes > 0 ? '+' : '') + Q.duration(e.minutes) })]);
        }))]) : muted('Todavía no hay movimientos.')]);
      }).catch(function (err) { Q.replace(box, [el('p', { class: 'acwc-error', text: err.message })]); });
      return box;
    }

    function events() {
      return Promise.all([Q.request('client/portal/event-registrations'), Q.request('client/portal/events')]).then(function (r) {
        var taken = {};
        r[0].forEach(function (x) { if (x.status !== 'canceled') taken[x.event.slug] = true; });
        var open = r[1].filter(function (e) { return !taken[e.slug]; });
        return [
          block('Tus entradas', [r[0].length ? list(r[0].map(function (x) {
            return el('li', { class: 'acwc-item', 'data-status': x.status }, [
              el('div', {}, [el('strong', { text: x.event.title }), el('span', { text: Q.longDate(x.event.date) + ', ' + x.event.start.replace(/^0/, '') + ' h' }), el('span', { class: 'acwc-muted', text: x.tickets === 1 ? '1 entrada' : x.tickets + ' entradas' })]),
              el('span', { class: 'acwc-badge', text: x.status_label }),
              x.status !== 'canceled' ? el('div', { class: 'acwc-actions' }, [button('acwc-button', x.status === 'confirmed' ? 'Ver mis entradas' : 'Ver o pagar', function () { Q.ticketsDialog(x.token, load); })]) : null,
            ]);
          })) : muted('Todavía no te inscribiste a ningún evento.')]),
          open.length ? block('Próximos eventos', [list(open.map(function (e) {
            return el('li', { class: 'acwc-item' }, [el('div', {}, [el('strong', { text: e.title }), el('span', { text: Q.longDate(e.date) + ', ' + e.start.replace(/^0/, '') + ' h' })]),
              el('div', { class: 'acwc-actions' }, [button('acwc-link', 'Inscribirme', function () { Q.register(e.slug, load); })])]);
          }))]) : null,
        ];
      });
    }

    function payments() {
      var labels = { pending: 'Pendiente', approved: 'Pagado', refunded: 'Devuelto', partially_refunded: 'Devuelto en parte', canceled: 'Cancelado', expired: 'Vencido', rejected: 'Rechazado' };
      return Q.request('client/portal/payments').then(function (r) {
        // Los links que nunca se pagaron no le dicen nada.
        var shown = r.data.filter(function (p) { return p.paid_at || (p.status === 'pending' && p.checkout_url); });
        return [block('Tus pagos', [shown.length ? list(shown.map(function (p) {
          return el('li', { class: 'acwc-item', 'data-status': p.status }, [
            el('div', {}, [el('strong', { text: p.description }), el('span', { text: Q.money(p.paid_at ? p.paid_cents : p.amount_cents, p.currency) }), el('span', { class: 'acwc-muted', text: Q.day(p.paid_at || p.created_at) })]),
            el('span', { class: 'acwc-badge', text: labels[p.status] || p.status }),
            el('div', { class: 'acwc-actions' }, [
              p.checkout_url ? el('a', { class: 'acwc-button', href: p.checkout_url, text: 'Pagar' }) : null,
              p.receipt_number ? action('acwc-link', 'Bajar el comprobante', function () { return Q.download('client/portal/payments/' + p.reference + '/receipt', 'comprobante-' + p.receipt_number + '.pdf'); }) : null,
            ]),
          ]);
        })) : muted('Todavía no hay pagos.')])];
      });
    }

    function credits() {
      return Q.request('client/portal/credits').then(function (r) {
        return [block('Tu crédito a favor', r.data.length ? [
          muted('Para usarlo, escribí el código en "¿Tenés un cupón?" al reservar o al contratar un plan.'),
          list(r.data.map(function (c) {
            return el('li', { class: 'acwc-item' }, [el('div', {}, [el('strong', { text: Q.money(c.remaining_cents) }), c.description ? el('span', { text: c.description }) : null, el('span', { class: 'acwc-muted', text: 'Código ' + c.code + (c.valid_until ? ' · vence el ' + Q.day(c.valid_until) : '') })])]);
          })),
        ] : [muted('No tenés crédito a favor. Si cancelás una reserva paga a tiempo, lo vas a ver acá.')])];
      });
    }

    function profile() {
      var m = me.member;
      var first = el('input', { name: 'first_name', required: 'required', maxlength: '100', autocomplete: 'given-name', value: m.first_name });
      var last = el('input', { name: 'last_name', maxlength: '100', autocomplete: 'family-name', value: m.last_name || '' });
      var phone = el('input', { name: 'phone', type: 'tel', maxlength: '50', autocomplete: 'tel', value: m.phone || '' });
      var error = Q.error();
      var submit = el('button', { type: 'submit', class: 'acwc-button', text: 'Guardar' });
      var form = el('form', { class: 'acwc-form' }, [
        el('div', { class: 'acwc-grid' }, [field('Nombre', first), field('Apellido', last), field('WhatsApp', phone)]),
        muted('Email: ' + m.email + '. Para cambiarlo, escribile al coworking.'), error, el('div', { class: 'acwc-actions' }, [submit]),
      ]);
      Q.onSubmit(form, error, submit, function () {
        return Q.request('client/portal/me', { method: 'PUT', body: { first_name: first.value, last_name: last.value, phone: phone.value } }).then(function () {
          Q.session.update({ first_name: first.value, last_name: last.value, phone: phone.value });
          return done('Guardamos tus datos.');
        });
      });

      var current = el('input', { type: 'password', required: 'required', maxlength: '191', autocomplete: 'current-password' });
      var next = el('input', { type: 'password', required: 'required', minlength: '10', maxlength: '191', autocomplete: 'new-password' });
      var error2 = Q.error();
      var submit2 = el('button', { type: 'submit', class: 'acwc-button', text: 'Cambiar la contraseña' });
      var form2 = el('form', { class: 'acwc-form' }, [
        el('div', { class: 'acwc-grid' }, [field('Contraseña actual', current), field('Contraseña nueva', next, 'Mínimo 10 caracteres.')]),
        error2, el('div', { class: 'acwc-actions' }, [submit2]),
      ]);
      Q.onSubmit(form2, error2, submit2, function () {
        return Q.post('client/auth/password', { current: current.value, password: next.value, remember: true }).then(function (r) {
          var user = Q.user();
          Q.session.set(Object.assign({}, user, { token: r.token }), true);
          return done('Cambiaste tu contraseña. Cerramos tu sesión en los otros dispositivos.');
        });
      });
      return [block('Tus datos', [form]), block('Contraseña', [form2])];
    }

    function changed() {
      if (!root.isConnected) return window.removeEventListener('acwc:session', changed);
      load();
    }
    window.addEventListener('acwc:session', changed);
    window.addEventListener('acwc:updated', function (e) {
      if (!root.isConnected) return;
      if (e.detail) { tab = e.detail; message = null; }
      load();
    });
    window.addEventListener('hashchange', function () {
      var k = SECTIONS[window.location.hash.slice(1)];
      if (k && me && root.isConnected) go(k);
    });
    load();
    if (window.location.hash === '#book') Q.book();
  };

  // --- Botones de toda la página y lo que llega en la dirección ----------------------------

  /** Qué abre un link, o null si es un link común. */
  function target(a) {
    var href = a.getAttribute('href') || '';
    var at = href.indexOf('#acwc-');
    if (at !== -1) {
      var out = {};
      new URLSearchParams(href.slice(at + 1)).forEach(function (v, k) { out[k] = v; });
      return out;
    }
    if (Q.cfg.booking && a.href.indexOf('espacio=') !== -1) {
      var url = new URL(a.href);
      if (url.origin + url.pathname === Q.cfg.booking.split('?')[0]) return { 'acwc-reservar': url.searchParams.get('espacio') || '' };
    }
    return null;
  }

  function perform(what) {
    if ('acwc-reservar' in what) Q.book({ espacio: what['acwc-reservar'] || '' });
    else if (what['acwc-plan']) Q.plan(Number(what['acwc-plan']));
    else if ('acwc-ingresar' in what || 'acwc-crear-cuenta' in what) {
      if (Q.user()) {
        var tab = what['acwc-ingresar'];
        var inline = document.querySelector('.acwc-account');
        if (inline) {
          Q.closeDialog();
          Q.updated(tab);
          inline.scrollIntoView();
        } else if (Q.cfg.account) window.location.href = Q.cfg.account + (tab === 'reservas' ? '#bookings' : '');
        else Q.account(Q.dialog('Mi cuenta').body);
      } else Q.authDialog({ view: 'acwc-crear-cuenta' in what ? 'signup' : 'login' });
    } else if (what['acwc-clave']) Q.authDialog({ view: 'reset', token: what['acwc-clave'], email: what.email || '' });
    else if (what['acwc-confirmar']) {
      Q.authDialog({ view: 'confirm', token: what['acwc-confirmar'], done: what.plan ? function () { Q.plan(Number(what.plan)); } : null });
    } else return false;
    return true;
  }

  // Antes que el tema y Elementor, que tomarían "#acwc-…" como un ancla de la página.
  window.addEventListener('click', function (e) {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    var a = e.target.closest && e.target.closest('a[href]');
    var what = a && target(a);
    if (!what) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    perform(what);
  }, true);

  Q.ready(function () {
    var roots = document.querySelectorAll('.acwc-account');
    roots.forEach(function (root) { Q.account(root); });
    if (Object.keys(Q.arrival).length) perform(Q.arrival);
    else if (Q.param('acwc_pago')) Q.payment(Q.param('acwc_pago'));
    else if (Q.param('acwc_entradas')) Q.ticketsDialog(Q.param('acwc_entradas'));
  });
})();
