/*
 * Site chat for americanglobalit.com.
 * Grok answers questions from the AGIT knowledge base through /api/chat.
 * It only talks. Leads go through the normal quote form via window.siteChatHandoff.
 *
 * Page hooks (all optional):
 *   window.siteChatHandoff({ text, chip })  open the quote form, pre-filled
 * Script attributes:
 *   data-endpoint="/api/chat"   where to send messages
 *   data-preview="true"         mock/preview: sample answers when no backend is reachable
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var PREVIEW = !!(script && script.dataset.preview === 'true');
  var ENDPOINT = (script && script.dataset.endpoint) || '/api/chat';
  var TEL = 'tel:+17869573602';
  var PHONE = '(786) 957-3602';
  var BOOK = 'https://calendar.app.google/61kEGv56o4iugtFS7';
  var MAX_CHARS = 800;
  var MAX_USER_TURNS = 8; // 8 visitor messages + 7 replies stays under the server's 16
  var LINKS = window.SITE_CHAT_LINKS || {
    '/quote': '/quote',
    '/ai-readiness': '/ai-readiness',
    '/bill-review': '/bill-review',
    '/business-internet-quotes': '/business-internet-quotes',
    '/how-we-get-paid': '/how-we-get-paid',
    '/managed-leo-miami': '/managed-leo-miami',
    '/business-internet-fort-lauderdale': '/business-internet-fort-lauderdale',
    '/ai-cybersecurity': '/ai-cybersecurity',
    '/insights/': '/insights/'
  };
  var LINK_RE = /(https:\/\/calendar\.app\.google\/61kEGv56o4iugtFS7|\(786\) 957-3602|(?<![\w./])\/(?:quote|ai-readiness|bill-review|business-internet-quotes|how-we-get-paid|managed-leo-miami|business-internet-fort-lauderdale|ai-cybersecurity|insights\/)(?![\w-]))/g;

  var SAMPLES = {
    'Safe AI for staff': 'Most teams already use public AI tools, often with company data in them. A governed AI workspace gives staff the AI they want, with access controls, data protection and a clear acceptable use policy. Want to start with a free AI readiness check at /ai-readiness?',
    'AI readiness check': 'An AI readiness check looks at which AI tools your team already uses, who can reach company data, and the policies and controls you need before rolling anything out. It is free and ends with a first use case worth doing. How many people on your team use AI tools today? You can start at /ai-readiness.',
    'Lower my IT bills': 'We review your phone, internet and IT contracts at no cost, flag charges and renewal terms working against you, and get competing quotes before you sign again. When does your current contract renew? You can start at /bill-review.',
    'Satellite internet': 'Managed LEO satellite gives a business low latency internet as primary or backup service, with hardware, install, monitoring and support handled. Fixed sites and vehicles are typical, and boats near the coast are possible. Is this for backup at an office, or for a site without fiber? More at /managed-leo-miami.'
  };

  var CSS = [
    '.sc{position:fixed;right:20px;bottom:20px;z-index:40;width:min(420px,calc(100vw - 24px));max-height:min(640px,calc(100vh - 40px));display:flex;flex-direction:column;border-radius:20px;overflow:hidden;color:#fff;',
    'background:rgb(11 15 23 / .86);-webkit-backdrop-filter:blur(18px) saturate(140%);backdrop-filter:blur(18px) saturate(140%);border:1px solid rgb(255 255 255/.16);box-shadow:inset 0 1px 0 rgb(255 255 255/.18),0 18px 60px rgb(0 0 0/.5)}',
    '.sc[hidden]{display:none}',
    '.sc-head{display:flex;justify-content:space-between;gap:12px;padding:16px 16px 12px;border-bottom:1px solid rgb(255 255 255/.1)}',
    '.sc-head b{font-size:16px;font-weight:600}.sc-head p{margin:4px 0 0;font-size:12px;line-height:1.45;color:var(--mut,#9AA3B2)}',
    '.sc-x{background:none;border:0;color:var(--mut,#9AA3B2);font-size:24px;line-height:1;cursor:pointer;padding:0 4px;height:32px}',
    '.sc-log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:10px;min-height:160px}',
    '.sc-msg{display:flex;flex-direction:column;gap:4px;max-width:90%}.sc-me{align-self:flex-end}.sc-bot{align-self:flex-start}',
    '.sc-msg p{margin:0;padding:10px 13px;border-radius:14px;font-size:15px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.sc-me p{background:var(--accent,#2563EB)}.sc-bot p{background:rgb(255 255 255/.07);border:1px solid rgb(255 255 255/.12)}',
    '.sc-bot a{color:#fff;text-decoration:underline}.sc-typing p{color:var(--mut,#9AA3B2)}',
    '.sc-note{font-size:12px;color:var(--mut,#9AA3B2);padding:0 4px}',
    '.sc-in{display:flex;gap:8px;padding:10px 12px;border-top:1px solid rgb(255 255 255/.1)}',
    '.sc-in input{flex:1;min-width:0;height:44px;padding:0 12px;border-radius:12px;border:1px solid rgb(255 255 255/.16);background:none;color:#fff;font:inherit;font-size:16px;outline:none}',
    '.sc-in input:focus{border-color:#fff}',
    '.sc-in button{width:44px;height:44px;border:0;border-radius:12px;background:var(--accent,#2563EB);color:#fff;font-size:18px;cursor:pointer}.sc-in button:disabled{opacity:.5}',
    '.sc-foot{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:4px 14px 14px}',
    '.sc-quote{height:44px;padding:0 18px;border:0;border-radius:12px;background:#fff;color:#0B0F17;font:inherit;font-size:15px;font-weight:600;cursor:pointer}',
    '.sc-call{color:#fff;font-size:14px}',
    '.sc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}',
    '@media(max-width:640px){.sc{left:8px;right:8px;bottom:8px;width:auto;max-height:82vh}}'
  ].join('');

  var history = [];
  var state = { open: false, busy: false, offline: false, turns: 0, firstTyped: '', chip: '', returnFocus: null };
  var els = {};

  function redact(s) {
    return String(s)
      .replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[number removed]')
      .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[number removed]');
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // Bot text goes in as text nodes. Only known site paths, the phone number and
  // the booking link become links. Anything else stays plain text.
  function richText(p, text) {
    var last = 0;
    String(text).replace(LINK_RE, function (m, _g, idx) {
      if (idx > last) p.appendChild(document.createTextNode(text.slice(last, idx)));
      var a = el('a', null, m);
      if (m === PHONE) a.href = TEL;
      else if (m === BOOK) { a.href = BOOK; a.target = '_blank'; a.rel = 'noopener'; }
      else a.href = LINKS[m] || m;
      p.appendChild(a);
      last = idx + m.length;
      return m;
    });
    if (last < text.length) p.appendChild(document.createTextNode(text.slice(last)));
  }

  function build() {
    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    var panel = el('div', 'sc');
    panel.id = 'scPanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'scTitle');
    panel.hidden = true;

    var head = el('div', 'sc-head');
    var hx = el('div');
    var title = el('b', null, 'Ask AGIT');
    title.id = 'scTitle';
    hx.appendChild(title);
    hx.appendChild(el('p', null, 'AI assistant. Please do not share account numbers, passwords or ID numbers.'));
    var x = el('button', 'sc-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close chat');
    head.appendChild(hx);
    head.appendChild(x);

    var log = el('div', 'sc-log');
    log.setAttribute('aria-live', 'polite');

    var form = el('form', 'sc-in');
    var lab = el('label', 'sc-sr', 'Your question');
    lab.setAttribute('for', 'scInput');
    var input = el('input');
    input.id = 'scInput';
    input.maxLength = MAX_CHARS;
    input.autocomplete = 'off';
    input.placeholder = 'Ask a follow-up';
    input.setAttribute('enterkeyhint', 'send');
    var send = el('button', null, '→');
    send.type = 'submit';
    send.setAttribute('aria-label', 'Send');
    form.appendChild(lab);
    form.appendChild(input);
    form.appendChild(send);

    var foot = el('div', 'sc-foot');
    var quote = el('button', 'sc-quote', 'Get my quote');
    quote.type = 'button';
    var call = el('a', 'sc-call', 'Call ' + PHONE);
    call.href = TEL;
    foot.appendChild(quote);
    foot.appendChild(call);

    panel.appendChild(head);
    panel.appendChild(log);
    panel.appendChild(form);
    panel.appendChild(foot);
    document.body.appendChild(panel);

    els = { panel: panel, log: log, form: form, input: input, send: send, quote: quote, x: x };

    x.addEventListener('click', close);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var v = input.value;
      input.value = '';
      ask(v);
    });
    quote.addEventListener('click', handoff);
    log.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a') : null;
      if (a && (a.getAttribute('href') || '').charAt(0) === '#') close();
    });
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
  }

  function open() {
    if (!els.panel) build();
    if (!state.open) {
      state.returnFocus = document.activeElement;
      els.panel.hidden = false;
      state.open = true;
      track('chat_open');
    }
    els.input.focus({ preventScroll: true });
  }

  function close() {
    if (!state.open) return;
    els.panel.hidden = true;
    state.open = false;
    if (state.returnFocus && state.returnFocus.focus) state.returnFocus.focus({ preventScroll: true });
  }

  function add(who, text, note) {
    var row = el('div', 'sc-msg ' + (who === 'me' ? 'sc-me' : 'sc-bot'));
    var p = el('p');
    if (who === 'me') p.textContent = text;
    else richText(p, text);
    row.appendChild(p);
    if (note) row.appendChild(el('span', 'sc-note', note));
    els.log.appendChild(row);
    els.log.scrollTop = els.log.scrollHeight;
    return row;
  }

  function track(name, params) {
    try { if (window.gtag) window.gtag('event', name, params || {}); } catch (e) {}
  }

  function ask(q, opts) {
    opts = opts || {};
    q = String(q || '').trim().slice(0, MAX_CHARS);
    if (!q || state.busy) return;
    if (opts.chip) state.chip = opts.chip;
    else if (!state.firstTyped) state.firstTyped = redact(q);
    if (state.offline && !PREVIEW) return handoff();
    open();
    if (state.turns >= MAX_USER_TURNS) {
      add('bot', 'For anything more, the quickest path is a quick quote or a call at ' + PHONE + '.');
      return;
    }
    var clean = redact(q);
    state.turns += 1;
    add('me', clean);
    track(opts.chip ? 'chat_quick_reply' : 'chat_message', opts.chip ? { label: opts.chip } : {});
    if (state.offline) return offlineReply(opts.chip);
    history.push({ role: 'user', content: clean });
    send(opts.chip);
  }

  function send(chip) {
    state.busy = true;
    els.send.disabled = true;
    var typing = add('bot', 'One sec.');
    typing.classList.add('sc-typing');
    var ctl = window.AbortController ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 30000) : null;
    fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: history }),
      signal: ctl ? ctl.signal : undefined
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
      })
      .then(function (res) {
        typing.remove();
        if (res.status === 200 && res.body.reply) {
          add('bot', res.body.reply);
          history.push({ role: 'assistant', content: String(res.body.reply).slice(0, 1500) });
        } else if (res.status === 429) {
          history.pop();
          add('bot', 'That is a lot of questions at once. Try again in a minute, or tap Get my quote.');
        } else if (res.status === 400 && res.body.error) {
          history.pop();
          add('bot', res.body.error);
        } else if (res.status === 502 && res.body.reply) {
          history.pop();
          add('bot', res.body.reply);
        } else {
          history.pop();
          goOffline(chip);
        }
      })
      .catch(function () {
        typing.remove();
        history.pop();
        goOffline(chip);
      })
      .then(function () {
        if (timer) clearTimeout(timer);
        state.busy = false;
        els.send.disabled = false;
      });
  }

  function goOffline(chip) {
    state.offline = true;
    // Live site: no assistant available, so take the visitor straight to the
    // quote form with their question kept. The preview shows sample answers.
    if (!PREVIEW) return handoff();
    offlineReply(chip);
  }

  function offlineReply(chip) {
    if (PREVIEW) {
      if (chip && SAMPLES[chip]) {
        add('bot', SAMPLES[chip], 'Sample answer for this preview. Live answers come from Grok when the new site launches.');
      } else {
        add('bot', 'Live answers turn on when the new site launches. For now, tap Get my quote and an advisor will follow up within one business day.', 'Preview');
      }
      return;
    }
    add('bot', 'Our assistant is offline right now. The quickest path is a quick quote, or call ' + PHONE + '.');
  }

  function handoff() {
    track('chat_get_quote');
    close();
    if (typeof window.siteChatHandoff === 'function') {
      window.siteChatHandoff({ text: state.firstTyped, chip: state.chip });
    } else {
      location.href = '/quote';
    }
  }

  window.SiteChat = { ask: ask, open: open, close: close };
})();
