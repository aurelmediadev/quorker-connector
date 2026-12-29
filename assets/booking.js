/*
 * Calendario de reserva de Quorker ([quorker_reserva]): elegir espacio y horario, dejar los datos y
 * pagar con Mercado Pago. Lee los turnos en vivo de la API pública del coworking y manda la reserva
 * directo allá; Quorker retiene el horario mientras se paga. Al volver, la dirección trae
 * ?acwc_reserva=código y se muestra cómo quedó.
 */
(function () {
  'use strict';

  var STORE = 'acwc-reserva';

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      if (key === 'text') node.textContent = attrs[key];
      else if (key === 'hidden' || key === 'disabled' || key === 'checked') node[key] = !!attrs[key];
      else if (attrs[key] !== null) node.setAttribute(key, attrs[key]);
    });
    (children || []).forEach(function (child) { if (child) node.appendChild(child); });
    return node;
  }

  function button(cls, text, onClick, attrs) {
    var node = el('button', Object.assign({ type: 'button', class: cls, text: text }, attrs || {}));
    node.addEventListener('click', onClick);
    return node;
  }

  function field(label, input) {
    return el('label', { class: 'acwc-field' }, [el('span', { text: label }), input]);
  }

  // Las fechas "AAAA-MM-DD" son las de la sede: se leen y se escriben en UTC para que la zona
  // horaria de quien mira no las corra de día.
  function date(ymd) { return new Date(ymd + 'T00:00:00Z'); }
  function format(ymd, options) { return new Intl.DateTimeFormat('es-AR', Object.assign({ timeZone: 'UTC' }, options)).format(date(ymd)); }
  function longDate(ymd) { return format(ymd, { weekday: 'long', day: 'numeric', month: 'long' }); }
  function addMonths(month, n) {
    var d = date(month + '-01');
    d.setUTCMonth(d.getUTCMonth() + n);
    return d.toISOString().slice(0, 7);
  }
  function hours(start, end) { return start.replace(/^0/, '').replace(':00', '') + ' a ' + end.replace(/^0/, '').replace(':00', '') + ' h'; }

  function load() {
    try { return JSON.parse(sessionStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
  }
  function save(data) {
    try {
      if (data) sessionStorage.setItem(STORE, JSON.stringify(data));
      else sessionStorage.removeItem(STORE);
    } catch (e) { /* Sin almacenamiento, sigue sin recordar. */ }
  }

  function mount(root) {
    var cfg = root.dataset;
    var api = cfg.api + '/api/v1/public/';
    var single = cfg.single === '1';
    var fallback = root.querySelector('.acwc-booking__fallback');
    var live = el('p', { class: 'acwc-booking__live', 'aria-live': 'polite' });
    var params = new URLSearchParams(window.location.search);
    var stored = single ? {} : load();
    var info = null;
    var spaces = [];
    var person = stored.person || {};
    var cache = {};
    var timer = null;
    var pick = { space: null, minutes: 0, month: '', day: '', slot: null };

    function request(path, body) {
      return fetch(api + path, body === undefined ? { headers: { Accept: 'application/json' } } : {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(body),
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) {
          if (res.ok) return json;
          var first = json.errors ? [].concat(json.errors[Object.keys(json.errors)[0]])[0] : null;
          var error = new Error(res.status === 429 ? 'Hiciste muchos intentos seguidos. Esperá un minuto y probá de nuevo.' : first || json.message || 'Algo no salió bien. Probá de nuevo.');
          error.status = res.status;
          throw error;
        });
      }, function () { throw new Error('No pudimos conectarnos. Revisá tu conexión y probá de nuevo.'); });
    }

    function money(cents, plain) {
      var text;
      try {
        text = new Intl.NumberFormat('es-AR', { style: 'currency', currency: info.currency, minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100);
      } catch (e) {
        text = '$ ' + (cents / 100).toLocaleString('es-AR');
      }
      return text + (cfg.note && !plain ? ' ' + cfg.note : '');
    }

    function show(step, nodes) {
      clearTimeout(timer);
      live.textContent = '';
      root.dataset.paso = String(step);
      root.replaceChildren.apply(root, nodes.concat([live]));
    }

    function say(text) { live.textContent = text; }

    function duration() {
      return pick.space.durations.filter(function (d) { return d.minutes === pick.minutes; })[0];
    }

    function summary(rows) {
      return el('dl', { class: 'acwc-booking__summary' }, rows.map(function (r) {
        return el('div', { class: r[2] || null }, [el('dt', { text: r[0] }), el('dd', { text: r[1] })]);
      }));
    }

    function contact(text) {
      return pick.space.contact_url ? el('a', { href: pick.space.contact_url, target: '_blank', rel: 'noopener', text: text }) : null;
    }

    function choose(slug, minutes) {
      pick.space = spaces.filter(function (s) { return s.slug === slug; })[0] || spaces[0];
      pick.minutes = pick.space.durations.some(function (d) { return d.minutes === minutes; }) ? minutes : pick.space.durations[0].minutes;
      if (pick.month < pick.space.today.slice(0, 7) || pick.month > pick.space.last_month) pick.month = pick.space.today.slice(0, 7);
    }

    function days(fresh) {
      var key = [pick.space.slug, pick.month, pick.minutes].join('|');
      if (fresh || !cache[key] || Date.now() - cache[key].at > 60000) {
        cache[key] = { at: Date.now(), promise: request('booking/spaces/' + encodeURIComponent(pick.space.slug) + '/availability?month=' + pick.month + '&minutes=' + pick.minutes).then(function (r) { return r.days; }) };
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
      var go = button('acwc-button acwc-booking__continue', cfg.continue, advance, { disabled: true });
      var hint = el('p', { class: 'acwc-muted' });
      var spaceSelect = el('select', {}, spaces.map(function (s) {
        return el('option', { value: s.slug, text: s.name + ' · ' + (s.capacity === 1 ? '1 persona' : 'hasta ' + s.capacity + ' personas') });
      }));
      var minutesSelect = el('select');
      var turn = 0;

      function move(n) {
        pick.month = addMonths(pick.month, n);
        pick.day = '';
        pick.slot = null;
        refresh();
      }

      function fillDurations() {
        minutesSelect.replaceChildren.apply(minutesSelect, pick.space.durations.map(function (d) {
          return el('option', { value: String(d.minutes), text: d.label + ' · ' + money(d.price_cents) });
        }));
        minutesSelect.value = String(pick.minutes);
        spaceSelect.value = pick.space.slug;
        hint.textContent = { deposit: 'Confirmás con una seña online. ', choice: 'Confirmás con una seña o pagando el total online. ', full: 'Se paga online. ' }[pick.space.online_payment] || 'Se paga en el coworking. ';
        hint.textContent += pick.space.cancellation;
      }

      function paintSummary() {
        side.replaceChildren(summary([
          ['Espacio', pick.space.name],
          ['Día', pick.day ? longDate(pick.day) : 'Elegí un día'],
          ['Horario', pick.slot ? hours(pick.slot.start, pick.slot.end) : 'Elegí un horario'],
          ['Valor', money(duration().price_cents)],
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
            paintSummary();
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
          var empty = el('p', { class: 'acwc-muted', text: cfg.empty + (link ? ' ' : '') }, [link]);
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
          say(month.textContent);
        }).catch(function (err) {
          if (mine !== turn) return;
          grid.removeAttribute('aria-busy');
          slots.replaceChildren(el('p', { class: 'acwc-error', role: 'alert', text: err.message }), button('acwc-link', 'Probar de nuevo', function () { refresh(true); }));
        });
      }

      function advance() {
        if (!pick.slot) return;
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

    function quote(pay) {
      return request('booking/quote', { space: pick.space.slug, date: pick.day, start: pick.slot.start, minutes: pick.minutes, pay: pay });
    }

    function details(trigger) {
      if (trigger) trigger.disabled = true;
      var pay = person.pay || 'deposit';
      return quote(pay).then(function (q) {
        if (q.error) return calendar(q.error + ' Elegí otro horario.');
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
          ['Total', money(q.total_cents)],
          q.online_cents > 0 ? [q.balance_cents > 0 ? 'Seña de hoy' : 'Pagás hoy', money(q.online_cents), 'acwc-booking__total'] : null,
          q.balance_cents > 0 ? ['Saldo en el coworking', money(q.balance_cents), q.online_cents > 0 ? null : 'acwc-booking__total'] : null,
        ].filter(Boolean)),
        el('p', { class: 'acwc-muted', text: pick.space.cancellation }),
      ];
    }

    function form(q, pay) {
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
      var policyText = el('span', { text: 'Acepto la ' }, [cfg.policy
        ? el('a', { href: cfg.policy, target: '_blank', rel: 'noopener', text: 'política de reservas y cancelaciones' })
        : el('span', { text: 'política de reservas y cancelaciones' })]);
      var choice = null;

      function paint() {
        box.replaceChildren.apply(box, aside(q));
        submit.textContent = q.online_cents > 0 ? cfg.pay : 'Confirmar la reserva';
        if (choice) {
          choice.options[0].textContent = 'La seña: ' + money(q.deposit_cents);
          choice.options[1].textContent = 'El total: ' + money(q.total_cents);
        }
      }

      function remember() {
        person = { first_name: first.value, last_name: last.value, email: email.value, phone: phone.value, notes: notes.value, coupon: coupon.value, pay: pay, accept_policy: policy.checked };
      }

      if (q.online_payment === 'choice') {
        choice = el('select', {}, [el('option', { value: 'deposit' }), el('option', { value: 'full' })]);
        choice.value = pay;
        choice.addEventListener('change', function () {
          submit.disabled = true;
          quote(choice.value).then(function (fresh) {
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
        el('div', { class: 'acwc-grid' }, [field('Nombre', first), field('Apellido', last), field('Email', email), field('WhatsApp', phone)]),
        field('Notas (opcional)', notes),
        choice ? field('Cuánto pagás hoy', choice) : null,
        q.online_cents > 0 ? field('¿Tenés un cupón? (opcional)', coupon) : null,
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
        submit.disabled = true;
        say('Guardando el horario…');
        request('bookings', {
          space: pick.space.slug, date: pick.day, start: pick.slot.start, minutes: pick.minutes, pay: pay,
          first_name: first.value, last_name: last.value, email: email.value, phone: phone.value, notes: notes.value || null,
          coupon: coupon.value.trim() || null, accept_policy: policy.checked, website: trap.value,
          return_url: window.location.href, replace: load().token || null,
        }).then(function (booking) {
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
      ['espacio', 'dia', 'hora', 'dur'].forEach(function (k) { here.searchParams.delete(k); });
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
          ['Total', money(booking.total_cents)],
          booking.balance_cents > 0 ? ['Saldo en el coworking', money(booking.balance_cents), 'acwc-booking__total'] : null,
        ].filter(Boolean)),
        el('div', { class: 'acwc-actions' }, [
          el('a', { class: 'acwc-button', href: api + 'bookings/' + booking.token + '/calendar.ics', text: 'Agregar a mi calendario' }),
          el('a', { class: 'acwc-link', href: info.account_url, text: 'Mi cuenta' }),
          info.signup_url ? el('a', { class: 'acwc-link', href: info.signup_url, text: 'Crear mi cuenta' }) : null,
        ]),
      ])]);
      title.focus();
    }

    // --- Arranque --------------------------------------------------------------------------

    function start() {
      var token = params.get('acwc_reserva') || stored.token;
      if (!single && token) {
        return request('bookings/' + encodeURIComponent(token)).then(settle).catch(function () { save({ person: person }); return fresh(); });
      }
      return fresh();
    }

    function fresh() {
      var day = params.get('dia') || '';
      var hour = params.get('hora') || '';
      var minutes = Math.round(Number(params.get('dur') || 0) * 60);
      choose(cfg.space || params.get('espacio') || '', minutes);
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day >= pick.space.today && day.slice(0, 7) <= pick.space.last_month) {
        pick.day = day;
        pick.month = day.slice(0, 7);
      }
      return calendar(null, hour, true).then(function () {
        // Llegó con todo elegido desde otra página: sigue directo con los datos.
        if (!single && hour && pick.slot && pick.slot.start === hour) return details();
      });
    }

    request('booking').then(function (data) {
      info = data;
      var categories = (cfg.categories || '').split(',').filter(Boolean);
      spaces = data.spaces.filter(function (s) {
        if (cfg.space) return cfg.selector !== 'no' || s.slug === cfg.space;
        return categories.length === 0 || categories.indexOf(s.category) !== -1;
      });
      // El espacio de esta página no se reserva en el sitio: queda su botón.
      if (spaces.length === 0 || (cfg.space && !spaces.some(function (s) { return s.slug === cfg.space; }))) return;
      return start();
    }).catch(function () { if (fallback && !fallback.isConnected) show(1, [fallback]); });
  }

  function boot() {
    document.querySelectorAll('.acwc-booking[data-api]').forEach(mount);
  }
  // Volver con "Atrás" desde Mercado Pago puede mostrar la página congelada: se carga de nuevo.
  window.addEventListener('pageshow', function (e) {
    if (e.persisted && document.querySelector('.acwc-booking[data-api]')) window.location.reload();
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
