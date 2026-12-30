/*
 * Calendario de reserva de Quorker ([quorker_reserva] y la ventana de los botones Reservar): elegir
 * espacio y horario, dejar los datos y pagar con Mercado Pago. Lee los turnos en vivo y manda la
 * reserva directo a Quorker, que retiene el horario mientras se paga. Al volver, la dirección trae
 * ?acwc_reserva=código y se muestra cómo quedó. Quien ingresó a su cuenta no repite sus datos y
 * puede usar las horas de su membresía.
 */
(function () {
  'use strict';

  var Q = window.Acwc;
  var STORE = 'acwc-reserva';
  var PARAMS = ['acwc_reserva', 'espacio', 'dia', 'hora', 'dur'];
  var el = Q.el;
  var button = Q.button;
  var field = Q.field;
  var date = Q.date;
  var format = Q.format;
  var longDate = Q.longDate;
  var hours = Q.hours;

  function addMonths(month, n) {
    var d = date(month + '-01');
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 7);
  }

  function load() {
    try { return JSON.parse(sessionStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
  }
  function save(data) {
    try {
      if (data) sessionStorage.setItem(STORE, JSON.stringify(data));
      else sessionStorage.removeItem(STORE);
    } catch (e) { /* Sin almacenamiento, sigue sin recordar. */ }
  }

  /**
   * "preset" es la ventana emergente: { espacio, dia, hora, dur, token, dialog }. Sin él, es el
   * calendario de una página y lo elegido puede venir en la dirección.
   */
  function mount(root, preset) {
    var cfg = root.dataset;
    var single = cfg.single === '1';
    var fallback = root.querySelector('.acwc-booking__fallback');
    var live = el('p', { class: 'acwc-booking__live', 'aria-live': 'polite' });
    var stored = single ? {} : load();
    var info = null;
    var spaces = [];
    var person = stored.person || {};
    var cache = {};
    var timer = null;
    var pick = { space: null, minutes: 0, month: '', day: '', slot: null };

    function param(name) { return preset ? preset[name === 'acwc_reserva' ? 'token' : name] : Q.param(name); }

    /** Con la cuenta abierta, los horarios y la reserva son los de esa persona. */
    function scoped(path, body) {
      if (!Q.user()) return request(path, body);
      return Q.request('client/' + path, body === undefined ? {} : { method: 'POST', body: body });
    }
    function request(path, body) {
      return Q.request('public/' + path, body === undefined ? {} : { method: 'POST', body: body });
    }

    function money(cents, plain) {
      // "+ IVA" o "IVA incluido", según lo que configuró el coworking en Quorker.
      var note = info.price_suffix || Q.cfg.note;
      return Q.money(cents, info.currency) + (note && !plain ? ' ' + note : '');
    }

    function show(step, nodes) {
      clearTimeout(timer);
      live.textContent = '';
      root.dataset.paso = String(step);
      root.replaceChildren.apply(root, nodes.concat([live]).filter(Boolean));
    }

    function say(text) { live.textContent = text; }

    function duration() {
      return pick.space.durations.filter(function (d) { return d.minutes === pick.minutes; })[0];
    }

    function summary(rows) { return Q.rows(rows); }

    /** El WhatsApp o el email del coworking, con lo elegido ya escrito. */
    function contactUrl() {
      var url = pick.space.contact_url;
      if (!url || !pick.slot) return url;
      var text = 'Hola, quiero reservar ' + pick.space.name + ' el ' + longDate(pick.day) + ', de ' + hours(pick.slot.start, pick.slot.end) + '.';
      return url.replace(/([?&](?:text|body)=)[^&]*/, function (all, key) { return key + encodeURIComponent(text); });
    }

    function contact(text, cls) {
      return pick.space.contact_url ? el('a', { class: cls || null, href: contactUrl(), target: '_blank', rel: 'noopener', text: text }) : null;
    }

    function choose(slug, minutes) {
      pick.space = spaces.filter(function (s) { return s.slug === slug; })[0] || spaces[0];
      pick.minutes = pick.space.durations.some(function (d) { return d.minutes === minutes; }) ? minutes : pick.space.durations[0].minutes;
      if (pick.month < pick.space.today.slice(0, 7) || pick.month > pick.space.last_month) pick.month = pick.space.today.slice(0, 7);
    }

    function days(fresh) {
      var key = [pick.space.slug, pick.month, pick.minutes].join('|');
      if (fresh || !cache[key] || Date.now() - cache[key].at > 60000) {
        cache[key] = { at: Date.now(), promise: scoped('booking/spaces/' + encodeURIComponent(pick.space.slug) + '/availability?month=' + pick.month + '&minutes=' + pick.minutes).then(function (r) { return r.days; }) };
        cache[key].promise.catch(function () { delete cache[key]; });
      }
      return cache[key].promise;
    }

    // --- Paso 1: espacio y horario ---------------------------------------------------------

    function calendar(notice, wanted, autoAdvance) {
      var month = el('span', { class: 'acwc-booking__month' });
      var prev = button('acwc-booking__prev', '', function () { move(-1); }, { 'aria-label': 'Mes anterior' });
      var next = button('acwc-booking__next', '', function () { move(1); }, { 'aria-label': 'Mes siguiente' });
      var grid = el('div', { class: 'acwc-booking__grid' });
      var slots = el('div', { class: 'acwc-booking__slots' });
      var side = el('div', { class: 'acwc-booking__summary-wrap' });
      var go = button('acwc-button acwc-booking__continue', Q.cfg.continue, advance, { disabled: true });
      var hint = el('p', { class: 'acwc-muted' });
      var spaceSelect = el('select', {}, spaces.map(function (s) {
        return el('option', { value: s.slug, text: s.name + ' · ' + (s.seats ? s.seats + (s.seats === 1 ? ' puesto' : ' puestos') : s.capacity === 1 ? '1 persona' : 'hasta ' + s.capacity + ' personas') });
      }));
      var minutesSelect = el('select');
      var turn = 0;
      var deposit = null;

      function move(n) {
        pick.month = addMonths(pick.month, n);
        pick.day = '';
        pick.slot = null;
        refresh();
      }

      function fillDurations() {
        minutesSelect.replaceChildren.apply(minutesSelect, pick.space.durations.map(function (d) {
          return el('option', { value: String(d.minutes), text: d.label + (d.price_cents === null ? '' : ' · ' + money(d.price_cents)) });
        }));
        minutesSelect.value = String(pick.minutes);
        spaceSelect.value = pick.space.slug;
        hint.textContent = { deposit: 'Confirmás con una seña online. ', choice: 'Confirmás con una seña o pagando el total online. ', full: 'Se paga online. ' }[pick.space.online_payment] || 'Se paga en el coworking. ';
        if (!pick.space.payable) hint.textContent = '';
        hint.textContent += pick.space.cancellation;
      }

      /** Lo que se paga hoy (o las horas que se usan) para el horario elegido. */
      function today() {
        var slot = pick.slot;
        deposit = null;
        if (!slot) return;
        quote('deposit').then(function (q) {
          if (slot !== pick.slot || q.error) return;
          deposit = q.source !== 'paid' && q.sources.length ? ['Con tus horas', Q.duration(q.covered_minutes)]
            : q.online_payment === 'none' || !q.deposit_cents || q.deposit_cents >= q.total_cents ? null : ['Seña para confirmar', money(q.deposit_cents)];
          paintSummary();
        }).catch(function () { /* Es un dato de más: se ve en el paso siguiente. */ });
      }

      function paintSummary() {
        side.replaceChildren(summary([
          ['Espacio', pick.space.name],
          ['Día', pick.day ? longDate(pick.day) : 'Elegí un día'],
          ['Horario', pick.slot ? hours(pick.slot.start, pick.slot.end) : 'Elegí un horario'],
          duration().price_cents === null ? null : ['Valor', money(duration().price_cents)],
          deposit && pick.slot ? deposit : null,
        ]));
        go.disabled = !pick.slot;
      }

      function press(parent, node) {
        parent.querySelectorAll('[aria-pressed=true]').forEach(function (b) { b.setAttribute('aria-pressed', 'false'); });
        if (node) node.setAttribute('aria-pressed', 'true');
      }

      function paintSlots(list) {
        if (!pick.day) {
          slots.replaceChildren(el('p', { class: 'acwc-muted', text: 'Elegí un día para ver los horarios.' }));
          return;
        }
        var free = list.filter(function (s) { return s.free; }).length;
        var nodes = list.map(function (s) {
          return button('acwc-slot', s.start, function (e) {
            pick.slot = s;
            press(slots, e.currentTarget);
            deposit = null;
            paintSummary();
            today();
            // En el celular el resumen queda abajo: acerca el botón para seguir.
            go.scrollIntoView({ block: 'nearest' });
            say('Elegiste ' + longDate(pick.day) + ', de ' + hours(s.start, s.end) + '.');
          }, {
            disabled: !s.free,
            'aria-pressed': pick.slot && pick.slot.start === s.start ? 'true' : 'false',
            'aria-label': longDate(pick.day) + ', de ' + hours(s.start, s.end) + (s.free ? '' : ', ocupado'),
          });
        });
        if (free === 0) {
          var link = contact('Escribinos');
          var empty = el('p', { class: 'acwc-muted', text: Q.cfg.empty + (link ? ' ' : '') }, [link]);
          if (link) empty.appendChild(document.createTextNode('.'));
          nodes.push(empty);
        }
        slots.replaceChildren.apply(slots, nodes);
      }

      function paintGrid(data) {
        var first = pick.month + '-01';
        var nodes = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'].map(function (d) { return el('span', { class: 'acwc-booking__dow', text: d }); });
        for (var i = (date(first).getUTCDay() + 6) % 7; i > 0; i--) nodes.push(el('span'));
        var last = date(addMonths(pick.month, 1) + '-01');
        last.setUTCDate(0);
        for (var n = 1; n <= last.getUTCDate(); n++) {
          (function (ymd, n) {
            var list = (data && data[ymd]) || [];
            nodes.push(button('acwc-booking__day', String(n), function (e) {
              pick.day = ymd;
              pick.slot = null;
              press(grid, e.currentTarget);
              paintSlots(list);
              paintSummary();
              var free = list.filter(function (s) { return s.free; }).length;
              say(longDate(ymd) + ': ' + (free === 0 ? 'sin horarios libres.' : free === 1 ? '1 horario libre.' : free + ' horarios libres.'));
            }, { disabled: list.length === 0, 'aria-pressed': ymd === pick.day ? 'true' : 'false', 'aria-label': longDate(ymd).replace(',', '') }));
          })(pick.month + '-' + ('0' + n).slice(-2), n);
        }
        grid.replaceChildren.apply(grid, nodes);
      }

      function refresh(fresh) {
        var mine = ++turn;
        month.textContent = format(pick.month + '-01', { month: 'long', year: 'numeric' }).replace(' de ', ' ');
        prev.disabled = pick.month <= pick.space.today.slice(0, 7);
        next.disabled = pick.month >= pick.space.last_month;
        paintGrid(null);
        grid.setAttribute('aria-busy', 'true');
        slots.replaceChildren(el('p', { class: 'acwc-muted', text: 'Buscando horarios…' }));
        paintSummary();
        return days(fresh).then(function (data) {
          if (mine !== turn) return;
          var open = Object.keys(data).some(function (d) { return data[d].some(function (s) { return s.free; }); });
          if (autoAdvance && !open && !pick.day && !next.disabled) {
            // A fin de mes ya no queda nada: arranca en el siguiente (una sola vez).
            autoAdvance = false;
            move(1);
            return;
          }
          autoAdvance = false;
          var list = data[pick.day] || [];
          if (list.length === 0) pick.day = '';
          var start = wanted || (pick.slot && pick.slot.start);
          wanted = null;
          pick.slot = list.filter(function (s) { return s.free && s.start === start; })[0] || null;
          grid.removeAttribute('aria-busy');
          paintGrid(data);
          paintSlots(list);
          paintSummary();
          today();
          say(month.textContent);
        }).catch(function (err) {
          if (mine !== turn) return;
          grid.removeAttribute('aria-busy');
          slots.replaceChildren(el('p', { class: 'acwc-error', role: 'alert', text: err.message }), button('acwc-link', 'Probar de nuevo', function () { refresh(true); }));
        });
      }

      function advance() {
        if (!pick.slot) return;
        if (single && !cfg.page) {
          // Sin página Reservar, sigue en la ventana.
          Q.book({ espacio: pick.space.slug, dia: pick.day, hora: pick.slot.start, dur: pick.minutes / 60 });
          return;
        }
        if (single) {
          var url = new URL(cfg.page, window.location.href);
          url.searchParams.set('espacio', pick.space.slug);
          url.searchParams.set('dia', pick.day);
          url.searchParams.set('hora', pick.slot.start);
          url.searchParams.set('dur', String(pick.minutes / 60));
          window.location.href = url.toString();
          return;
        }
        details(go);
      }

      spaceSelect.addEventListener('change', function () { choose(spaceSelect.value, pick.minutes); fillDurations(); refresh(); });
      minutesSelect.addEventListener('change', function () { pick.minutes = Number(minutesSelect.value); refresh(); });

      show(1, [
        notice ? el('p', { class: 'acwc-notice', role: 'alert', text: notice }) : null,
        el('div', { class: 'acwc-booking__cal' }, [
          el('div', { class: 'acwc-booking__head' }, [prev, month, next, el('span', { class: 'acwc-booking__step', text: 'Paso 1 de 3' })]),
          grid,
          el('p', { class: 'acwc-booking__label', text: 'Horarios libres' }),
          slots,
        ]),
        el('div', { class: 'acwc-booking__side' }, [
          cfg.selector === 'no' ? null : field('Espacio', spaceSelect),
          field('Duración', minutesSelect),
          side, go, hint,
        ]),
      ].filter(Boolean));
      fillDurations();
      return refresh(!!notice);
    }

    // --- Paso 2: datos y pago --------------------------------------------------------------

    function quote(pay, coupon) {
      return scoped('booking/quote', { space: pick.space.slug, date: pick.day, start: pick.slot.start, minutes: pick.minutes, pay: pay, source: pick.source || null, company_id: pick.company || null, coupon: (coupon || '').trim() || null });
    }

    /** Ingresar desde acá y seguir con el mismo horario. */
    function identify(note) {
      var box = el('div', { class: 'acwc-register' });
      show(2, [box, el('aside', { class: 'acwc-booking__aside' }, [
        el('h3', { text: 'Tu reserva' }),
        summary([['Espacio', pick.space.name], ['Día', longDate(pick.day)], ['Horario', hours(pick.slot.start, pick.slot.end)]]),
        button('acwc-link', 'Volver', function () { calendar(); }),
      ])]);
      Q.auth(box, { note: note, done: function () { ignore = true; details(); } });
    }

    /** Falta conectar Mercado Pago: el horario se ve, pero la reserva se termina con el coworking. */
    function byContact(q) {
      var link = contact(pick.space.contact_url && pick.space.contact_url.indexOf('mailto:') === 0 ? 'Reservar por email' : 'Reservar por WhatsApp', 'acwc-button');
      var title = el('h3', { text: 'Terminá tu reserva', tabindex: '-1' });
      show(2, [
        el('div', { class: 'acwc-register' }, [el('div', { class: 'acwc-form' }, [
          el('div', { class: 'acwc-booking__head' }, [title, el('span', { class: 'acwc-booking__step', text: 'Paso 2 de 2' })]),
          el('p', { text: link ? 'El horario está libre. Escribinos y te lo confirmamos: el mensaje ya va con lo que elegiste.' : 'El horario está libre. Comunicate con el coworking para confirmarlo.' }),
          el('div', { class: 'acwc-actions' }, [link, button('acwc-link', 'Cambiar el horario', function () { calendar(); })]),
        ])]),
        el('aside', { class: 'acwc-booking__aside' }, [el('h3', { text: 'Tu reserva' }), summary([
          ['Espacio', pick.space.name], ['Día', longDate(pick.day)], ['Horario', hours(pick.slot.start, pick.slot.end)], ['Total', money(q.total_cents), 'acwc-booking__total'],
        ])]),
      ]);
      title.focus();
    }

    function details(trigger) {
      if (trigger) trigger.disabled = true;
      var pay = person.pay || 'deposit';
      if (pick.space.needs_account && !Q.user()) return Promise.resolve(identify('Para reservar este espacio, ingresá o creá tu cuenta.'));
      return quote(pay, person.coupon).then(function (q) {
        if (q.error) return calendar(q.error + ' Elegí otro horario.');
        if (!q.payable) return byContact(q);
        form(q, pay);
      }).catch(function (err) { return calendar(err.message); });
    }

    function aside(q) {
      return [
        el('h3', { text: 'Tu reserva' }),
        summary([
          ['Espacio', pick.space.name],
          ['Día', longDate(pick.day)],
          ['Horario', hours(pick.slot.start, pick.slot.end)],
          q.covered_minutes > 0 ? ['Usás de tus horas', Q.duration(q.covered_minutes)] : null,
          q.discount_cents > 0 ? ['Precio', money(q.subtotal_cents)] : null,
          q.discount_cents > 0 ? ['Cupón ' + q.coupon, '−' + money(q.discount_cents, true)] : null,
          q.total_cents > 0 || !q.covered_minutes ? ['Total', money(q.total_cents)] : null,
          q.online_cents > 0 ? [q.balance_cents > 0 ? 'Seña de hoy' : 'Pagás hoy', money(q.online_cents), 'acwc-booking__total'] : null,
          q.balance_cents > 0 ? ['Saldo en el coworking', money(q.balance_cents), q.online_cents > 0 ? null : 'acwc-booking__total'] : null,
        ].filter(Boolean)),
        el('p', { class: 'acwc-muted', text: pick.space.cancellation }),
      ];
    }

    function form(q, pay) {
      var user = Q.user();
      function input(name, attrs) { return el('input', Object.assign({ name: name, required: 'required', value: person[name] || '' }, attrs)); }
      var first = input('first_name', { maxlength: '100', autocomplete: 'given-name' });
      var last = input('last_name', { maxlength: '100', autocomplete: 'family-name' });
      var email = input('email', { type: 'email', maxlength: '191', autocomplete: 'email' });
      var phone = input('phone', { type: 'tel', maxlength: '50', autocomplete: 'tel' });
      var coupon = el('input', { name: 'coupon', maxlength: '40', autocomplete: 'off', value: person.coupon || '' });
      var notes = el('textarea', { name: 'notes', rows: '3', maxlength: '1000' });
      notes.value = person.notes || '';
      var trap = el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' });
      var policy = el('input', { type: 'checkbox', name: 'accept_policy', required: 'required', checked: !!person.accept_policy });
      var error = el('p', { class: 'acwc-error', hidden: true, role: 'alert' });
      var submit = el('button', { type: 'submit', class: 'acwc-button' });
      var box = el('aside', { class: 'acwc-booking__aside' });
      var policyText = el('span', { text: 'Acepto la ' }, [Q.cfg.policy
        ? el('a', { href: Q.cfg.policy, target: '_blank', rel: 'noopener', text: 'política de reservas y cancelaciones' })
        : el('span', { text: 'política de reservas y cancelaciones' })]);
      var choice = null;
      var applied = q.coupon || '';
      var couponInfo = el('p', { class: 'acwc-muted', role: 'status' });
      var apply = button('acwc-coupon__apply', 'Aplicar', function () { applyCoupon(); });

      /** Vuelve a cotizar con el cupón escrito: true si vale (o si no hay cupón). */
      function applyCoupon() {
        var code = coupon.value.trim();
        apply.disabled = submit.disabled = true;
        return quote(pay, code).then(function (fresh) {
          if (fresh.error) { remember(); calendar(fresh.error + ' Elegí otro horario.'); return false; }
          q = fresh;
          applied = fresh.coupon || '';
          paint();
          return !fresh.coupon_error;
        }).catch(function (err) { error.textContent = err.message; error.hidden = false; return false; })
          .then(function (ok) { apply.disabled = submit.disabled = false; return ok; });
      }
      coupon.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); } });

      function paint() {
        box.replaceChildren.apply(box, aside(q));
        couponInfo.className = q.coupon_error ? 'acwc-error' : 'acwc-muted';
        couponInfo.textContent = q.coupon_error || (q.discount_cents > 0 ? 'Listo: te descuenta ' + money(q.discount_cents, true) + '.' : '');
        submit.textContent = q.online_cents > 0 ? Q.cfg.pay : 'Confirmar la reserva';
        if (choice) {
          choice.options[0].textContent = 'La seña: ' + money(q.deposit_cents);
          choice.options[1].textContent = 'El total: ' + money(q.total_cents);
        }
      }

      function remember() {
        person = { first_name: first.value, last_name: last.value, email: email.value, phone: phone.value, source: pick.source, notes: notes.value, coupon: coupon.value, pay: pay, accept_policy: policy.checked };
      }

      var source = null;
      if (user && q.sources.length > 1) {
        source = el('select', {}, q.sources.map(function (s, i) {
          return el('option', { value: String(i), disabled: !s.available, text: s.label + (s.balance_minutes ? ' · te quedan ' + Q.duration(s.balance_minutes) : '') + (s.available || !s.reason ? '' : ' (' + s.reason + ')') });
        }));
        q.sources.forEach(function (s, i) { if (s.source === q.source && s.company_id === q.company_id) source.value = String(i); });
        source.addEventListener('change', function () {
          var s = q.sources[Number(source.value)];
          remember();
          pick.source = s.source;
          pick.company = s.company_id;
          details(submit);
        });
      }

      if (q.online_payment === 'choice' && q.total_cents > 0) {
        choice = el('select', {}, [el('option', { value: 'deposit' }), el('option', { value: 'full' })]);
        choice.value = pay;
        choice.addEventListener('change', function () {
          submit.disabled = true;
          quote(choice.value, applied).then(function (fresh) {
            if (fresh.error) { remember(); return calendar(fresh.error + ' Elegí otro horario.'); }
            pay = choice.value;
            q = fresh;
            paint();
          }).catch(function (err) { choice.value = pay; error.textContent = err.message; error.hidden = false; }).then(function () { submit.disabled = false; });
        });
      }

      var node = el('form', { class: 'acwc-form' }, [
        el('div', { class: 'acwc-booking__head' }, [
          el('h3', { text: 'Tus datos', tabindex: '-1' }),
          el('span', { class: 'acwc-booking__step', text: 'Paso 2 de 3' }),
        ]),
        user ? el('p', { class: 'acwc-muted', text: 'Reservás con tu cuenta: ' + [user.first_name, user.last_name].filter(Boolean).join(' ') + ' (' + user.email + ').' })
          : el('p', { class: 'acwc-auth__switch' }, [el('span', { text: '¿Ya tenés cuenta? ' }), button('acwc-link', 'Ingresá', function () { remember(); identify(); })]),
        user ? null : el('div', { class: 'acwc-grid' }, [field('Nombre', first), field('Apellido', last), field('Email', email), field('WhatsApp', phone)]),
        source ? field('Cómo la pagás', source) : null,
        field('Notas (opcional)', notes),
        choice ? field('Cuánto pagás hoy', choice) : null,
        q.subtotal_cents > 0 ? el('div', { class: 'acwc-coupon' }, [field('¿Tenés un cupón? (opcional)', coupon), apply, couponInfo]) : null,
        el('div', { class: 'acwc-trap', 'aria-hidden': 'true' }, [trap]),
        el('label', { class: 'acwc-check' }, [policy, policyText]),
        error,
        el('div', { class: 'acwc-actions' }, [submit, button('acwc-link', 'Cambiar el horario', function () { remember(); calendar(); })]),
        q.online_cents > 0 ? el('p', { class: 'acwc-muted', text: 'Te guardamos el horario ' + pick.space.hold_minutes + ' minutos mientras pagás.' }) : null,
      ]);

      node.addEventListener('submit', function (e) {
        e.preventDefault();
        remember();
        error.hidden = true;
        // Escribió un cupón y no tocó Aplicar: primero ve el total con el descuento.
        if (coupon.value.trim().toUpperCase() !== applied.toUpperCase()) { applyCoupon(); return; }
        submit.disabled = true;
        say('Guardando el horario…');
        scoped('bookings', Object.assign({
          space: pick.space.slug, date: pick.day, start: pick.slot.start, minutes: pick.minutes, pay: pay,
          source: q.source, company_id: q.company_id, notes: notes.value || null,
          coupon: coupon.value.trim() || null, accept_policy: policy.checked, website: trap.value,
          return_url: Q.here(), replace: load().token || null,
        }, user ? {} : { first_name: first.value, last_name: last.value, email: email.value, phone: phone.value })).then(function (booking) {
          if (!booking.token) return;
          if (booking.checkout_url) {
            save({ token: booking.token, person: person });
            window.location.href = booking.checkout_url;
          } else {
            settle(booking);
          }
        }).catch(function (err) {
          // Otra persona tomó el turno mientras tanto: a elegir otro, sin perder los datos.
          if (err.status === 409) return calendar(err.message + ' Elegí otro horario.');
          error.textContent = err.message;
          error.hidden = false;
          submit.disabled = false;
        });
      });

      paint();
      show(2, [el('div', { class: 'acwc-register' }, [node]), box]);
      node.querySelector('h3').focus();
    }

    // --- Vuelta del pago y paso 3 ----------------------------------------------------------

    /** Deja elegido lo de una reserva que ya existe. */
    function restore(booking) {
      choose(booking.space, minutesOf(booking));
      pick.day = booking.date;
      pick.month = booking.date.slice(0, 7);
      pick.slot = { start: booking.start, end: booking.end, free: true };
    }

    function minutesOf(booking) {
      function m(t) { return Number(t.slice(0, 2)) * 60 + Number(t.slice(3)); }
      return m(booking.end) - m(booking.start);
    }

    function settle(booking) {
      if (booking.status === 'pending_payment') return waiting(booking, 0);
      if (booking.status === 'canceled') {
        save({ person: person });
        restore(booking);
        return details().then(function () {
          if (root.dataset.paso === '2') root.insertBefore(el('p', { class: 'acwc-notice', role: 'alert', text: 'El pago no se completó y la reserva no quedó hecha. El horario sigue libre: podés intentarlo de nuevo.' }), root.firstChild);
        });
      }
      save(null);
      // Así, al recargar, se vuelve a ver la confirmación.
      var here = new URL(window.location.href);
      PARAMS.forEach(function (k) { here.searchParams.delete(k); });
      here.searchParams.set('acwc_reserva', booking.token);
      window.history.replaceState(null, '', here.toString());
      done(booking);
    }

    function waiting(booking, tries) {
      restore(booking);
      var again = booking.checkout_url ? el('a', { class: 'acwc-button', href: booking.checkout_url, text: 'Volver a intentar el pago' }) : null;
      var other = button('acwc-link', 'Elegir otro horario', function () {
        other.disabled = true;
        request('bookings/' + booking.token + '/release', {}).then(function () { return request('bookings/' + booking.token); }).then(function (fresh) {
          // Si justo se acreditó, no se suelta: se muestra confirmada.
          if (fresh.status !== 'canceled') return settle(fresh);
          save({ person: person });
          pick.slot = null;
          return calendar('Soltamos el horario anterior. Elegí otro.');
        }).catch(function (err) { other.disabled = false; say(err.message); });
      });
      show(2, [
        el('p', { class: 'acwc-notice', role: 'alert', text: 'Todavía no vemos el pago. Si ya pagaste, puede tardar unos minutos y esta página se actualiza sola. Si no, el horario sigue guardado para vos por un rato.' }),
        el('div', { class: 'acwc-register' }, [el('div', { class: 'acwc-form' }, [
          el('div', { class: 'acwc-booking__head' }, [el('h3', { text: 'Falta el pago' }), el('span', { class: 'acwc-booking__step', text: 'Paso 2 de 3' })]),
          el('div', { class: 'acwc-actions' }, [again, other]),
        ])]),
        el('aside', { class: 'acwc-booking__aside' }, aside(booking)),
      ]);
      if (tries < 24) {
        timer = setTimeout(function () {
          request('bookings/' + booking.token).then(function (fresh) {
            if (fresh.status === 'pending_payment') waiting(fresh, tries + 1);
            else settle(fresh);
          }).catch(function () { /* Queda lo que ya se ve, con sus botones. */ });
        }, 5000);
      }
    }

    function done(booking) {
      var approval = booking.status === 'pending_approval';
      var title = el('h3', { text: approval ? 'Recibimos tu reserva' : 'Reserva confirmada', tabindex: '-1' });
      show(3, [el('div', { class: 'acwc-booking__done' }, [
        el('span', { class: 'acwc-booking__step', text: 'Paso 3 de 3' }),
        title,
        el('p', { text: approval ? 'El coworking la revisa y te avisa por email.' : 'Te mandamos los detalles por email.' }),
        summary([
          ['Número de reserva', String(booking.number)],
          ['Espacio', booking.space_name],
          ['Día', longDate(booking.date)],
          ['Horario', hours(booking.start, booking.end)],
          booking.discount_cents > 0 ? ['Cupón ' + booking.coupon, '−' + money(booking.discount_cents, true)] : null,
          booking.total_cents > 0 || booking.discount_cents > 0 ? ['Total', money(booking.total_cents)] : null,
          booking.balance_cents > 0 ? ['Saldo en el coworking', money(booking.balance_cents), 'acwc-booking__total'] : null,
        ].filter(Boolean)),
        el('div', { class: 'acwc-actions' }, [
          el('a', { class: 'acwc-button', href: Q.cfg.api + '/api/v1/public/bookings/' + booking.token + '/calendar.ics', text: 'Agregar a mi calendario' }),
          Q.user() ? el('a', { class: 'acwc-link', href: '#acwc-ingresar=reservas', text: 'Ver mis reservas' }) : null,
          !Q.user() && info.signup_url ? el('a', { class: 'acwc-link', href: '#acwc-crear-cuenta', text: 'Crear mi cuenta' }) : null,
        ]),
      ])]);
      title.focus();
      if (Q.user()) Q.updated();
    }

    // --- Arranque --------------------------------------------------------------------------

    function start() {
      var token = param('acwc_reserva');
      if (single || !(token || stored.token)) return fresh();
      return request('bookings/' + encodeURIComponent(token || stored.token)).then(function (booking) {
        // Una reserva a medias de otro espacio no tapa la que quiere hacer ahora.
        if (!token && preset && (booking.status !== 'pending_payment' || booking.space !== preset.espacio)) return fresh();
        return settle(booking);
      }).catch(function () { save({ person: person }); return fresh(); });
    }

    function fresh() {
      var day = param('dia') || '';
      var hour = param('hora') || '';
      var minutes = Math.round(Number(param('dur') || 0) * 60);
      choose(cfg.space || param('espacio') || '', minutes);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= pick.space.today && day.slice(0, 7) <= pick.space.last_month) {
        pick.day = day;
        pick.month = day.slice(0, 7);
      }
      return calendar(null, hour, true).then(function () {
        // Llegó con todo elegido desde otra página: sigue directo con los datos.
        if (!single && hour && pick.slot && pick.slot.start === hour) return details();
      });
    }

    function ready(data) {
      info = data;
      var categories = (cfg.categories || '').split(',').filter(Boolean);
      spaces = data.spaces.filter(function (s) {
        if (cfg.space) return cfg.selector !== 'no' || s.slug === cfg.space;
        return categories.length === 0 || categories.indexOf(s.category) !== -1;
      });
      return spaces.length > 0 && (!cfg.space || spaces.some(function (s) { return s.slug === cfg.space; }));
    }

    var ignore = false;
    function changed() {
      if (!root.isConnected) return window.removeEventListener('acwc:session', changed);
      // Ingresó en medio de esta reserva: sigue donde estaba.
      if (ignore) { ignore = false; return; }
      cache = {};
      pick.source = pick.company = null;
      // Al ingresar o salir cambian las duraciones y las horas a favor.
      if (root.dataset.paso !== '1' || !pick.space) return;
      scoped('booking').then(function (data) {
        if (!ready(data)) return;
        choose(pick.space.slug, pick.minutes);
        calendar();
      }).catch(function () { /* Queda lo que ya se ve. */ });
    }
    window.addEventListener('acwc:session', changed);

    if (preset) show(1, [el('p', { class: 'acwc-muted', text: 'Buscando horarios…' })]);
    scoped('booking').then(function (data) {
      // El espacio de esta página no se reserva en el sitio: queda su botón.
      if (ready(data)) return start();
      if (preset) show(1, [el('p', { class: 'acwc-notice', text: 'Este espacio no se puede reservar online por ahora. Escribinos y lo coordinamos.' })]);
    }).catch(function (err) {
      if (preset) show(1, [el('p', { class: 'acwc-error', role: 'alert', text: err.message })]);
      else if (fallback && !fallback.isConnected) show(1, [fallback]);
    });
  }

  /** La ventana de reserva: el mismo formulario, con lo que ya se sepa elegido. */
  Q.book = function (preset) {
    preset = preset || {};
    var root = el('div', { class: 'acwc-booking', 'data-paso': '1', 'data-space': preset.espacio && !preset.token ? preset.espacio : '', 'data-selector': 'si' });
    var dialog = Q.dialog('Reservar', function () { Q.dropParams(['acwc_reserva']); });
    dialog.body.appendChild(root);
    preset.dialog = dialog;
    mount(root, preset);
  };

  Q.ready(function () {
    var roots = document.querySelectorAll('.acwc-booking[data-single]');
    roots.forEach(function (root) { mount(root); });
    // Volvió de pagar una reserva hecha en la ventana: se vuelve a abrir (salvo que la página ya
    // tenga el calendario completo, que la muestra).
    var full = Array.prototype.some.call(roots, function (root) { return root.dataset.single !== '1'; });
    if (Q.param('acwc_reserva') && !full) Q.book({ token: Q.param('acwc_reserva') });
  });
})();
