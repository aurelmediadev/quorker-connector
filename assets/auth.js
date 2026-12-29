/*
 * Ingresar, crear la cuenta, recuperar la contraseña y confirmar el email, sin salir del sitio.
 * Acwc.auth(contenedor, opciones) dibuja la pantalla que corresponda y avisa con "done".
 */
(function () {
  'use strict';

  var Q = window.Acwc;
  var el = Q.el;
  var field = Q.field;

  function password(name, autocomplete) {
    return el('input', { type: 'password', name: name, required: 'required', maxlength: '191', autocomplete: autocomplete, minlength: autocomplete === 'new-password' ? '10' : null });
  }

  /** Guarda la sesión y los datos de quien ingresó. */
  function enter(result) {
    Q.session.set({ token: result.token }, result.remember);
    return Q.request('client/portal/me').then(function (me) {
      Q.session.update({ first_name: me.member.first_name, last_name: me.member.last_name, email: me.member.email, phone: me.member.phone });
      return me;
    }, function (err) { Q.session.clear(); throw err; });
  }

  /**
   * opciones: view (login | signup | forgot | reset | confirm), done(me), note (texto arriba),
   * plan (el que estaba eligiendo: sigue en el mail de confirmación), token y email (de los mails).
   */
  Q.auth = function (root, options) {
    options = options || {};
    var box = el('div', { class: 'acwc-auth' });
    Q.replace(root, [box]);

    function finish(result) {
      return enter(result).then(function (me) {
        if (options.done) options.done(me);
        Q.sessionChanged();
      });
    }

    function show(title, nodes, focus) {
      Q.replace(box, [title ? el('h3', { text: title }) : null].concat(nodes));
      var first = focus && box.querySelector('input:not([type=hidden])');
      if (first) first.focus();
    }

    function login(focus, notice) {
      var email = el('input', { type: 'email', name: 'email', required: 'required', maxlength: '191', autocomplete: 'username' });
      var pass = password('password', 'current-password');
      var remember = el('input', { type: 'checkbox', name: 'remember', checked: true });
      var code = el('input', { name: 'code', maxlength: '20', autocomplete: 'one-time-code' });
      var codeField = field('Código de verificación', code, 'El de tu aplicación de verificación en dos pasos.');
      var error = Q.error();
      var submit = el('button', { type: 'submit', class: 'acwc-button', text: 'Ingresar' });
      codeField.hidden = true;
      var form = el('form', { class: 'acwc-form' }, [
        field('Email', email), field('Contraseña', pass), codeField,
        el('label', { class: 'acwc-check' }, [remember, el('span', { text: 'Recordarme en este dispositivo' })]),
        error,
        el('div', { class: 'acwc-actions' }, [submit, Q.button('acwc-link', '¿Olvidaste tu contraseña?', function () { forgot(email.value); })]),
        el('p', { class: 'acwc-auth__switch' }, [el('span', { text: '¿Todavía no tenés cuenta? ' }), Q.button('acwc-link', 'Crear mi cuenta', function () { signup(true); })]),
      ]);
      Q.onSubmit(form, error, submit, function () {
        return Q.post('client/auth/login', { email: email.value, password: pass.value, remember: remember.checked, code: code.value || null }).then(function (r) {
          if (r.two_factor) {
            codeField.hidden = false;
            code.required = true;
            code.focus();
            return;
          }
          return finish(r);
        });
      });
      show('Ingresá a tu cuenta', [notice || options.note ? el('p', { class: 'acwc-notice', text: notice || options.note }) : null, form], focus);
    }

    function forgot(value) {
      var email = el('input', { type: 'email', name: 'email', required: 'required', maxlength: '191', autocomplete: 'username', value: value || '' });
      var error = Q.error();
      var submit = el('button', { type: 'submit', class: 'acwc-button', text: 'Mandarme el link' });
      var form = el('form', { class: 'acwc-form' }, [
        field('Email', email), error,
        el('div', { class: 'acwc-actions' }, [submit, Q.button('acwc-link', 'Volver', function () { login(true); })]),
      ]);
      Q.onSubmit(form, error, submit, function () {
        return Q.post('client/auth/forgot-password', { email: email.value, return_url: Q.here() }).then(function () {
          show('Revisá tu email', [el('p', { role: 'status', text: 'Si ese email tiene una cuenta, te mandamos un link para elegir una contraseña nueva. Puede tardar unos minutos: si no llega, mirá en spam.' }), Q.button('acwc-link', 'Volver a ingresar', function () { login(true); })]);
        });
      });
      show('Recuperá tu contraseña', [form], true);
    }

    function reset() {
      var pass = password('password', 'new-password');
      var error = Q.error();
      var submit = el('button', { type: 'submit', class: 'acwc-button', text: 'Guardar y entrar' });
      var form = el('form', { class: 'acwc-form' }, [
        // Para que el navegador guarde la contraseña con su email.
        el('input', { type: 'email', name: 'email', autocomplete: 'username', value: options.email || '', readonly: 'readonly', hidden: true }),
        field('Contraseña nueva', pass, 'Mínimo 10 caracteres.'), error,
        el('div', { class: 'acwc-actions' }, [submit]),
      ]);
      Q.onSubmit(form, error, submit, function () {
        return Q.post('client/auth/reset-password', { token: options.token, email: options.email, password: pass.value, password_confirmation: pass.value }).then(function () {
          return Q.post('client/auth/login', { email: options.email, password: pass.value, remember: true }).then(function (r) {
            return r.two_factor ? login(true, 'Tu contraseña ya cambió. Ingresá con la nueva.') : finish(r);
          });
        });
      });
      show('Elegí una contraseña nueva', [form], true);
    }

    /** El link del mail de alta: confirma el email y elige la contraseña. */
    function confirm() {
      show('', [el('p', { class: 'acwc-muted', text: 'Un momento…' })]);
      return Q.request('client/invitations/' + encodeURIComponent(options.token)).then(function (invitation) {
        var renew = false;
        var pass = password('password', invitation.has_account ? 'current-password' : 'new-password');
        var label = field(invitation.has_account ? 'Tu contraseña de Quorker' : 'Elegí una contraseña', pass, invitation.has_account ? 'Este email ya tiene una cuenta.' : 'Mínimo 10 caracteres.');
        var error = Q.error();
        var submit = el('button', { type: 'submit', class: 'acwc-button', text: 'Confirmar mi cuenta' });
        var other = invitation.has_account ? Q.button('acwc-link', '¿No te acordás? Elegí una nueva', function () {
          renew = true;
          other.remove();
          label.querySelector('span').textContent = 'Elegí una contraseña nueva';
          label.querySelector('small').textContent = 'Mínimo 10 caracteres.';
          pass.autocomplete = 'new-password';
          pass.focus();
        }) : null;
        var form = el('form', { class: 'acwc-form' }, [
          el('p', { text: 'Confirmás el email ' + invitation.email + '.' }),
          el('input', { type: 'email', name: 'email', autocomplete: 'username', value: invitation.email, readonly: 'readonly', hidden: true }),
          label, error,
          el('div', { class: 'acwc-actions' }, [submit, other]),
        ]);
        Q.onSubmit(form, error, submit, function () {
          return Q.post('client/invitations/' + encodeURIComponent(options.token) + '/accept', { password: pass.value, new_password: renew }).then(function (r) {
            return r.two_factor ? login(true, 'Tu cuenta ya está confirmada. Ingresá con tu código.') : finish(r);
          });
        });
        show('Confirmá tu cuenta', [form], true);
      }).catch(function (err) {
        login(false, err.status === 404 ? 'Ese link venció o ya se usó. Si ya elegiste tu contraseña, ingresá.' : err.message);
      });
    }

    // --- Crear la cuenta -----------------------------------------------------------------

    function signup(focus) {
      show('Creá tu cuenta', [el('p', { class: 'acwc-muted', text: 'Cargando el formulario…' })]);
      return Q.request('client/signup').then(function (info) { signupForm(info, focus); }).catch(function (err) {
        show('Creá tu cuenta', [el('p', { class: 'acwc-notice', role: 'alert', text: err.message }), Q.button('acwc-link', 'Ya tengo cuenta', function () { login(true); })]);
      });
    }

    function customField(f) {
      var name = 'cf[' + f.field_key + ']';
      var label = f.label + (f.required || f.type === 'checkbox' ? '' : ' (opcional)');
      var help = f.help ? el('small', { class: 'acwc-muted', text: f.help }) : null;
      var options = f.options || [];
      function choices(type, inputName) {
        return el('fieldset', { class: 'acwc-field acwc-choices' }, [el('legend', { text: label }), help, el('div', { class: 'acwc-chips' }, options.map(function (o) {
          return el('label', { class: 'acwc-chip' }, [el('input', { type: type, name: inputName, value: o }), el('span', { text: o })]);
        }))]);
      }
      var node;
      if (f.type === 'multiselect') node = choices('checkbox', name + '[]');
      else if (f.type === 'select' && options.length <= 12) node = choices('radio', name);
      else if (f.type === 'checkbox') node = el('label', { class: 'acwc-check' }, [el('input', { type: 'checkbox', name: name, value: '1' }), el('span', { text: label }, [help])]);
      else if (f.type === 'select') node = field(label, el('select', { name: name }, [el('option', { value: '', text: 'Elegí…' })].concat(options.map(function (o) { return el('option', { value: o, text: o }); }))), f.help);
      else if (f.type === 'textarea') node = field(label, el('textarea', { name: name, rows: '3', maxlength: '5000' }), f.help);
      else if (f.type === 'file') node = field(label, el('input', { type: 'file', name: 'cf_files[' + f.field_key + ']', accept: 'image/*,application/pdf' }), f.help);
      else node = field(label, el('input', { type: f.type === 'number' || f.type === 'date' ? f.type : 'text', step: f.type === 'number' ? 'any' : null, name: name, maxlength: '255' }), f.help);
      return el('div', { class: 'acwc-custom', 'data-key': f.field_key }, [node, el('p', { class: 'acwc-error', hidden: true, role: 'alert' })]);
    }

    /** Muestra cada campo solo si se cumple su condición (la matrícula, si la profesión es Abogado/a). */
    function conditions(form, fields) {
      var boxes = {};
      form.querySelectorAll('.acwc-custom').forEach(function (b) { boxes[b.dataset.key] = b; });
      function chosen(key) {
        var out = [];
        if (!boxes[key] || boxes[key].hidden) return out;
        boxes[key].querySelectorAll('input, select, textarea').forEach(function (i) {
          if (i.type === 'radio' || i.type === 'checkbox') {
            if (i.checked) out.push(i.type === 'checkbox' && i.name.slice(-2) !== '[]' ? 'Sí' : i.value);
          } else if (i.value) out.push(i.value);
        });
        return out;
      }
      function update() {
        // Una condición puede depender de otro campo con condición: se repasa hasta tres veces.
        for (var pass = 0; pass < 3; pass++) {
          fields.forEach(function (f) {
            if (!f.show_if) return;
            var show = chosen(f.show_if.field).some(function (v) { return f.show_if.values.indexOf(v) !== -1; });
            boxes[f.field_key].hidden = !show;
            boxes[f.field_key].querySelectorAll('input, select, textarea').forEach(function (i) { i.disabled = !show; });
          });
        }
      }
      form.addEventListener('change', update);
      update();
    }

    function signupForm(info, focus) {
      function input(name, attrs) { return el('input', Object.assign({ name: name, maxlength: '100' }, attrs)); }
      var fields = info.fields || [];
      var error = Q.error();
      var submit = el('button', { type: 'submit', class: 'acwc-button', text: 'Crear mi cuenta' });
      var section = '';
      var custom = [];
      fields.forEach(function (f) {
        if ((f.section || '') !== section) {
          section = f.section || '';
          if (section) custom.push(el('h4', { class: 'acwc-form__section', text: section }));
        }
        custom.push(customField(f));
      });
      var form = el('form', { class: 'acwc-form', novalidate: 'novalidate' }, [
        el('div', { class: 'acwc-grid' }, [
          field('Nombre', input('first_name', { autocomplete: 'given-name' })),
          field('Apellido', input('last_name', { autocomplete: 'family-name' })),
          info.document_required ? field('N° de documento', input('document_number', { maxlength: '20', inputmode: 'numeric' })) : null,
          field('Email', input('email', { type: 'email', maxlength: '191', autocomplete: 'email' })),
          field(info.phone_required ? 'WhatsApp' : 'WhatsApp (opcional)', input('phone', { type: 'tel', maxlength: '40', autocomplete: 'tel' })),
        ]),
      ].concat(custom, [
        el('div', { class: 'acwc-trap', 'aria-hidden': 'true' }, [el('input', { name: 'website', tabindex: '-1', autocomplete: 'off' })]),
        el('label', { class: 'acwc-check' }, [el('input', { type: 'checkbox', name: 'terms', value: '1' }), el('span', { text: 'Acepto que ' + info.coworking + ' guarde mis datos para gestionar mis reservas y mi cuenta.' })]),
        el('label', { class: 'acwc-check' }, [el('input', { type: 'checkbox', name: 'marketing', value: '1' }), el('span', { text: 'Quiero recibir novedades y promociones por email.' })]),
        error,
        el('div', { class: 'acwc-actions' }, [submit, Q.button('acwc-link', 'Ya tengo cuenta', function () { login(true); })]),
      ]));
      conditions(form, fields);
      Q.onSubmit(form, error, submit, function () {
        form.querySelectorAll('.acwc-custom > .acwc-error').forEach(function (p) { p.hidden = true; });
        var data = new FormData(form);
        data.append('return_url', Q.here());
        if (options.plan) data.append('plan_id', String(options.plan));
        return Q.request('client/signup', { method: 'POST', body: data }).then(function (r) {
          show('Revisá tu email', [
            el('p', { role: 'status', class: 'acwc-pre', text: r.message }),
            options.plan ? el('p', { class: 'acwc-muted', text: 'Cuando la confirmes, seguís con el plan que elegiste.' }) : null,
          ]);
          box.scrollIntoView({ block: 'nearest' });
        }, function (err) {
          // Los campos del coworking muestran su error al lado.
          Object.keys(err.errors || {}).forEach(function (key) {
            var target = key.indexOf('custom.') === 0 && form.querySelector('.acwc-custom[data-key="' + key.slice(7) + '"] > .acwc-error');
            if (target) { target.textContent = [].concat(err.errors[key])[0]; target.hidden = false; }
          });
          throw err;
        });
      });
      show('Creá tu cuenta', [info.intro ? el('p', { class: 'acwc-pre', text: info.intro }) : null, form], focus);
    }

    ({ signup: signup, forgot: forgot, reset: reset, confirm: confirm }[options.view] || login)(options.focus !== false && options.view !== 'forgot' ? true : undefined);
  };

  /** La misma pantalla en una ventana emergente. */
  Q.authDialog = function (options) {
    var titles = { signup: 'Crear mi cuenta', reset: 'Tu contraseña', confirm: 'Tu cuenta' };
    var dialog = Q.dialog(titles[options.view] || 'Mi cuenta');
    Q.auth(dialog.body, Object.assign({}, options, { done: function (me) {
      if (options.done) return options.done(me, dialog);
      Q.welcome(dialog, me);
    } }));
    return dialog;
  };

  /** Ya ingresó y no estaba haciendo otra cosa. */
  Q.welcome = function (dialog, me) {
    if (document.querySelector('.acwc-account')) return dialog.close();
    if (Q.cfg.account) { window.location.href = Q.cfg.account; return; }
    dialog.title('Hola, ' + me.member.first_name);
    Q.account(dialog.body);
  };

  Q.ready(function () {
    // [quorker_crear_cuenta]
    document.querySelectorAll('.acwc-signup').forEach(function (root) {
      function paint() {
        var user = Q.user();
        if (!user) return Q.auth(root, { view: 'signup', focus: false, done: function () { if (Q.cfg.account) window.location.href = Q.cfg.account; } });
        Q.replace(root, [el('p', { class: 'acwc-notice', text: 'Ya ingresaste' + (user.first_name ? ' como ' + user.first_name : '') + '.' }), Q.cfg.account ? el('a', { class: 'acwc-button', href: Q.cfg.account, text: 'Ir a mi cuenta' }) : null]);
      }
      paint();
      window.addEventListener('acwc:session', paint);
    });
  });
})();
