/* Maren — "Never Miss a Customer" demo chat engine (hotel edition).
   100% client-side. No network calls, no tracking. Works from file:// .
   Leads are persisted to localStorage (simulated owner dashboard).
   Test hooks: ?fast=1 skips delays; window.__maya exposes state + send();
   window.__getLeads/__clearLeads expose and reset the persisted leads. */
(function () {
  'use strict';

  var qs = new URLSearchParams(location.search);
  var FAST = qs.get('fast') === '1';

  /* ---------- business profile (personalizable via ?biz= etc.) ---------- */
  var BIZ = {
    name:    qs.get('biz')     || 'Willowmere Hotel',
    tagline: qs.get('tagline') || 'Boutique Stays & Riverwalk Retreat',
    city:    qs.get('city')    || 'San Antonio, TX',
    address: qs.get('addr') || qs.get('address') || '718 E Commerce St, San Antonio, TX 78205',
    phone:   qs.get('phone')   || '(210) 555-0147',
    host: 'Maren'
  };
  // short ref prefix from the name's initials, e.g. "Willowmere Hotel" -> "WH"
  BIZ.refPrefix = (BIZ.name.split(/\s+/).map(function (w) { return w.charAt(0); }).filter(function (c) { return /[A-Za-z]/.test(c); }).join('').slice(0, 2).toUpperCase()) || 'WH';

  /* apply personalization to the page */
  function personalize() {
    document.querySelectorAll('[data-biz="name"]').forEach(function (el) { el.textContent = BIZ.name; });
    document.querySelectorAll('[data-biz="tagline"]').forEach(function (el) { el.textContent = BIZ.tagline; });
    document.querySelectorAll('[data-biz="city"]').forEach(function (el) { el.textContent = BIZ.city; });
    document.querySelectorAll('[data-biz="address"]').forEach(function (el) { el.textContent = BIZ.address; });
    document.querySelectorAll('[data-biz="phone"]').forEach(function (el) { el.textContent = BIZ.phone; });
    /* tap-to-call binding (fleet standard, 2026-10-15): every tel: CTA follows ?phone=,
       digits-only in the href so an injected param can't smuggle markup/JS. */
    document.querySelectorAll('#call-cta, a[data-biz="phone"]').forEach(function (el) {
      el.setAttribute('href', 'tel:' + String(BIZ.phone).replace(/[^+\d]/g, ''));
    });
    document.querySelectorAll('[data-biz="host"]').forEach(function (el) { el.textContent = BIZ.host; });
    document.querySelectorAll('[data-biz="host-initial"]').forEach(function (el) { el.textContent = BIZ.host.charAt(0); });
    document.title = BIZ.name + ' — ' + BIZ.tagline + ' | ' + BIZ.city;
  }
  /* ---------- deep personalization: ?services= ?hours= ----------
     services: pipe-separated REAL service names -> rendered into the services grid (max 8).
     hours: pipe-separated "Day(s): time" pairs -> rendered into the hours table (max 6).
     Graceful fallback: the page keeps its built-in fictional content when a param is absent. */
  function dpEsc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function deepPersonalize() {
    var svc = qs.get('services');
    if (svc) {
      var items = svc.split('|').map(function (s) { return s.trim(); }).filter(function (s) { return s; }).slice(0, 8);
      var grid = document.querySelector('#services .menu-grid, #menu .menu-grid, #rooms .menu-grid, #practice .menu-grid, #services .cards');
      if (grid && items.length) {
        var isCards = grid.classList.contains('cards');
        grid.innerHTML = items.map(function (name) {
          var n = dpEsc(name);
          if (isCards) {
            return '<div class="card"><div class="ico">&#10003;</div><h3>' + n + '</h3>' +
              '<p>Offered at ' + dpEsc(BIZ.name) + ' &mdash; chat below for details &amp; pricing.</p></div>';
          }
          return '<div class="menu-card"><div class="cat">Service</div><h3>' + n + '</h3>' +
            '<p>Offered at ' + dpEsc(BIZ.name) + ' &mdash; ask ' + dpEsc(BIZ.host) + ' below for details &amp; pricing.</p></div>';
        }).join('');
      }
    }
    var hrs = qs.get('hours');
    if (hrs) {
      var rows = hrs.split('|').map(function (s) { return s.trim(); }).filter(function (s) { return s; }).slice(0, 6);
      var table = document.querySelector('table.hours') || document.querySelector('#visit table');
      if (table && rows.length) {
        var chatCell = null;
        Array.prototype.forEach.call(table.rows, function (r) {
          if (/chat/i.test(r.textContent) && r.cells[1]) chatCell = r.cells[1].innerHTML;
        });
        var html = rows.map(function (r) {
          var i = r.indexOf(':');
          var day = (i > 0 ? r.slice(0, i) : r).trim();
          var time = (i > 0 ? r.slice(i + 1) : '').trim();
          return '<tr><td>' + dpEsc(day) + '</td><td>' + dpEsc(time) + '</td></tr>';
        }).join('');
        if (chatCell) html += '<tr><td>Chat with ' + dpEsc(BIZ.host) + '</td><td>' + chatCell + '</td></tr>';
        table.innerHTML = html;
      }
    }
  }


  /* ---------- dom ---------- */
  var panel, msgs, chipsBox, input, bubble, unread, closeBtn;
  var opened = false, autoOpened = false, greeted = false;

  /* conversation state */
  var S = {
    mode: 'idle',          // idle | booking | afterhours | review | quiz | eventquiz | prepquiz | spaquiz | loyaltyquiz | weekendquiz | businessquiz | petquiz | honeymoonquiz | staycationquiz | workcationquiz | sleepquiz
    step: 0,
    booking: {},
    ah: {},
    quiz: {},
    eventquiz: {},
    prepquiz: {},
    spaquiz: {},
    loyaltyquiz: {},
    weekendquiz: {},
    businessquiz: {},
    petquiz: {},
    honeymoonquiz: {},
    staycationquiz: {},
    workcationquiz: {},
    sleepquiz: {},
    lastTopic: null
  };

  function $(id) { return document.getElementById(id); }

  function delay(ms) {
    return new Promise(function (res) { setTimeout(res, FAST ? 0 : ms); });
  }

  function scrollDown() { msgs.scrollTop = msgs.scrollHeight; }

  function el(tag, cls, html) {
    var d = document.createElement(tag);
    if (cls) d.className = cls;
    if (html !== undefined) d.innerHTML = html;
    return d;
  }

  /* ---------- rendering ---------- */
  function addUser(text) {
    var row = el('div', 'mrow user');
    row.appendChild(el('div', 'bubble', escapeHtml(text)));
    msgs.appendChild(row); scrollDown();
  }

  function addBot(html, opts) {
    var row = el('div', 'mrow bot');
    row.appendChild(el('div', 'mavatar', BIZ.host.charAt(0)));
    var b = el('div', 'bubble', html);
    row.appendChild(b);
    msgs.appendChild(row);
    if (opts && opts.notice) b.classList.add('notice');
    scrollDown();
    return b;
  }

  function addNotice(html) {
    var row = el('div', 'mrow bot');
    row.appendChild(el('div', 'notice', html));
    row.style.maxWidth = '100%';
    msgs.appendChild(row); scrollDown();
  }

  function addDashCard(rows) {
    var row = el('div', 'mrow bot');
    var card = el('div', 'dashcard');
    card.appendChild(el('div', 'dl-head', '&#128203; Saved to your dashboard'));
    rows.forEach(function (r) {
      card.appendChild(el('div', 'dl-row', '<span>' + r[0] + ':</span> <b>' + escapeHtml(r[1]) + '</b>'));
    });
    row.appendChild(card);
    row.style.maxWidth = '100%';
    msgs.appendChild(row); scrollDown();
  }

  function showTyping() {
    var row = el('div', 'mrow bot', '');
    row.id = 'maya-typing-row';
    row.appendChild(el('div', 'mavatar', BIZ.host.charAt(0)));
    var b = el('div', 'bubble typing', '<i></i><i></i><i></i>');
    row.appendChild(b);
    msgs.appendChild(row); scrollDown();
  }
  function hideTyping() {
    var t = $('maya-typing-row');
    if (t) t.remove();
  }

  function setChips(list) {
    chipsBox.innerHTML = '';
    (list || []).forEach(function (c) {
      var btn = el('button', 'chip', c.label);
      btn.type = 'button';
      btn.addEventListener('click', function () { userSays(c.value || c.label, c.silent); });
      chipsBox.appendChild(btn);
    });
    scrollDown();
  }

  function showStars() {
    chipsBox.innerHTML = '';
    var wrap = el('div', 'stars-row');
    for (var i = 1; i <= 5; i++) {
      (function (n) {
        var s = el('button', 'star-btn', '&#11088;');
        s.type = 'button';
        s.setAttribute('aria-label', n + ' star' + (n > 1 ? 's' : ''));
        s.addEventListener('click', function () { pickStars(n); });
        wrap.appendChild(s);
      })(i);
    }
    chipsBox.appendChild(wrap);
    scrollDown();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- bot speech ---------- */
  function say(html, chips, opts) {
    showTyping();
    var wait = Math.min(700 + html.length * 6, 1900);
    return delay(wait).then(function () {
      hideTyping();
      addBot(html);
      setChips(chips);
    });
  }

  function sayMany(items) {
    // items: [{html, chips, notice}]
    var p = Promise.resolve();
    items.forEach(function (it) {
      p = p.then(function () {
        showTyping();
        var wait = Math.min(600 + (it.html || '').length * 5, 1700);
        return delay(wait).then(function () {
          hideTyping();
          if (it.dash) { addDashCard(it.dash); }
          else if (it.notice) { addNotice(it.html); }
          else { addBot(it.html); }
          setChips(it.chips);
        });
      });
    });
    return p;
  }

  /* ---------- helpers ---------- */
  function makeRef() {
    var chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    var r = '';
    for (var i = 0; i < 5; i++) r += chars.charAt(Math.floor(Math.random() * chars.length));
    return BIZ.refPrefix + '-' + r;
  }

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  /* tap-to-call link for chat flows — href bound to ?phone= (digits-only, XSS-safe),
     display text escaped like everything else. */
  function callLinkHtml() {
    var href = 'tel:' + String(BIZ.phone).replace(/[^+\d]/g, '');
    return '<a class="call-link" href="' + escapeHtml(href) + '">&#128222; Call ' + escapeHtml(BIZ.phone) + '</a>';
  }

  /* word-start keyword match: "parking" must not trigger the "king" room
     keyword, "located" must not trigger the "cat" amenities keyword.
     Prefix keywords like 'reserv'/'schedul'/'availab' still match
     'reservation'/'schedule'/'availability'; phrases keep substring match. */
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  function has(t) {
    var words = Array.prototype.slice.call(arguments, 1);
    return words.some(function (w) {
      return new RegExp('(^|[^a-z])' + escRe(w)).test(t);
    });
  }

  /* Simulated owner dashboard: leads persist in the browser (localStorage).
     A real client build syncs these to the hotel's CRM / booking system. */
  var LEAD_KEY = 'nmc_hotel_leads';
  var leads = [];
  try { leads = JSON.parse(localStorage.getItem(LEAD_KEY) || '[]'); } catch (e) { leads = []; }
  function saveLead(l) {
    l.at = new Date().toISOString(); l.biz = BIZ.name;
    leads.push(l);
    try { localStorage.setItem(LEAD_KEY, JSON.stringify(leads)); } catch (e) {}
    renderInbox(); /* keep the prospect-visible inbox panel live */
  }

  /* ---------- captured-leads inbox preview (prospect-visible panel) ----------
     The after-hours card promises "Saved to your dashboard" — this panel makes
     that claim visible on the page. Reads localStorage only, everything escaped. */
  var inboxEls = null;
  function inboxDom() {
    if (!inboxEls) {
      var panel = document.getElementById('inbox-panel');
      var list = document.getElementById('inbox-list');
      var toggle = document.getElementById('inbox-toggle');
      var count = document.getElementById('inbox-count');
      if (!panel || !list || !toggle) return null;
      inboxEls = { panel: panel, list: list, toggle: toggle, count: count };
    }
    return inboxEls;
  }
  function fmtLeadTime(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return iso || '';
      return d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    } catch (e) { return iso || ''; }
  }
  function renderInbox() {
    var dom = inboxDom();
    if (!dom) return;
    if (dom.count) dom.count.textContent = String(leads.length);
    if (!leads.length) {
      dom.list.innerHTML = '<div class="inbox-empty"><b>No leads yet.</b><br>' +
        'Try the &#127769; 11:42 PM after-hours flow in the chat &mdash; the captured lead will appear right here.</div>';
      return;
    }
    dom.list.innerHTML = leads.slice().reverse().map(function (l) {
      var when = l.at
        ? '<time datetime="' + escapeHtml(l.at) + '">' + escapeHtml(fmtLeadTime(l.at)) + '</time>'
        : '&mdash;';
      var detail = (l.details && l.details !== '—' && l.details !== '-')
        ? '<div class="lead-detail">&ldquo;' + escapeHtml(l.details) + '&rdquo;</div>'
        : '';
      return '<div class="lead-row">' +
        '<span class="lead-name">' + escapeHtml(l.name || '—') + '</span>' +
        '<span class="lead-tag">' + escapeHtml(l.topic || 'Lead') + '</span>' +
        '<span class="lead-phone">' + escapeHtml(l.phone || '—') + '</span>' +
        '<span class="lead-src">' + escapeHtml(l.source || '') + '</span>' +
        '<div class="lead-when">Captured ' + when + '</div>' +
        detail +
        '</div>';
    }).join('');
  }

  /* ---------- intent answers ---------- */
  function roomsHtml() {
    return 'Here\'s what we have &mdash; no resort fees, ever: &#127976;<br><br>' +
      '<b>Rooms:</b><br>&middot; Standard Queen &mdash; from <b>$119</b>/night<br>' +
      '&middot; <b>Deluxe King</b> &mdash; from <b>$149</b>/night (our most-loved)<br>' +
      '&middot; Patio Room (pet-friendly) &mdash; from <b>$159</b>/night<br>' +
      '&middot; Courtyard Loft &mdash; from <b>$179</b>/night<br>' +
      '&middot; Family Suite &mdash; from <b>$219</b>/night<br>' +
      '&middot; <b>Riverwalk Suite</b> &mdash; from <b>$289</b>/night<br><br>' +
      'Every room includes free Wi-Fi, smart TV, rain shower, and coffee. Which one catches your eye?';
  }

  function amenitiesHtml() {
    return 'Plenty to enjoy here: &#127774;<br><br>' +
      '&middot; <b>Rooftop pool</b> (open till 10 PM)<br>' +
      '&middot; Fitness center, open 24/7<br>' +
      '&middot; <b>Hot breakfast included</b> &mdash; 6:30 to 10 AM<br>' +
      '&middot; <b>Free parking</b> on site<br>' +
      '&middot; <b>Pet-friendly</b> rooms (Patio Rooms)<br>' +
      '&middot; Front desk 7 AM &ndash; 10 PM, and I\'m here 24/7<br><br>' +
      'Want me to check tonight\'s availability?';
  }

  function policiesHtml() {
    return 'The fine print &mdash; without the fine print: &#128220;<br><br>' +
      '<b>Check-in:</b> 3 PM &middot; <b>Check-out:</b> 11 AM<br>' +
      '<b>Cancellation:</b> free until 24 hours before arrival<br>' +
      '<b>Pets:</b> welcome in Patio Rooms ($35/night pet fee)<br>' +
      '<b>Parking:</b> free &middot; <b>Wi-Fi:</b> free &middot; <b>Resort fees:</b> none, ever.<br><br>' +
      'Ready to lock in your dates?';
  }

  function defaultChips() {
    return [
      { label: '&#127976; Rooms & rates' },
      { label: '&#128197; Book a room' },
      { label: '&#127769; After-hours demo' },
      { label: '&#11088; Rate your stay' },
      { label: '&#129512; 60-sec room match quiz', value: 'quiz' },
      { label: '&#127881; 60-sec event & group quiz', value: 'event quiz' },
      { label: '&#128203; 60-sec stay-prep quiz', value: 'prep quiz' },
      { label: '&#127869; 60-sec spa & dining quiz', value: 'spa quiz' },
      { label: '&#127941; 60-sec loyalty perks quiz', value: 'loyalty quiz' },
      { label: '&#127958; 60-sec weekend getaway quiz', value: 'weekend quiz' },
      { label: '&#128188; 60-sec business-stay quiz', value: 'business quiz' },
      { label: '&#128062; 60-sec pet-friendly stay quiz', value: 'pet quiz' },
      { label: '&#128141; 60-sec honeymoon quiz', value: 'honeymoon quiz' },
      { label: '&#127796; 60-sec staycation quiz', value: 'staycation quiz' },
      { label: '&#128187; 60-sec workcation quiz', value: 'workcation quiz' },
      { label: '&#127769; 60-sec sleep quiz', value: 'sleep quiz' }
    ];
  }

  function greet() {
    greeted = true;
    return say(
      'Welcome to <b>' + escapeHtml(BIZ.name) + '</b>! I\'m <b>' + escapeHtml(BIZ.host) + '</b>, your concierge. &#127976;<br><br>' +
      'Ask me about <b>rooms</b>, <b>rates</b>, <b>amenities</b> or <b>policies</b> &mdash; or I can <b>book your room</b> right now. How can I help?',
      defaultChips()
    );
  }

  /* ---------- flows ---------- */
  var ROOMS = ['Standard Queen', 'Deluxe King', 'Riverwalk Suite', 'Family Suite', 'Patio Room', 'Courtyard Loft'];

  function startBooking() {
    S.mode = 'booking'; S.step = 0; S.booking = {};
    return say('Wonderful &mdash; let\'s find your room. <b>Which room type</b> would you like?',
      ROOMS.map(function (r) { return { label: r }; }));
  }

  function bookingStep(text) {
    var t = text.toLowerCase().trim();
    if (S.step === 0) {
      var room = 'Deluxe King';
      for (var i = 0; i < ROOMS.length; i++) {
        if (t.indexOf(ROOMS[i].toLowerCase().split(' ')[0]) !== -1 || t.indexOf(ROOMS[i].toLowerCase()) !== -1) { room = ROOMS[i]; break; }
      }
      S.booking.room = room; S.step = 1;
      return say('<b>' + escapeHtml(room) + '</b> &mdash; excellent choice. <b>What name</b> should I hold it under?');
    }
    if (S.step === 1) {
      var name = text.trim();
      if (name.length < 2 || name.length > 40) {
        return say('And the <b>name</b> for the reservation?');
      }
      S.booking.name = name; S.step = 2;
      return say('Thanks, ' + escapeHtml(cap(name.split(' ')[0])) +
        '! Want a <b>text reminder</b> before check-in? Drop your number &mdash; or skip it.',
        [{ label: 'Skip', value: 'skip' }]);
    }
    if (S.step === 2) {
      var digits = t.replace(/\D/g, '');
      if (t !== 'skip' && digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(or tap Skip)</i>',
          [{ label: 'Skip', value: 'skip' }]);
      }
      if (t !== 'skip') S.booking.phone = text.trim();
      S.step = 3;
      return say('<b>When are you checking in?</b>',
        [{ label: 'Tonight' }, { label: 'Tomorrow' }, { label: 'This Friday' }, { label: 'Next Saturday' }]);
    }
    if (S.step === 3) {
      var day = 'Tomorrow';
      var dm = t.match(/tonight|today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday/);
      if (dm) day = cap(dm[0]);
      S.booking.day = day; S.step = 4;
      return say('<b>' + escapeHtml(day) + '</b> &mdash; noted. And <b>how many nights?</b>',
        [{ label: '1 night' }, { label: '2 nights' }, { label: '3 nights' }, { label: '5 nights' }]);
    }
    if (S.step === 4) {
      var nm = t.match(/\d+/);
      if (!nm) {
        return say('How many <b>nights</b> will you be staying? <i>(e.g. 2 nights)</i>',
          [{ label: '1 night' }, { label: '2 nights' }, { label: '3 nights' }]);
      }
      var nights = nm[0];
      var ref = makeRef();
      S.booking.ref = ref;
      var line = '<b>&#9989; You\'re booked!</b><br><br><b>' + escapeHtml(S.booking.room) + '</b> &middot; ' +
        escapeHtml(S.booking.day) + ' &middot; <b>' + escapeHtml(nights) + ' night' + (nights === '1' ? '' : 's') + '</b><br>Guest: <b>' + escapeHtml(S.booking.name) + '</b><br>' +
        'Reservation: <span class="ref">' + ref + '</span><br><br>';
      if (S.booking.phone) line += 'We\'ll text your reminder. ';
      line += 'Check-in is at 3 PM &mdash; we\'ll have everything ready. Anything else I can help with?<br><br>Prefer to talk it through? ' + callLinkHtml();
      S.mode = 'idle'; S.step = 0;
      return say(line, [{ label: '&#127976; Rooms & rates' }, { label: '&#128220; Policies' }]);
    }
  }

  function startAfterHours() {
    S.mode = 'afterhours'; S.step = 0; S.ah = {};
    return sayMany([
      {
        notice: true,
        html: '&#127769; <b>It\'s 11:42 PM</b> &mdash; we\'re closed right now, but I\'m ' + escapeHtml(BIZ.host) +
          ', ' + escapeHtml(BIZ.name) + '\'s concierge, and I\'m still here. <b>No traveler waits till morning.</b>'
      },
      { html: 'Looking for a room tonight? Leave your <b>name</b> and I\'ll make sure the morning team follows up first thing &mdash; late arrivals always get priority.' }
    ]);
  }

  function afterHoursStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      if (t.length < 2 || t.length > 40 || /\d/.test(t)) {
        return say('What <b>name</b> should I save this under?');
      }
      S.ah.name = t; S.step = 1;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> for the morning team to reach you?');
    }
    if (S.step === 1) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.ah.phone = t; S.step = 2;
      return say('Got it. Briefly &mdash; <b>what do you need?</b> <i>(e.g. "room tonight", "late check-in")</i>',
        [{ label: 'Room tonight', value: 'Room tonight' }, { label: 'Late check-in', value: 'Late check-in' }, { label: 'Skip', value: 'skip' }]);
    }
    if (S.step === 2) {
      S.ah.need = (t === 'skip') ? 'General inquiry' : t;
      /* persist the captured lead — the "Saved to your dashboard" card is real */
      saveLead({ name: S.ah.name, phone: S.ah.phone, need: S.ah.need, captured: '11:42 PM (after hours)', topic: 'After-hours lead', details: S.ah.need, source: 'after-hours 11:42 PM' });
      S.mode = 'idle'; S.step = 0;
      return sayMany([
        { html: '<b>&#9989; Saved!</b> The morning team will reach out <b>first thing</b> &mdash; late-night inquiries get first pick of available rooms. No need to refresh booking sites till dawn wondering if anyone saw your message.' },
        {
          dash: [
            ['New lead', S.ah.name],
            ['Phone', S.ah.phone],
            ['Need', S.ah.need],
            ['Captured', '11:42 PM (after hours)']
          ]
        },
        {
          html: 'That\'s the whole point &mdash; <b>every midnight booking inquiry becomes a morning reservation</b>, not a guest lost to the hotel down the street. Anything else tonight?',
          chips: defaultChips()
        }
      ]);
    }
  }

  function startReview() {
    S.mode = 'review'; S.step = 0;
    return say('We\'d love to hear it &mdash; <b>how was your stay?</b> Tap the stars:').then(function () {
      showStars();
    });
  }

  function pickStars(n) {
    chipsBox.innerHTML = '';
    addUser('\u2B50'.repeat(n));
    if (n === 5) {
      S.mode = 'idle';
      say('That made our whole team smile! &#128525;<br><br>Would you <b>share that on Google</b>? It genuinely keeps a local hotel like ours thriving.',
        [{ label: 'Not now', value: 'not now' }]).then(function () {
          var row = document.querySelector('#maya-msgs .mrow.bot:last-child .bubble');
          if (row) {
            var a = document.createElement('a');
            a.className = 'gbtn'; a.href = 'https://www.google.com/maps'; a.target = '_blank'; a.rel = 'noopener';
            a.textContent = '\u2B50 Leave a Google review';
            row.appendChild(document.createElement('br'));
            row.appendChild(a); scrollDown();
          }
        });
    } else {
      S.mode = 'review'; S.step = 1;
      say('Thank you for being honest &mdash; that\'s how we get better. <b>What could we do better</b> next time?');
    }
  }

  function reviewStep(text) {
    S.mode = 'idle'; S.step = 0;
    /* 1-4 star feedback is private — persisted as a lead, like the salon/dental/med-spa standard */
    saveLead({ name: '(review feedback)', phone: '\u2014', topic: 'Private feedback', details: text.trim(), source: 'review routing' });
    return say('<b>Noted &mdash; truly.</b> Our general manager will personally follow up on this.<br><br>' +
      'We\'d love a second chance to earn those last stars. Can I book you a room for your next visit?',
      [{ label: '&#128197; Book a room' }, { label: 'No thanks', value: 'no thanks' }]);
  }

  /* ---------- 60-second room match quiz (lead-capture pilot, fleet pattern 2026-10-20) ----------
     HONESTY (hard rule): Maren NEVER invents room numbers, availability, or nightly rates —
     the quiz promises a handpicked room shortlist + best-rate quote, never a fabricated room. */
  var QUIZ_OCCASIONS = ['Business trip', 'Family getaway', 'Romantic escape', 'Event / wedding'];
  var QUIZ_ROOMS = ['Standard', 'Deluxe king', 'Family suite', 'Top-floor suite'];

  function canonChoice(t, options) {
    var tl = t.toLowerCase();
    for (var i = 0; i < options.length; i++) {
      if (tl === options[i].toLowerCase()) return options[i];
    }
    return t.trim().slice(0, 60); /* free text accepted, length-capped */
  }

  function startQuiz() {
    S.mode = 'quiz'; S.step = 0; S.quiz = {};
    return say('<b>&#129512; The 60-second room match quiz!</b><br><br>' +
      'Tell me how you travel and I&rsquo;ll build your <b>room profile</b> &mdash; then Maren will handpick rooms that fit plus a best-rate quote, sent straight to your phone. No spam, no guesswork.<br><br>' +
      '<b>First: what brings you to ' + escapeHtml(BIZ.name) + '?</b>',
      QUIZ_OCCASIONS.map(function (o) { return { label: o }; }));
  }

  function quizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.quiz.occasion = canonChoice(t, QUIZ_OCCASIONS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.quiz.occasion) + '</b>. &#129512;<br><br><b>When are you thinking of visiting?</b> <i>(e.g. Dec 12&ndash;15)</i>');
    }
    if (S.step === 1) {
      S.quiz.dates = canonChoice(t, []); S.step = 2;
      return say('<b>' + escapeHtml(S.quiz.dates) + '</b> &mdash; noted. &#129512;<br><br><b>Which room style sounds like you?</b>',
        QUIZ_ROOMS.map(function (r) { return { label: r }; }));
    }
    if (S.step === 2) {
      S.quiz.style = canonChoice(t, QUIZ_ROOMS); S.step = 3;
      return say('Love it &mdash; <b>' + escapeHtml(S.quiz.style) + '</b> it is. &#129512;<br><br><b>What&rsquo;s your name</b> for the room profile?');
    }
    if (S.step === 3) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the room profile?');
      }
      S.quiz.name = t; S.step = 4;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your handpicked rooms to?');
    }
    if (S.step === 4) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.quiz.phone = t; S.step = 5;
      return finishQuiz();
    }
  }

  function finishQuiz() {
    var q = S.quiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Room-match quiz — qualified lead',
      details: 'Occasion ' + q.occasion + ' · Dates ' + q.dates + ' · Room style ' + q.style,
      source: 'room quiz'
    });
    S.mode = 'idle'; S.step = 0; S.quiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#129512;<br><br>Here&rsquo;s your room profile:' },
      {
        dash: [
          ['Occasion', q.occasion],
          ['Dates', q.dates],
          ['Room style', q.style]
        ]
      },
      {
        html: '<b>Maren</b> will handpick rooms that fit + a best-rate quote &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every late-night inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second event & group quiz (fleet second-quiz port, 2026-10-26) ----------
     The room-match quiz + room booking cover individual stays; this covers the other
     half of the niche — events and group stays. HONESTY (hard rule): Maren NEVER
     invents venue capacity, room-block rates, availability, packages, or catering
     prices — the quiz promises an events-team callback + a group-rate quote ONLY. */
  var EVENT_TYPES = ['Wedding', 'Conference', 'Family reunion', 'Corporate retreat'];
  var EVENT_GUESTS = ['Under 20', '20–50', '50–100', '100+'];

  function startEventQuiz() {
    S.mode = 'eventquiz'; S.step = 0; S.eventquiz = {};
    return say('<b>&#127881; The 60-second event & group quiz!</b><br><br>' +
      'Planning something big? Tell me about your event and I&rsquo;ll build your <b>event profile</b> &mdash; then our events team will call you back with a group-rate quote for your dates. No spam, no guesswork.<br><br>' +
      '<b>First: what kind of event are you planning?</b>',
      EVENT_TYPES.map(function (o) { return { label: o }; }));
  }

  function eventQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.eventquiz.event = canonChoice(t, EVENT_TYPES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.eventquiz.event) + '</b>. &#127881;<br><br><b>How many guests are you expecting?</b>',
        EVENT_GUESTS.map(function (g) { return { label: g }; }));
    }
    if (S.step === 1) {
      S.eventquiz.guests = canonChoice(t, EVENT_GUESTS); S.step = 2;
      return say('<b>' + escapeHtml(S.eventquiz.guests) + '</b> guests &mdash; noted. &#127881;<br><br><b>What dates are you looking at?</b> <i>(e.g. June 12&ndash;14)</i>');
    }
    if (S.step === 2) {
      S.eventquiz.dates = canonChoice(t, []); S.step = 3;
      return say('<b>' + escapeHtml(S.eventquiz.dates) + '</b> &mdash; noted. &#127881;<br><br><b>What&rsquo;s your name</b> for the event profile?');
    }
    if (S.step === 3) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the event profile?');
      }
      S.eventquiz.name = t; S.step = 4;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> for our events team to reach you?');
    }
    if (S.step === 4) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.eventquiz.phone = t; S.step = 5;
      return finishEventQuiz();
    }
  }

  function finishEventQuiz() {
    var q = S.eventquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Event quiz — qualified lead',
      details: 'Event ' + q.event + ' · Guests ' + q.guests + ' · Dates ' + q.dates,
      source: 'event quiz'
    });
    S.mode = 'idle'; S.step = 0; S.eventquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127881;<br><br>Here&rsquo;s your event profile:' },
      {
        dash: [
          ['Event', q.event],
          ['Guests', q.guests],
          ['Dates', q.dates]
        ]
      },
      {
        html: 'Our <b>events team</b> will call you back with a group-rate quote for your event. ' +
          'That&rsquo;s the whole point &mdash; <b>every group inquiry becomes a booked event</b>, not a party lost to the venue down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second stay-prep quiz (fleet consult-prep port, 2026-10-30) ----------
     The room-match quiz covers room choice and the event quiz covers group stays;
     this covers the stay itself — prior experience + what matters most — so Maren
     can prep a stay around the guest's priority. HONESTY (hard rule): Maren NEVER
     invents room numbers, rates, availability, packages, or guarantees — the quiz
     promises a personalized stay plan built around the visitor's priority + what
     to have ready for arrival, ONLY. */
  var PREP_PRIORS = ['First stay with us', 'Stayed before', 'Frequent guest'];
  var PREP_PRIORITIES = ['Best rate', 'Quiet room', 'Early check-in', 'Family-friendly'];

  function startPrepQuiz() {
    S.mode = 'prepquiz'; S.step = 0; S.prepquiz = {};
    return say('<b>&#128203; The 60-second stay-prep quiz!</b><br><br>' +
      'Tell me about your stay and I&rsquo;ll build your <b>stay-prep profile</b> &mdash; then Maren will build a personalized stay plan around your priority, plus what to have ready for arrival. No spam, no guesswork.<br><br>' +
      '<b>First: have you stayed with us before?</b>',
      PREP_PRIORS.map(function (o) { return { label: o }; }));
  }

  function prepQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.prepquiz.prior = canonChoice(t, PREP_PRIORS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.prepquiz.prior) + '</b>. &#128203;<br><br><b>What matters most for this stay?</b>',
        PREP_PRIORITIES.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.prepquiz.priority = canonChoice(t, PREP_PRIORITIES); S.step = 2;
      return say('<b>' + escapeHtml(S.prepquiz.priority) + '</b> &mdash; noted. &#128203;<br><br><b>What&rsquo;s your name</b> for the stay-prep profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the stay-prep profile?');
      }
      S.prepquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your stay plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.prepquiz.phone = t; S.step = 4;
      return finishPrepQuiz();
    }
  }

  function finishPrepQuiz() {
    var q = S.prepquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Stay-prep quiz — qualified lead',
      details: 'Prior ' + q.prior + ' · Priority ' + q.priority,
      source: 'stay-prep quiz'
    });
    S.mode = 'idle'; S.step = 0; S.prepquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128203;<br><br>Here&rsquo;s your stay-prep profile:' },
      {
        dash: [
          ['Prior', q.prior],
          ['Priority', q.priority]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized stay plan around your priority, plus what to have ready for arrival &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second spa & dining quiz (fleet fourth-quiz port, 2026-11-05) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, and
     the stay-prep quiz covers the stay itself; this covers spa & dining — dining
     style + wellness — so Maren can prep a spa & dining plan around the guest's
     picks. HONESTY (hard rule): Maren NEVER invents prices, availability, slots
     held, treatment results, or guarantees — the quiz promises a personalized spa
     & dining plan built around the visitor's picks + what to book ahead, ONLY. */
  var SPA_DINING = ['Fine dining', 'Casual bites', 'Room service', 'Local flavors'];
  var SPA_WELLNESS = ['Spa treatment', 'Pool & sauna', 'Fitness', 'Just relaxing'];

  function startSpaQuiz() {
    S.mode = 'spaquiz'; S.step = 0; S.spaquiz = {};
    return say('<b>&#127869; The 60-second spa & dining quiz!</b><br><br>' +
      'Hungry or ready to unwind? Tell me how you like to eat and relax and I&rsquo;ll build your <b>spa & dining profile</b> &mdash; then Maren will build a personalized spa & dining plan around your picks, plus what to book ahead. No spam, no guesswork.<br><br>' +
      '<b>First: how do you like to dine with us?</b>',
      SPA_DINING.map(function (o) { return { label: o }; }));
  }

  function spaQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.spaquiz.dining = canonChoice(t, SPA_DINING); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.spaquiz.dining) + '</b>. &#127869;<br><br><b>And how do you like to unwind?</b>',
        SPA_WELLNESS.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.spaquiz.wellness = canonChoice(t, SPA_WELLNESS); S.step = 2;
      return say('<b>' + escapeHtml(S.spaquiz.wellness) + '</b> &mdash; noted. &#127869;<br><br><b>What&rsquo;s your name</b> for the spa & dining profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the spa & dining profile?');
      }
      S.spaquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your spa & dining plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.spaquiz.phone = t; S.step = 4;
      return finishSpaQuiz();
    }
  }

  function finishSpaQuiz() {
    var q = S.spaquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Spa & dining quiz — qualified lead',
      details: 'Dining ' + q.dining + ' · Wellness ' + q.wellness,
      source: 'spa quiz'
    });
    S.mode = 'idle'; S.step = 0; S.spaquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127869;<br><br>Here&rsquo;s your spa & dining profile:' },
      {
        dash: [
          ['Dining', q.dining],
          ['Wellness', q.wellness]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized spa & dining plan around your picks, plus what to book ahead &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second loyalty perks quiz (fleet fifth-quiz port, 2026-11-10) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, and the spa & dining quiz covers spa &
     dining; this covers loyalty — perks that matter + stay frequency — so Maren
     can prep a loyalty plan around the guest's picks. HONESTY (hard rule): Maren
     NEVER invents rates, room prices, availability, upgrades held, free-night
     guarantees, or results — the quiz promises a personalized loyalty plan built
     around the visitor's perks + frequency, with the front desk confirming
     enrollment and perks on the call, ONLY. */
  var LOYALTY_PERKS = ['Best rate', 'Room upgrades', 'Free nights', 'Late checkout'];
  var LOYALTY_FREQUENCY = ['Monthly', 'A few times a year', 'Once a year', 'First stay'];

  function startLoyaltyQuiz() {
    S.mode = 'loyaltyquiz'; S.step = 0; S.loyaltyquiz = {};
    return say('<b>&#127941; The 60-second loyalty perks quiz!</b><br><br>' +
      'Love staying with us? Tell me which perks matter most and how often you stay and I&rsquo;ll build your <b>loyalty profile</b> &mdash; then Maren will build a personalized loyalty plan around your perks and frequency, and the front desk will confirm your enrollment and perks on the call. No spam, no guesswork.<br><br>' +
      '<b>First: which perks matter most to you?</b>',
      LOYALTY_PERKS.map(function (o) { return { label: o }; }));
  }

  function loyaltyQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.loyaltyquiz.perks = canonChoice(t, LOYALTY_PERKS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.loyaltyquiz.perks) + '</b>. &#127941;<br><br><b>And how often do you stay with us?</b>',
        LOYALTY_FREQUENCY.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.loyaltyquiz.frequency = canonChoice(t, LOYALTY_FREQUENCY); S.step = 2;
      return say('<b>' + escapeHtml(S.loyaltyquiz.frequency) + '</b> &mdash; noted. &#127941;<br><br><b>What&rsquo;s your name</b> for the loyalty profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the loyalty profile?');
      }
      S.loyaltyquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your loyalty plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.loyaltyquiz.phone = t; S.step = 4;
      return finishLoyaltyQuiz();
    }
  }

  function finishLoyaltyQuiz() {
    var q = S.loyaltyquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Loyalty quiz — qualified lead',
      details: 'Perks ' + q.perks + ' · Frequency ' + q.frequency,
      source: 'loyalty quiz'
    });
    S.mode = 'idle'; S.step = 0; S.loyaltyquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127941;<br><br>Here&rsquo;s your loyalty profile:' },
      {
        dash: [
          ['Perks', q.perks],
          ['Frequency', q.frequency]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized loyalty plan around your perks and frequency, and the front desk will confirm your enrollment and perks on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second weekend getaway quiz (fleet sixth-quiz port, 2026-11-15) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, and the loyalty quiz covers loyalty; this covers the weekend getaway —
     who's coming + the vibe they want — so Maren can prep a weekend plan around
     the guest's trip and vibe. HONESTY (hard rule): Maren NEVER invents rates,
     room prices, availability, rooms held, packages, or guarantees — the quiz
     promises a personalized weekend getaway plan built around the visitor's trip
     + vibe, with the front desk confirming the actual room and dates on the
     call, ONLY. */
  var WEEKEND_TRIPS = ['Just the two of us', 'Whole family', 'Solo reset', 'Friends trip'];
  var WEEKEND_VIBES = ['Slow & relaxing', 'Explore the city', 'Pool & spa days', 'Food & nightlife'];

  function startWeekendQuiz() {
    S.mode = 'weekendquiz'; S.step = 0; S.weekendquiz = {};
    return say('<b>&#127958; The 60-second weekend getaway quiz!</b><br><br>' +
      'Weekend coming up? Tell me who&rsquo;s coming and what kind of weekend you want and I&rsquo;ll build your <b>weekend getaway profile</b> &mdash; then Maren will build a personalized weekend getaway plan around your trip and vibe, and the front desk will confirm the actual room and dates on the call. No spam, no guesswork.<br><br>' +
      '<b>First: who&rsquo;s coming along?</b>',
      WEEKEND_TRIPS.map(function (o) { return { label: o }; }));
  }

  function weekendQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.weekendquiz.trip = canonChoice(t, WEEKEND_TRIPS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.weekendquiz.trip) + '</b>. &#127958;<br><br><b>What kind of weekend are you after?</b>',
        WEEKEND_VIBES.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.weekendquiz.vibe = canonChoice(t, WEEKEND_VIBES); S.step = 2;
      return say('<b>' + escapeHtml(S.weekendquiz.vibe) + '</b> &mdash; noted. &#127958;<br><br><b>What&rsquo;s your name</b> for the weekend getaway profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the weekend getaway profile?');
      }
      S.weekendquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your weekend getaway plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.weekendquiz.phone = t; S.step = 4;
      return finishWeekendQuiz();
    }
  }

  function finishWeekendQuiz() {
    var q = S.weekendquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Weekend-getaway quiz — qualified lead',
      details: 'Trip ' + q.trip + ' · Vibe ' + q.vibe,
      source: 'weekend quiz'
    });
    S.mode = 'idle'; S.step = 0; S.weekendquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127958;<br><br>Here&rsquo;s your weekend getaway profile:' },
      {
        dash: [
          ['Trip', q.trip],
          ['Vibe', q.vibe]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized weekend getaway plan around your trip and vibe, and the front desk will confirm the actual room and dates on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second business-stay quiz (fleet seventh-quiz port, 2026-11-20) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, the loyalty quiz covers loyalty, and the weekend quiz covers weekend
     getaways; this covers the business stay — trip type + workspace needs — so
     Maren can prep a business-stay plan around the guest's trip and needs.
     HONESTY (hard rule): Maren NEVER invents rates, room prices, availability,
     rooms held, meeting-room prices, or guarantees — the quiz promises a
     personalized business-stay plan built around the visitor's trip + needs, with
     the front desk confirming the actual room and workspace setup on the call,
     ONLY. */
  var BUSINESS_TRIPS = ['Solo work trip', 'Team offsite', 'Conference or event', 'Extended work stay'];
  var BUSINESS_NEEDS = ['Fast Wi-Fi & workspace', 'Meeting room', 'Early check-in, late check-out', 'Quiet room for calls'];

  function startBusinessQuiz() {
    S.mode = 'businessquiz'; S.step = 0; S.businessquiz = {};
    return say('<b>&#128188; The 60-second business-stay quiz!</b><br><br>' +
      'Here on business? Tell me about your trip and what you need to get work done and I&rsquo;ll build your <b>business-stay profile</b> &mdash; then Maren will build a personalized business-stay plan around your trip and needs, and the front desk will confirm the actual room and workspace setup on the call. No spam, no guesswork.<br><br>' +
      '<b>First: what kind of work trip is this?</b>',
      BUSINESS_TRIPS.map(function (o) { return { label: o }; }));
  }

  function businessQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.businessquiz.trip = canonChoice(t, BUSINESS_TRIPS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.businessquiz.trip) + '</b>. &#128188;<br><br><b>What do you need to get work done?</b>',
        BUSINESS_NEEDS.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.businessquiz.needs = canonChoice(t, BUSINESS_NEEDS); S.step = 2;
      return say('<b>' + escapeHtml(S.businessquiz.needs) + '</b> &mdash; noted. &#128188;<br><br><b>What&rsquo;s your name</b> for the business-stay profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the business-stay profile?');
      }
      S.businessquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your business-stay plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.businessquiz.phone = t; S.step = 4;
      return finishBusinessQuiz();
    }
  }

  function finishBusinessQuiz() {
    var q = S.businessquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Business-stay quiz — qualified lead',
      details: 'Trip ' + q.trip + ' · Needs ' + q.needs,
      source: 'business quiz'
    });
    S.mode = 'idle'; S.step = 0; S.businessquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128188;<br><br>Here&rsquo;s your business-stay profile:' },
      {
        dash: [
          ['Trip', q.trip],
          ['Needs', q.needs]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized business-stay plan around your trip and needs, and the front desk will confirm the actual room and workspace setup on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second pet-friendly stay quiz (fleet eighth-quiz port, 2026-12-03) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, the loyalty quiz covers loyalty, the weekend quiz covers weekend
     getaways, and the business quiz covers business stays; this covers the
     pet-friendly stay — pet type + what matters most for the pet's stay — so
     Maren can prep a pet-friendly stay plan around the guest's pet and needs.
     Grounded in the hotel's own page: Patio Rooms are the pet-friendly rooms
     ("bring your four-legged plus-one"), pet-friendly rooms are listed in the
     amenities line, and the policies page states pets welcome in Patio Rooms.
     HONESTY (hard rule): Maren NEVER invents rates, room prices, availability,
     rooms held, pet fees, or guarantees — the quiz promises a personalized
     pet-friendly stay plan built around the visitor's pet + needs, with the
     front desk confirming the actual room setup on the call, ONLY. */
  var PET_TYPES = ['Dog', 'Cat', 'Dog and cat', 'Another pet'];
  var PET_NEEDS = ['Ground-floor room', 'Private patio access', 'Quiet room', 'Extra space for my pet'];

  function startPetQuiz() {
    S.mode = 'petquiz'; S.step = 0; S.petquiz = {};
    return say('<b>&#128062; The 60-second pet-friendly stay quiz!</b><br><br>' +
      'Bringing your four-legged plus-one? Tell me about your pet and what matters most for their stay and I&rsquo;ll build your <b>pet-friendly stay profile</b> &mdash; then Maren will build a personalized pet-friendly stay plan around your pet and needs, and the front desk will confirm the actual room setup on the call. No spam, no guesswork.<br><br>' +
      '<b>First: who&rsquo;s traveling with you?</b>',
      PET_TYPES.map(function (o) { return { label: o }; }));
  }

  function petQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.petquiz.pet = canonChoice(t, PET_TYPES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.petquiz.pet) + '</b>. &#128062;<br><br><b>What matters most for your pet&rsquo;s stay?</b>',
        PET_NEEDS.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.petquiz.needs = canonChoice(t, PET_NEEDS); S.step = 2;
      return say('<b>' + escapeHtml(S.petquiz.needs) + '</b> &mdash; noted. &#128062;<br><br><b>What&rsquo;s your name</b> for the pet-friendly stay profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the pet-friendly stay profile?');
      }
      S.petquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your pet-friendly stay plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.petquiz.phone = t; S.step = 4;
      return finishPetQuiz();
    }
  }

  function finishPetQuiz() {
    var q = S.petquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Pet-friendly quiz — qualified lead',
      details: 'Pet ' + q.pet + ' · Needs ' + q.needs,
      source: 'pet quiz'
    });
    S.mode = 'idle'; S.step = 0; S.petquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128062;<br><br>Here&rsquo;s your pet-friendly stay profile:' },
      {
        dash: [
          ['Pet', q.pet],
          ['Needs', q.needs]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized pet-friendly stay plan around your pet and needs, and the front desk will confirm the actual room setup on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second honeymoon quiz (fleet ninth-quiz port, 2026-12-08) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, the loyalty quiz covers loyalty, the weekend quiz covers weekend
     getaways, the business quiz covers business stays, and the pet quiz covers
     pet-friendly stays; this covers the romantic celebration stay — what is being
     celebrated + the vibe they want — so Maren can prep a honeymoon plan around
     the guest's celebration and vibe. Grounded in the hotel's own page: the
     Riverwalk Suite and riverwalk setting, spa & dining, and private dining.
     HONESTY (hard rule): Maren NEVER invents rates, room prices, availability,
     rooms held, packages, upgrades, or guarantees — the quiz promises a
     personalized honeymoon plan built around the visitor's celebration + vibe,
     with the front desk confirming the actual room setup on the call, ONLY. */
  var HONEYMOON_CELEBRATIONS = ['Honeymoon', 'Anniversary', 'Babymoon', 'Just the two of us'];
  var HONEYMOON_VIBES = ['Romantic riverwalk evenings', 'Spa & slow mornings', 'Private dining', 'Explore the city together'];

  function startHoneymoonQuiz() {
    S.mode = 'honeymoonquiz'; S.step = 0; S.honeymoonquiz = {};
    return say('<b>&#128141; The 60-second honeymoon quiz!</b><br><br>' +
      'Celebrating something special? Tell me what you&rsquo;re celebrating and the kind of trip you want and I&rsquo;ll build your <b>honeymoon profile</b> &mdash; then Maren will build a personalized honeymoon plan around your celebration and vibe, and the front desk will confirm the actual room setup on the call. No spam, no guesswork.<br><br>' +
      '<b>First: what are you celebrating?</b>',
      HONEYMOON_CELEBRATIONS.map(function (o) { return { label: o }; }));
  }

  function honeymoonQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.honeymoonquiz.celebration = canonChoice(t, HONEYMOON_CELEBRATIONS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.honeymoonquiz.celebration) + '</b>. &#128141;<br><br><b>What kind of trip are you dreaming of?</b>',
        HONEYMOON_VIBES.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.honeymoonquiz.vibe = canonChoice(t, HONEYMOON_VIBES); S.step = 2;
      return say('<b>' + escapeHtml(S.honeymoonquiz.vibe) + '</b> &mdash; noted. &#128141;<br><br><b>What&rsquo;s your name</b> for the honeymoon profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the honeymoon profile?');
      }
      S.honeymoonquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your honeymoon plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.honeymoonquiz.phone = t; S.step = 4;
      return finishHoneymoonQuiz();
    }
  }

  function finishHoneymoonQuiz() {
    var q = S.honeymoonquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Honeymoon quiz — qualified lead',
      details: 'Celebration ' + q.celebration + ' · Vibe ' + q.vibe,
      source: 'honeymoon quiz'
    });
    S.mode = 'idle'; S.step = 0; S.honeymoonquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128141;<br><br>Here&rsquo;s your honeymoon profile:' },
      {
        dash: [
          ['Celebration', q.celebration],
          ['Vibe', q.vibe]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized honeymoon plan around your celebration and vibe, and the front desk will confirm the actual room setup on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second staycation quiz (fleet tenth-quiz port, 2026-12-13) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, the loyalty quiz covers loyalty, the weekend quiz covers weekend
     getaways, the business quiz covers business stays, the pet quiz covers
     pet-friendly stays, and the honeymoon quiz covers romantic celebration
     stays; this covers the local staycation — what the break is for + how long
     they are thinking — so Maren can prep a staycation plan around the guest's
     reason and length. Grounded in the hotel's own page: rooftop pool, hot
     breakfast, and the riverwalk setting.
     HONESTY (hard rule): Maren NEVER invents prices, rates, availability, room
     numbers, discounts, slots held, reviews, testimonials, or results — the quiz
     promises a personalized staycation plan built around the visitor's reason +
     length, with the front desk confirming the details and exact quote on the
     call, ONLY. The profile card shows only the visitor's own answers. */
  var STAYCATION_REASONS = ['Recharge & reset', 'Celebrate something', 'Explore my own city', 'Family time nearby'];
  var STAYCATION_LENGTHS = ['One night', 'A weekend', 'A few nights', 'A full week'];

  function startStaycationQuiz() {
    S.mode = 'staycationquiz'; S.step = 0; S.staycationquiz = {};
    return say('<b>&#127796; The 60-second staycation quiz!</b><br><br>' +
      'No flights, no long drive &mdash; just a proper break close to home. Tell me what the staycation is for and how long you&rsquo;re thinking and I&rsquo;ll build your <b>staycation profile</b> &mdash; then Maren will build a personalized staycation plan around your reason and length, and the front desk will confirm the details and exact quote on the call. No spam, no guesswork.<br><br>' +
      '<b>First: what&rsquo;s the staycation for?</b>',
      STAYCATION_REASONS.map(function (o) { return { label: o }; }));
  }

  function staycationQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.staycationquiz.reason = canonChoice(t, STAYCATION_REASONS); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.staycationquiz.reason) + '</b>. &#127796;<br><br><b>How long are you thinking?</b>',
        STAYCATION_LENGTHS.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.staycationquiz.length = canonChoice(t, STAYCATION_LENGTHS); S.step = 2;
      return say('<b>' + escapeHtml(S.staycationquiz.length) + '</b> &mdash; noted. &#127796;<br><br><b>What&rsquo;s your name</b> for the staycation profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the staycation profile?');
      }
      S.staycationquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your staycation plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.staycationquiz.phone = t; S.step = 4;
      return finishStaycationQuiz();
    }
  }

  function finishStaycationQuiz() {
    var q = S.staycationquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Staycation quiz — qualified lead',
      details: 'Reason ' + q.reason + ' · Length ' + q.length,
      source: 'staycation quiz'
    });
    S.mode = 'idle'; S.step = 0; S.staycationquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127796;<br><br>Here&rsquo;s your staycation profile:' },
      {
        dash: [
          ['Reason', q.reason],
          ['Length', q.length]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized staycation plan around your reason and length, and the front desk will confirm the details and exact quote on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }


  /* ---------- 60-second workcation quiz (fleet eleventh-quiz port, 2026-12-18) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, the loyalty quiz covers loyalty, the weekend quiz covers weekend
     getaways, the business quiz covers business stays, the pet quiz covers
     pet-friendly stays, the honeymoon quiz covers romantic celebration stays, and
     the staycation quiz covers local breaks; this covers the workcation — how
     they work + what would make the stay work — so Maren can prep a workcation
     plan around the guest's style and priority.
     HONESTY (hard rule): Maren NEVER invents prices, rates, availability, room
     numbers, Wi-Fi speeds, discounts, slots held, reviews, testimonials, or
     results — the quiz promises a personalized workcation plan built around the
     visitor's style + priority, with the front desk confirming the details and
     exact quote on the call, ONLY. The profile card shows only the visitor's
     own answers. */
  var WORKCATION_STYLES = ['Deep-focus days', 'Calls all day', 'Work mornings, explore afternoons', 'Team workcation'];
  var WORKCATION_PRIORITIES = ['Quiet desk & fast Wi-Fi', 'Flexible check-in & out', 'Pool & reset breaks', 'Explore after work'];

  function startWorkcationQuiz() {
    S.mode = 'workcationquiz'; S.step = 0; S.workcationquiz = {};
    return say('<b>&#128187; The 60-second workcation quiz!</b><br><br>' +
      'Working from somewhere nicer for a few days? Tell me how you work and what would make the stay work and I&rsquo;ll build your <b>workcation profile</b> &mdash; then Maren will build a personalized workcation plan around your style and priority, and the front desk will confirm the details and exact quote on the call. No spam, no guesswork.<br><br>' +
      '<b>First: how do you work best?</b>',
      WORKCATION_STYLES.map(function (o) { return { label: o }; }));
  }

  function workcationQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.workcationquiz.style = canonChoice(t, WORKCATION_STYLES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.workcationquiz.style) + '</b>. &#128187;<br><br><b>What would make the stay work?</b>',
        WORKCATION_PRIORITIES.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.workcationquiz.priority = canonChoice(t, WORKCATION_PRIORITIES); S.step = 2;
      return say('<b>' + escapeHtml(S.workcationquiz.priority) + '</b> &mdash; noted. &#128187;<br><br><b>What&rsquo;s your name</b> for the workcation profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the workcation profile?');
      }
      S.workcationquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your workcation plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.workcationquiz.phone = t; S.step = 4;
      return finishWorkcationQuiz();
    }
  }

  function finishWorkcationQuiz() {
    var q = S.workcationquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Workcation quiz — qualified lead',
      details: 'Style ' + q.style + ' · Priority ' + q.priority,
      source: 'workcation quiz'
    });
    S.mode = 'idle'; S.step = 0; S.workcationquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#128187;<br><br>Here&rsquo;s your workcation profile:' },
      {
        dash: [
          ['Style', q.style],
          ['Priority', q.priority]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized workcation plan around your style and priority, and the front desk will confirm the details and exact quote on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- 60-second sleep quiz (fleet twelfth-quiz port, 2026-12-23) ----------
     The room-match quiz covers room choice, the event quiz covers group stays, the
     stay-prep quiz covers the stay itself, the spa & dining quiz covers spa &
     dining, the loyalty quiz covers loyalty, the weekend quiz covers weekend
     getaways, the business quiz covers business stays, the pet quiz covers
     pet-friendly stays, the honeymoon quiz covers romantic celebration stays, the
     staycation quiz covers local breaks, and the workcation quiz covers working
     stays; this covers sleep — how they sleep + what helps them rest — so Maren
     can prep a sleep plan around the guest's style and priority.
     HONESTY (hard rule): Maren NEVER invents prices, rates, availability, room
     numbers, floors, pillow types, blackout or temperature features, discounts,
     slots held, reviews, testimonials, or results — the quiz promises a
     personalized sleep plan built around the visitor's style + priority, with
     the front desk confirming the details and exact quote on the call, ONLY.
     The profile card shows only the visitor's own answers. */
  var SLEEP_STYLES = ['Early riser', 'Night owl', 'Light sleeper', 'Deep sleeper'];
  var SLEEP_PRIORITIES = ['Quietest room possible', 'Dark room for sleeping in', 'Cool room temperature', 'Slow morning, no rush'];

  function startSleepQuiz() {
    S.mode = 'sleepquiz'; S.step = 0; S.sleepquiz = {};
    return say('<b>&#127769; The 60-second sleep quiz!</b><br><br>' +
      'A great stay starts with a great night&rsquo;s sleep. Tell me how you sleep and what helps you rest and I&rsquo;ll build your <b>sleep profile</b> &mdash; then Maren will build a personalized sleep plan around your style and priority, and the front desk will confirm the details and exact quote on the call. No spam, no guesswork.<br><br>' +
      '<b>First: how do you sleep?</b>',
      SLEEP_STYLES.map(function (o) { return { label: o }; }));
  }

  function sleepQuizStep(text) {
    var t = text.trim();
    if (S.step === 0) {
      S.sleepquiz.style = canonChoice(t, SLEEP_STYLES); S.step = 1;
      return say('Got it &mdash; <b>' + escapeHtml(S.sleepquiz.style) + '</b>. &#127769;<br><br><b>What helps you rest best?</b>',
        SLEEP_PRIORITIES.map(function (p) { return { label: p }; }));
    }
    if (S.step === 1) {
      S.sleepquiz.priority = canonChoice(t, SLEEP_PRIORITIES); S.step = 2;
      return say('<b>' + escapeHtml(S.sleepquiz.priority) + '</b> &mdash; noted. &#127769;<br><br><b>What&rsquo;s your name</b> for the sleep profile?');
    }
    if (S.step === 2) {
      if (t.length < 2 || t.length > 40) {
        return say('And your <b>name</b> for the sleep profile?');
      }
      S.sleepquiz.name = t; S.step = 3;
      return say('Thanks, ' + escapeHtml(cap(t.split(' ')[0])) + '! And the best <b>number</b> to send your sleep plan to?');
    }
    if (S.step === 3) {
      var digits = t.replace(/\D/g, '');
      if (digits.length < 7) {
        return say('Hmm, that doesn\'t look like a complete number &mdash; mind double-checking it? <i>(digits only is fine)</i>');
      }
      S.sleepquiz.phone = t; S.step = 4;
      return finishSleepQuiz();
    }
  }

  function finishSleepQuiz() {
    var q = S.sleepquiz;
    saveLead({
      name: q.name,
      phone: q.phone,
      topic: 'Sleep quiz \u2014 qualified lead',
      details: 'Style ' + q.style + ' \u00b7 Priority ' + q.priority,
      source: 'sleep quiz'
    });
    S.mode = 'idle'; S.step = 0; S.sleepquiz = {};
    return sayMany([
      { html: '<b>&#9989; Quiz complete!</b> &#127769;<br><br>Here&rsquo;s your sleep profile:' },
      {
        dash: [
          ['Style', q.style],
          ['Priority', q.priority]
        ]
      },
      {
        html: '<b>Maren</b> will build a personalized sleep plan around your style and priority, and the front desk will confirm the details and exact quote on the call &mdash; straight to your phone. ' +
          'That&rsquo;s the whole point &mdash; <b>every inquiry becomes a booked stay</b>, not a guest lost to the hotel down the street. Anything else I can help with?',
        chips: defaultChips()
      }
    ]);
  }

  /* ---------- main router ---------- */
  function route(text) {
    var t = text.toLowerCase().trim();

    if (S.mode === 'booking') return bookingStep(text);
    if (S.mode === 'afterhours') return afterHoursStep(text);
    if (S.mode === 'quiz') return quizStep(text);
    if (S.mode === 'eventquiz') return eventQuizStep(text);
    if (S.mode === 'prepquiz') return prepQuizStep(text);
    if (S.mode === 'spaquiz') return spaQuizStep(text);
    if (S.mode === 'loyaltyquiz') return loyaltyQuizStep(text);
    if (S.mode === 'weekendquiz') return weekendQuizStep(text);
    if (S.mode === 'businessquiz') return businessQuizStep(text);
    if (S.mode === 'petquiz') return petQuizStep(text);
    if (S.mode === 'honeymoonquiz') return honeymoonQuizStep(text);
    if (S.mode === 'staycationquiz') return staycationQuizStep(text);
    if (S.mode === 'workcationquiz') return workcationQuizStep(text);
    if (S.mode === 'sleepquiz') return sleepQuizStep(text);
    if (S.mode === 'review' && S.step === 1) return reviewStep(text);

    if (has(t, 'book', 'reserv', 'schedul', 'room for', 'availab', 'stay tonight')) return startBooking();
    if (has(t, 'after hour', 'after-hour', 'closed', 'late night', 'midnight', '11:42')) return startAfterHours();
    if (has(t, 'review', 'rate', 'stars', 'feedback')) return startReview();
    /* 60-sec sleep quiz FIRST, before workcation/staycation/honeymoon/pet/business/weekend/loyalty/spa/prep/event/room:
       'sleep quiz' contains 'quiz', so the room-quiz word-start 'quiz' match
       below would hijack it if checked first (the 2026-10-20 'buy' bug class).
       ROUTER AUDIT (2026-12-23, verified by reading route() + grep): candidates
       were 'sleep quiz', 'solo quiz', 'wedding quiz', 'retreat quiz',
       'accessibility quiz', 'nomad quiz', 'sunrise quiz' and 'airport quiz' —
       'sleep' is cleanest: zero hits in widget.js before this port
       (grep-verified; index.html hero already says 'Sleep steps from the River
       Walk', so brand-fit is claimed, not invented), no Q1 chip in any of the
       11 existing quizzes, no booking reason; 'solo'/'wedding'/'retreat'
       already appear as quiz chips/page copy and blur into business/event/spa,
       'accessibility'/'nomad' narrower/lower-intent, 'sunrise'/'airport'
       zero-hit but imply unclaimed views/shuttle service. No earlier router
       branch matches 'sleep quiz': booking keywords are 'book', 'reserv',
       'schedul', 'room for', 'availab', 'stay tonight'; after-hours keywords
       ('after hour', 'after-hour', 'closed', 'late night', 'midnight',
       '11:42') and review keywords ('review', 'rate', 'stars', 'feedback') —
       none match. Bare 'sleep' reaches the graceful fallback: no info branch
       matches it (rooms, amenities, policies, hours, human — none match).
       Bare 'quiz' still starts the room quiz, and all 11 prior quizzes still
       start theirs. */
    if (has(t, 'sleep quiz')) return startSleepQuiz();
    /* 60-sec staycation quiz FIRST, before honeymoon/pet/business/weekend/loyalty/spa/prep/event/room:
       'staycation quiz' contains 'quiz', so the room-quiz word-start 'quiz' match
       below would hijack it if checked first (the 2026-10-20 'buy' bug class).
       ROUTER AUDIT (2026-12-13, verified by reading route() + grep): candidates
       were 'staycation quiz', 'family quiz', 'breakfast quiz', 'pool quiz' and
       'long-stay quiz' — 'staycation' is cleanest: the word appears NOWHERE in
       widget.js or index.html before this port (grep-verified, zero hits), so it
       is no existing quiz's Q1 chip and no booking reason; 'family' blurs into
       the room quiz's 'Family getaway'/'Family suite' chips, the event quiz's
       'Family reunion', the prep quiz's 'Family-friendly' and the weekend quiz's
       'Whole family'; 'breakfast' and 'pool' are amenities-branch keywords and
       'pool' also blurs into the spa quiz's 'Pool & sauna' and the weekend quiz's
       'Pool & spa days' chips; 'long-stay' is likewise zero-hit but lower-intent
       and overlaps the business quiz's 'Extended work stay' chip. No earlier
       router branch matches 'staycation quiz': booking keywords are 'book',
       'reserv', 'schedul', 'room for', 'availab', 'stay tonight' — 'staycation'
       is not the phrase 'stay tonight'; after-hours keywords ('after hour',
       'after-hour', 'closed', 'late night', 'midnight', '11:42') and review
       keywords ('review', 'rate', 'stars', 'feedback') — none match. Bare
       'staycation' reaches the graceful fallback: no info branch matches it —
       rooms ('room','rate','price','cost','how much','suite','king','queen',
       'deluxe','family suite','patio room','loft'), amenities ('amenit','pool',
       'gym','fitness','breakfast','parking','wifi','pet','dog','cat','swim' —
       the 'cat' inside 'staycation' is preceded by 'y', so the word-start has()
       cannot match it), policies, hours ('hour','open','close','when do you',
       'front desk') — none match bare 'staycation'. Bare 'quiz' still starts the
       room quiz, and all 9 prior quizzes still start theirs. */
    /* 60-sec workcation quiz FIRST, before staycation/honeymoon/pet/business/weekend/loyalty/spa/prep/event/room:
       'workcation quiz' contains 'quiz', so the room-quiz word-start 'quiz' match
       below would hijack it if checked first (the 2026-10-20 'buy' bug class).
       ROUTER AUDIT (2026-12-18, verified by reading route() + grep): candidates
       were 'workcation quiz', 'solo quiz', 'wedding quiz', 'retreat quiz',
       'accessibility quiz' and 'nomad quiz' — 'workcation' is cleanest: the word
       appears NOWHERE in widget.js or index.html before this port (grep-verified,
       zero hits), so it is no existing quiz's Q1 chip and no booking reason;
       'solo'/'wedding'/'retreat' already appear as quiz chips or page copy and
       blur into business/event/spa flows; 'accessibility'/'nomad' are zero-hit
       but narrower/lower-intent. No earlier router branch matches 'workcation
       quiz': booking keywords are 'book', 'reserv', 'schedul', 'room for',
       'availab', 'stay tonight'; after-hours keywords ('after hour', 'after-hour',
       'closed', 'late night', 'midnight', '11:42') and review keywords ('review',
       'rate', 'stars', 'feedback') — none match. Bare 'workcation' reaches the
       graceful fallback: no info branch matches it (rooms, amenities, policies,
       hours, human — none match; the 'cat' inside 'workcation' is preceded by
       'r', so the word-start has() cannot match it). Bare 'quiz' still starts
       the room quiz, and all 10 prior quizzes still start theirs. */
    if (has(t, 'workcation quiz')) return startWorkcationQuiz();
    if (has(t, 'staycation quiz')) return startStaycationQuiz();
    /* 60-sec honeymoon quiz FIRST, before pet/business/weekend/loyalty/spa/prep/event/room:
       'honeymoon quiz' contains 'quiz', so the room-quiz word-start 'quiz' match
       below would hijack it if checked first (the 2026-10-20 'buy' bug class).
       Alias 'anniversary quiz' rides the same trigger (Q1 has an Anniversary chip).
       ROUTER AUDIT (2026-12-08, verified by reading route() + grep): no earlier
       branch matches 'honeymoon quiz' or 'anniversary quiz'. Booking keywords are
       'book','reserv','schedul','room for','availab','stay tonight' — none appear
       in either phrase. After-hours keywords ('after hour','after-hour','closed',
       'late night','midnight','11:42') and review keywords ('review','rate',
       'stars','feedback') — none match either phrase ('anniversary' contains no
       'rate'; 'honeymoon' contains no 'hour'). 'honeymoon'/'anniversary' appear
       NOWHERE in widget.js (grep 2026-12-08); the only nearby word is the room
       quiz's Q1 chip 'Romantic escape' — a quiz ANSWER consumed via mode dispatch,
       not a router trigger. Bare 'honeymoon'/'anniversary' reach the graceful fallback: no info
       branch matches them — rooms ('room','rate','price','cost','how much','suite',
       'king','queen','deluxe','family suite','patio room','loft'), amenities
       ('amenit','pool','gym','fitness','breakfast','parking','wifi','pet','dog',
       'cat','swim'), policies, hours ('hour','open','close','when do you','front
       desk') — none match bare 'honeymoon' or bare 'anniversary'. Bare 'quiz'
       still starts the room quiz, and all 8 prior quizzes still start theirs. */
    if (has(t, 'honeymoon quiz', 'anniversary quiz')) return startHoneymoonQuiz();
    /* 60-sec pet-friendly stay quiz FIRST, before business/weekend/loyalty/spa/prep/event/room:
       'pet quiz' contains 'quiz', so the room-quiz word-start 'quiz' match
       below would hijack it if checked first (the 2026-10-20 'buy' bug class).
       ROUTER AUDIT (2026-12-03, verified by reading route() + grep): no earlier
       branch matches 'pet quiz', 'pet-friendly quiz' or 'pet friendly quiz'.
       Booking keywords are 'book','reserv','schedul','room for','availab',
       'stay tonight' — none appear in any of the three phrases (has() is
       word-start, so 'book' cannot match anything here). After-hours keywords
       ('after hour','after-hour','closed','late night','midnight','11:42') and
       review keywords ('review','rate','stars','feedback') — none match any
       phrase. The amenities branch DOES contain 'pet' (plus 'dog'/'cat'), but it
       sits AFTER all quiz triggers, so it cannot hijack the quiz — bare 'pet' /
       'dog' / 'cat' still reach the amenities answer, never the quiz, since they
       do not contain the full 'pet quiz' / 'pet-friendly quiz' / 'pet friendly
       quiz' phrase. The rooms branch ('patio room') is an info answer, not a
       trigger conflict — 'pet quiz' contains no rooms keyword. Bare 'quiz' still
       starts the room quiz, and all 7 prior quizzes still start theirs. NOTE:
       the Patio Room card on the page is the pet-friendly room — that is page
       content, not a router trigger, so it is not a conflict. */
    if (has(t, 'pet quiz', 'pet-friendly quiz', 'pet friendly quiz')) return startPetQuiz();
    /* 60-sec business-stay quiz FIRST, before weekend/loyalty/spa/prep/event/room:
       'business quiz' contains 'quiz', so the room-quiz word-start 'quiz' match
       below would hijack it if checked first (the 2026-10-20 'buy' bug class).
       ROUTER AUDIT (2026-11-20, verified by reading route() + grep): no earlier
       branch matches 'business quiz' or 'corporate quiz'. Booking keywords are
       'book','reserv','schedul','room for','availab','stay tonight' — none appear
       in either phrase (has() is word-start, so 'book' cannot match 'business').
       After-hours keywords ('after hour','after-hour','closed','late night',
       'midnight','11:42') and review keywords ('review','rate','stars','feedback')
       — none match either phrase: 'rate' occurs inside 'corporate' but preceded
       by 'o', so the word-start has() cannot match it. Bare 'business'/'corporate'
       reach the graceful fallback: no info branch keyword matches them — rooms
       ('room','rate','price','cost','how much','suite','king','queen','deluxe',
       'family suite','patio room','loft'), amenities ('amenit','pool','gym',
       'fitness','breakfast','parking','wifi','pet','dog','cat','swim'), policies
       ('check-in','check in','check-out','check out','checkout','checkin',
       'cancel','refund','policy','policies','late check'), hours ('hour','open',
       'close','when do you','front desk'), human ('human','person','real person',
       'call you','phone number','speak to','manager') — none match bare
       'business' or bare 'corporate' (again 'rate' inside 'corporate' is not
       word-start). NOTE: QUIZ_OCCASIONS already contains 'Business trip' as a
       room-quiz Q1 chip — that is a quiz ANSWER consumed by quizStep via mode
       dispatch, not a router trigger, so it is not a conflict. Bare 'business' /
       'corporate' alone must NOT start the quiz — the trigger requires the full
       'business quiz' / 'corporate quiz' phrase. */
    if (has(t, 'business quiz', 'corporate quiz')) return startBusinessQuiz();
    /* 60-sec weekend getaway quiz FIRST, before loyalty/spa/prep/event/room:
       'weekend quiz' contains 'quiz', so every quiz trigger below would hijack
       it if checked first. (The business-quiz trigger above sits before this
       one.) Bare 'weekend' / 'getaway' alone must NOT start the
       quiz — no weekend info branch exists; the trigger requires the full
       'weekend quiz' / 'getaway quiz' phrase. */
    if (has(t, 'weekend quiz', 'getaway quiz')) return startWeekendQuiz();
    /* 60-sec loyalty perks quiz BEFORE spa/prep/event/room: 'loyalty quiz'
       contains 'quiz', so every quiz trigger below would hijack it if checked
       first. Bare 'loyalty' / 'rewards' alone must NOT start the quiz — no loyalty
       info branch exists; the trigger requires the full 'loyalty quiz' phrase. */
    if (has(t, 'loyalty quiz', 'loyalty perks quiz')) return startLoyaltyQuiz();
    /* 60-sec spa & dining quiz BEFORE the prep quiz (and therefore before event
       + room): 'spa quiz' contains 'quiz', so the room-quiz trigger below would
       hijack it if checked first. Bare 'spa' alone must NOT start the quiz —
       the trigger requires the full 'spa quiz' phrase. */
    if (has(t, 'spa quiz')) return startSpaQuiz();
    /* 60-sec stay-prep quiz BEFORE both other quizzes: 'prep quiz' contains
       'quiz', so the room-quiz trigger below (and the event-quiz trigger) would
       hijack it if checked first. Bare 'prep' alone must NOT start the quiz —
       the trigger requires the full 'prep quiz' phrase. */
    if (has(t, 'prep quiz')) return startPrepQuiz();
    /* 60-sec event & group quiz BEFORE the room quiz: 'event quiz' / 'group quiz'
       contain the word 'quiz', so the room-quiz trigger below would hijack them.
       Bare 'event' alone must NOT start the quiz (an events Q&A stays a Q&A). */
    if (has(t, 'event quiz', 'group quiz')) return startEventQuiz();
    /* 60-sec room match quiz: word-start keywords only ("room for tonight" still hits booking above) */
    if (has(t, 'quiz', 'room match', 'match me', 'find my room', 'match quiz')) return startQuiz();
    if (has(t, 'where', 'address', 'location', 'direction', 'find you', 'river walk', 'riverwalk')) {
      return say('Find us at <b>' + escapeHtml(BIZ.address) + '</b> &mdash; right in the heart of ' + escapeHtml(BIZ.city) + ', with free parking right outside. &#128205;<br><br>' + callLinkHtml() + ' &mdash; we&rsquo;re happy to help anytime.',
        [{ label: '&#128197; Book a room' }]);
    }
    if (has(t, 'room', 'rate', 'price', 'cost', 'how much', 'suite', 'king', 'queen', 'deluxe', 'family suite', 'patio room', 'loft')) return say(roomsHtml(), [{ label: '&#128197; Book a room' }]);
    if (has(t, 'amenit', 'pool', 'gym', 'fitness', 'breakfast', 'parking', 'wifi', 'pet', 'dog', 'cat', 'swim')) return say(amenitiesHtml(), [{ label: '&#128197; Book a room' }]);
    if (has(t, 'check-in', 'check in', 'check-out', 'check out', 'checkout', 'checkin', 'cancel', 'refund', 'policy', 'policies', 'late check')) return say(policiesHtml(), [{ label: '&#128197; Book a room' }]);
    if (has(t, 'hour', 'open', 'close', 'when do you', 'front desk')) return say('Our front desk runs <b>7 AM to 10 PM</b> &mdash; and I\'m here <b>24/7</b> for bookings, questions, and late-night check-ins. &#127769;<br><br>Check-in is at 3 PM, check-out at 11 AM. Want me to book your room?', [{ label: '&#128197; Book a room' }]);
    if (has(t, 'human', 'person', 'real person', 'call you', 'phone number', 'speak to', 'manager')) return say('Of course &mdash; ' + callLinkHtml() + ' between 7 AM and 10 PM and a real human picks up. But honestly? I can handle <b>bookings, rates, and policies</b> right here, even at 2 AM. &#128521;', defaultChips());
    if (has(t, 'thank', 'thanks', 'thx', 'great', 'awesome', 'perfect')) return say('Anytime! That\'s what I\'m here for. &#127976;', defaultChips());
    if (has(t, 'bye', 'goodbye', 'see you', 'later')) { S.mode = 'idle'; return say('Safe travels &mdash; see you at ' + escapeHtml(BIZ.name) + '! &#127976;'); }
    if (/\b(hi+|hello|hey+|hola|yo)\b/.test(t) || has(t, 'good morning', 'good evening')) return say('Hey hey! &#128075; What can I do for you &mdash; <b>rooms</b>, <b>rates</b>, or shall I <b>book your stay</b>?', defaultChips());
    if (has(t, 'no thanks', 'not now', 'nope', "i'm good", 'im good')) { S.mode = 'idle'; return say('No worries at all! I\'m here whenever you need me. &#127976;', defaultChips()); }

    /* graceful fallback — never dead-ends */
    S.lastTopic = text;
    return say('Great question &mdash; let me have the team confirm that for you. &#128172;<br><br>Meanwhile, can I help with a <b>room booking</b>, our <b>rates</b>, or <b>amenities</b>?',
      [{ label: '&#128197; Book a room' }, { label: '&#127976; Rooms & rates' }, { label: '&#128220; Policies' }]);
  }

  function userSays(text, silent) {
    if (!text || !text.trim()) return Promise.resolve();
    text = text.trim();
    setChips([]);
    if (!silent) addUser(text);
    return route(text);
  }

  /* ---------- open / close ---------- */
  function openPanel(silent) {
    opened = true;
    panel.classList.add('open');
    bubble.classList.add('hidden');
    unread.classList.add('hidden');
    if (!greeted && !silent) greet();
  }
  function closePanel() {
    opened = false;
    panel.classList.remove('open');
    bubble.classList.remove('hidden');
  }

  function init() {
    panel = $('maya-panel'); msgs = $('maya-msgs'); chipsBox = $('maya-chips');
    input = $('maya-input'); bubble = $('maya-bubble'); unread = $('maya-unread'); closeBtn = $('maya-close');
    personalize();
    deepPersonalize();

    /* bubble click greets normally; hero CTA passes silent=true to skip straight to booking */
    bubble.addEventListener('click', function () { openPanel(); });
    closeBtn.addEventListener('click', closePanel);
    $('maya-send').addEventListener('click', function () { userSays(input.value); input.value = ''; input.focus(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { userSays(input.value); input.value = ''; }
    });

    /* hero CTA opens widget straight into booking */
    document.querySelectorAll('[data-action="book"]').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.preventDefault();
        openPanel(true); /* silent: goes straight to booking, no greeting */
        setTimeout(function () { if (S.mode === 'idle') startBooking(); }, FAST ? 50 : 600);
      });
    });

    /* captured-leads inbox toggle (prospect-visible "Saved to your dashboard") */
    var idom = inboxDom();
    if (idom) {
      renderInbox();
      idom.toggle.addEventListener('click', function () {
        var isHidden = idom.panel.hasAttribute('hidden');
        if (isHidden) { idom.panel.removeAttribute('hidden'); renderInbox(); }
        else { idom.panel.setAttribute('hidden', ''); }
        idom.toggle.setAttribute('aria-expanded', isHidden ? 'true' : 'false');
      });
    }

    /* proactive nudge — once, ~8s in */
    setTimeout(function () {
      if (!opened && !autoOpened) {
        autoOpened = true;
        unread.classList.remove('hidden');
        bubble.classList.add('hidden');
        panel.classList.add('open');
        opened = true;
        if (!greeted) greet();
      }
    }, FAST ? 600 : 8000);

    /* test hooks */
    window.__maya = {
      BIZ: BIZ, S: S,
      send: function (t) { openPanel(); return userSays(t); },
      open: openPanel, close: closePanel,
      pickStars: pickStars,
      saveLead: saveLead,
      renderInbox: renderInbox,
      getLeads: function () { return leads; },
      clearLeads: function () { leads = []; try { localStorage.removeItem(LEAD_KEY); } catch (e) {} renderInbox(); }
    };
    window.__getLeads = function () { return leads; };
    window.__clearLeads = function () { leads = []; try { localStorage.removeItem(LEAD_KEY); } catch (e) {} renderInbox(); };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
