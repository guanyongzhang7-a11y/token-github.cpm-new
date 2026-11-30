// Token Launch Radar — the page. Reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the ranked board, its filters, and a detail view for every protocol.
// No network: every byte it shows arrived in data.js. Views live in the URL hash, so the
// board (#/), a filtered board (#/board?cat=Dexs&wl=1) and a protocol (#/protocol/<slug>)
// can each be opened, linked and screenshotted directly.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA || !app) return;

  var bySlug = {};
  DATA.rows.forEach(function (row) { bySlug[row.s] = row; });

  // ------------------------------------------------------------- formatting
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 365) return (days / 365).toFixed(1) + ' yrs';
    return Math.round(days) + ' days';
  }
  function fmtMult(x) { return 'x' + x.toFixed(3); }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  // ------------------------------------------------------------- masthead
  var stats = document.getElementById('masthead-stats');
  [
    [String(DATA.scanned), 'protocols scanned'],
    [String(DATA.pre_token), 'record no token'],
    [String(DATA.board_size), 'ranked on the board'],
    [DATA.watchlist_size + ' / ' + DATA.watchlist_size, 'watchlist covered'],
  ].forEach(function (pair) {
    stats.appendChild(el('div', { 'class': 'stat' }, el('b', { text: pair[0] }), el('span', { text: pair[1] })));
  });

  // ------------------------------------------------------------- routing
  function parseHash() {
    var hash = location.hash.replace(/^#/, '') || '/';
    var q = hash.indexOf('?');
    var path = q >= 0 ? hash.slice(0, q) : hash;
    var params = {};
    if (q >= 0) {
      hash.slice(q + 1).split('&').forEach(function (pair) {
        var kv = pair.split('=');
        if (kv.length === 2) params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1]);
      });
    }
    return { path: path, params: params };
  }
  function boardHash(state) {
    var parts = [];
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.cat !== 'all') parts.push('cat=' + encodeURIComponent(state.cat));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.wl) parts.push('wl=1');
    if (state.sort !== 'rank') parts.push('sort=' + state.sort);
    return '#/board' + (parts.length ? '?' + parts.join('&') : '');
  }

  // ------------------------------------------------------------- board view
  function renderBoard(params) {
    var state = {
      q: params.q || '',
      cat: params.cat || 'all',
      chain: params.chain || 'all',
      wl: params.wl === '1',
      sort: params.sort || 'rank',
    };
    app.textContent = '';

    var strip = el('div', { 'class': 'model-strip' });
    strip.appendChild(el('b', { text: 'How a value is priced:  ' }));
    strip.appendChild(el('code', {
      text: 'implied = TVL x peer multiple (category median of traded peers\' market cap / TVL, shrunk to the market median x' +
        DATA.global_multiple + ' when peers are few) x growth x maturity x breadth',
    }));
    strip.appendChild(document.createTextNode(
      '  The product screen is the watchlist\'s own, applied at every size: no wrapped, staked or bridged product of a traded token, no exchange venue, no earlier version of a protocol that already launched.'));
    app.appendChild(strip);

    var categories = [];
    var chains = [];
    DATA.rows.forEach(function (row) {
      if (row.c && categories.indexOf(row.c) < 0) categories.push(row.c);
      row.ch.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
    });
    categories.sort(); chains.sort();

    var controls = el('div', { 'class': 'controls' });
    var search = el('input', { type: 'search', placeholder: 'Search name or slug', value: state.q, 'aria-label': 'Search' });
    search.addEventListener('change', function () { state.q = search.value.trim(); location.hash = boardHash(state); });
    controls.appendChild(search);

    function select(label, values, current, onpick) {
      var sel = el('select', { 'aria-label': label });
      values.forEach(function (v) { sel.appendChild(el('option', { value: v, text: v === 'all' ? label + ': all' : v })); });
      sel.value = current;
      sel.addEventListener('change', function () { onpick(sel.value); location.hash = boardHash(state); });
      return sel;
    }
    controls.appendChild(select('Category', ['all'].concat(categories), state.cat, function (v) { state.cat = v; }));
    controls.appendChild(select('Chain', ['all'].concat(chains), state.chain, function (v) { state.chain = v; }));
    var wlBox = el('input', { type: 'checkbox', 'aria-label': 'Watchlist only' });
    wlBox.checked = state.wl;
    wlBox.addEventListener('change', function () { state.wl = wlBox.checked; location.hash = boardHash(state); });
    controls.appendChild(el('label', null, wlBox, document.createTextNode('Watchlist only')));
    controls.appendChild(select('Sort', ['rank', 'implied', 'tvl', 'growth', 'age', 'multiple'], state.sort, function (v) { state.sort = v; }));
    app.appendChild(controls);

    var rows = DATA.rows.filter(function (row) {
      if (state.wl && !row.w) return false;
      if (state.cat !== 'all' && row.c !== state.cat) return false;
      if (state.chain !== 'all' && row.ch.indexOf(state.chain) < 0) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (row.n.toLowerCase().indexOf(q) < 0 && row.s.indexOf(q) < 0) return false;
      }
      return true;
    });
    var sorters = {
      rank: function (a, b) { return a.r - b.r; },
      implied: function (a, b) { return b.v - a.v; },
      tvl: function (a, b) { return b.t - a.t; },
      growth: function (a, b) { return (b.g || 0) - (a.g || 0); },
      age: function (a, b) { return (b.a || 0) - (a.a || 0); },
      multiple: function (a, b) { return b.m - a.m; },
    };
    rows.sort(sorters[state.sort] || sorters.rank);
    controls.appendChild(el('span', { 'class': 'count', text: rows.length + ' of ' + DATA.board_size + ' protocols' }));

    if (rows.length === 0) {
      app.appendChild(el('p', { 'class': 'empty', text: 'No protocol on the board matches these filters.' }));
      return;
    }

    var table = el('table');
    var head = el('tr');
    ['#', 'Protocol', 'Category', 'Chains', 'TVL', '7d', 'No token for', 'Peer x', 'Implied value', 'Conf.'].forEach(function (h, i) {
      head.appendChild(el('th', { 'class': i === 1 ? 'name' : '', text: h }));
    });
    table.appendChild(el('thead', null, head));
    var body = el('tbody');
    rows.forEach(function (row) {
      var nameCell = el('td', { 'class': 'name' },
        el('b', { text: row.n }),
        row.w ? el('span', { 'class': 'wl', text: '  ◆ watchlist' }) : null,
        el('span', { 'class': 'slug', text: row.s }));
      var tr = el('tr', { tabindex: '0', title: 'Open the detail view' },
        el('td', { 'class': 'rank', text: String(row.r) }),
        nameCell,
        el('td', { 'class': 'cat', text: row.c || '—' }),
        el('td', { 'class': 'chains', text: row.ch.slice(0, 3).join(', ') + (row.ch.length > 3 ? ' +' + (row.ch.length - 3) : '') }),
        el('td', { text: fmtUsd(row.t) }),
        el('td', { 'class': row.g > 0 ? 'up' : row.g < 0 ? 'down' : '', text: fmtPct(row.g) }),
        el('td', { text: fmtAge(row.a) }),
        el('td', { text: fmtMult(row.pm) }),
        el('td', { 'class': 'iv', text: fmtUsd(row.v) }),
        el('td', null, el('span', { 'class': 'conf ' + row.cf, text: row.cf })));
      tr.addEventListener('click', function () { location.hash = '#/protocol/' + row.s; });
      body.appendChild(tr);
    });
    table.appendChild(body);
    app.appendChild(table);
  }

  // ------------------------------------------------------------- detail view
  function renderDetail(slug) {
    var row = bySlug[slug];
    app.textContent = '';
    if (!row) {
      app.appendChild(el('p', { 'class': 'empty', text: 'That protocol is not on this board.' }));
      return;
    }
    app.appendChild(el('a', { 'class': 'back', href: '#/board', text: '← Back to the board' }));
    var head = el('div', { 'class': 'detail-head' });
    var left = el('div', null, el('h2', { text: row.n }));
    var badges = el('div', { 'class': 'badges' });
    badges.appendChild(el('span', { 'class': 'badge teal', text: 'rank #' + row.r + ' of ' + DATA.board_size }));
    if (row.w) badges.appendChild(el('span', { 'class': 'badge amber', text: '◆ on the snapshot watchlist' }));
    badges.appendChild(el('span', { 'class': 'badge', text: row.c || 'uncategorised' }));
    badges.appendChild(el('span', { 'class': 'badge', text: 'model confidence: ' + row.cf }));
    left.appendChild(badges);
    head.appendChild(left);
    head.appendChild(el('div', { 'class': 'big-iv' },
      el('b', { text: fmtUsd(row.v) }), el('span', { text: 'implied value if it launched today' })));
    app.appendChild(head);

    var grid = el('div', { 'class': 'grid' });
    [
      ['TVL (snapshot)', fmtUsd(row.t)],
      ['TVL change, 7d', fmtPct(row.g)],
      ['Recorded no token for', fmtAge(row.a)],
      ['Chains', String(row.ch.length)],
      ['Implied / TVL', fmtMult(row.m)],
      ['Board rank', '#' + row.r],
    ].forEach(function (pair) {
      grid.appendChild(el('div', { 'class': 'cell' }, el('span', { text: pair[0] }), el('b', { text: pair[1] })));
    });
    app.appendChild(grid);
    app.appendChild(el('p', { 'class': 'chains', text: 'Chains: ' + row.ch.join(', ') }));

    app.appendChild(el('h3', { 'class': 'section', text: 'How this value is priced' }));
    var decomp = el('table', { 'class': 'decomp' });
    var dbody = el('tbody');
    [
      ['TVL', fmtUsd(row.t)],
      ['Peer multiple — ' + row.pn + ' traded ' + (row.c || 'protocol') + ' peers, category median shrunk toward the market', 'x' + row.pm.toFixed(3)],
      ['Growth — 7-day TVL change of ' + fmtPct(row.g) + ', damped', 'x' + row.gm.toFixed(3)],
      ['Maturity — ' + fmtAge(row.a) + ' listed with no token', 'x' + row.mm.toFixed(3)],
      ['Breadth — TVL across ' + row.ch.length + ' chain' + (row.ch.length === 1 ? '' : 's'), 'x' + row.bm.toFixed(3)],
    ].forEach(function (pair) {
      dbody.appendChild(el('tr', null, el('td', { text: pair[0] }), el('td', { text: pair[1] })));
    });
    dbody.appendChild(el('tr', { 'class': 'total' }, el('td', { text: 'Implied value' }), el('td', { text: fmtUsd(row.v) })));
    decomp.appendChild(dbody);
    app.appendChild(decomp);

    app.appendChild(el('h3', { 'class': 'section', text: 'The farm plan' }));
    var plan = el('ol', { 'class': 'plan' });
    row.f.forEach(function (step) { plan.appendChild(el('li', { text: step })); });
    app.appendChild(plan);
  }

  // ------------------------------------------------------------- go
  function render() {
    var route = parseHash();
    if (route.path.indexOf('/protocol/') === 0) renderDetail(decodeURIComponent(route.path.slice('/protocol/'.length)));
    else renderBoard(route.params);
    app.setAttribute('aria-busy', 'false');
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);
  render();
})();
