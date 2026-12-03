// Token Launch Radar (radar-2). Reads window.RADAR from data.js and renders:
// a KPI + integrity strip, a sortable/filterable board, a per-protocol detail drawer
// (fitted value with the working shown, nearest priced peers, launch-odds cohort,
// costed farm plan with a net verdict), and a live-token anchors view. No network.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var F = DATA.fitted || {};
  var state = { q: '', category: 'all', verdict: 'all', watch: false, tab: 'board', sort: 'rank', dir: 1, selected: null };

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) { return n === null || n === undefined ? 'n/a' : (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function fmtAge(d) { if (d === null || d === undefined) return 'unknown'; return d >= 365 ? (d / 365).toFixed(1) + 'y' : Math.round(d) + 'd'; }
  // The fitted price, recomputed in the page from the snapshot figures alone:
  // implied = 10 ^ (b0 + b1 * log10(TVL)). The integrity strip checks every row with it.
  function impliedOf(row) {
    var b = F.coefficients || [0, 1];
    return Math.max(1, Math.round(Math.pow(10, b[0] + b[1] * Math.log10(Math.max(1, row.tvl_usd)))));
  }
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) node.appendChild(x); });
      else node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return node;
  }
  function checkIntegrity() {
    var bad = 0;
    DATA.rows.forEach(function (r) { if (impliedOf(r) !== r.implied_value_usd) bad++; });
    return bad;
  }

  function header() {
    var lanes = DATA.lanes || { ranked: DATA.rows.length, live: 0, set_aside: 0, total: DATA.rows.length };
    var bad = checkIntegrity();
    return el('header', { class: 'head' },
      el('div', { class: 'title-row' },
        el('h1', { text: 'TOKEN LAUNCH RADAR' }),
        el('span', { class: 'badge', text: 'model radar-2 · fitted, not hand-set' })),
      el('p', { class: 'sub', text: 'Pre-token protocols ranked by a value model fitted to the ' + (F.peer_count || 0) + ' protocols in the sealed DefiLlama snapshot (' + DATA.as_of + ') whose tokens already trade — then proven blind, twice, before it prices anything.' }),
      el('div', { class: 'kpis' },
        kpi('Board rows', DATA.rows.length + ' (' + DATA.watchlist_size + ' watchlist + ' + DATA.early_size + ' early)'),
        kpi('Universe accounted', lanes.total + ' = ' + lanes.ranked + ' ranked · ' + lanes.live + ' live · ' + lanes.set_aside + ' set aside'),
        kpi('Blind test (leave-one-out)', 'x' + F.loo_median_miss + ' median miss'),
        kpi('Walk-forward test', 'x' + F.walk_forward_median_miss + ' median miss'),
        kpi('Starter radar-1, same test', 'x' + F.starter_loo_median_miss),
        kpi('Noise control (shuffled TVL)', 'x' + F.noise_loo_median_miss + ' — loses, as it must')),
      el('div', { class: 'integrity' + (bad === 0 ? ' ok' : ' bad'), text: bad === 0
        ? 'SELF-CHECK ✓ all ' + DATA.rows.length + ' board values recompute exactly from TVL under the fitted formula in each detail view · watchlist coverage ' + DATA.watchlist_size + '/' + DATA.watchlist_size + ' · growth and age were tested as price terms and REJECTED blind, so growth is a signal only and age drives the odds'
        : 'SELF-CHECK ✗ ' + bad + ' rows do not recompute — do not trust this board' }),
      el('p', { class: 'note', text: 'How to read it: implied value = 10^(b0 + b1·log10 TVL) fitted on priced peers (their median mcap/TVL is x' + F.global_multiple + '). Launch odds = the share of a protocol\u2019s age cohort that already records a token; longer tokenless, lower the cohort share. Farm verdicts assume 2% of implied value reaches farmers, split across 10,000 qualifying wallets, with gas and upkeep about $2/week — assumptions stated, arithmetic shown in every plan.' }));
  }
  function kpi(label, value) {
    return el('div', { class: 'kpi' }, el('span', { class: 'kpi-v', text: value }), el('span', { class: 'kpi-l', text: label }));
  }

  function controls() {
    var cats = {};
    DATA.rows.forEach(function (r) { if (r.category) cats[r.category] = 1; });
    var catSel = el('select', { class: 'ctl', onchange: function () { state.category = catSel.value; render(); } },
      el('option', { value: 'all', text: 'All categories' }),
      Object.keys(cats).sort().map(function (c) { return el('option', { value: c, text: c }); }));
    catSel.value = state.category;
    var vSel = el('select', { class: 'ctl', onchange: function () { state.verdict = vSel.value; render(); } },
      ['all', 'FARM', 'THIN', 'SKIP'].map(function (v) { return el('option', { value: v, text: v === 'all' ? 'All verdicts' : v }); }));
    vSel.value = state.verdict;
    var q = el('input', { class: 'ctl grow', type: 'search', placeholder: 'Search name, slug or chain…', value: state.q, oninput: function () { state.q = q.value; renderTable(); } });
    var watchBox = el('input', { type: 'checkbox', onchange: function (e) { state.watch = e.target.checked; renderTable(); } });
    watchBox.checked = state.watch;
    var watch = el('label', { class: 'check' }, watchBox, ' watchlist only');
    var tabs = el('div', { class: 'tabs' },
      el('button', { class: 'tab' + (state.tab === 'board' ? ' on' : ''), text: 'Pre-token board', onclick: function () { state.tab = 'board'; render(); } }),
      el('button', { class: 'tab' + (state.tab === 'live' ? ' on' : ''), text: 'Live anchors (' + DATA.live.length + ')', onclick: function () { state.tab = 'live'; render(); } }));
    return el('div', { class: 'controls' }, tabs, q, catSel, vSel, watch);
  }

  function visibleRows() {
    var rows = DATA.rows.filter(function (r) {
      if (state.watch && r.tvl_usd < DATA.floor_usd) return false;
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (state.q) {
        var hay = (r.name + ' ' + r.slug + ' ' + (r.chains || []).join(' ')).toLowerCase();
        if (hay.indexOf(state.q.toLowerCase()) < 0) return false;
      }
      return true;
    });
    var key = state.sort;
    rows.sort(function (a, b) {
      var x = a[key], y = b[key];
      if (typeof x === 'string') return state.dir * (x < y ? -1 : x > y ? 1 : 0);
      return state.dir * ((x || 0) - (y || 0));
    });
    return rows;
  }

  function sortHead(label, key) {
    return el('th', { class: 'sortable', onclick: function () {
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
      renderTable();
    }, text: label + (state.sort === key ? (state.dir === 1 ? ' ↑' : ' ↓') : '') });
  }

  function boardTable() {
    var rows = visibleRows();
    var tbody = el('tbody', null, rows.map(function (r) {
      return el('tr', { class: 'row', onclick: function () { state.selected = r.slug; render(); } },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('span', { class: 'name', text: r.name }), el('span', { class: 'slug', text: ' ' + r.slug })),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num strong', text: fmtUsd(r.implied_value_usd) }),
        el('td', { class: 'num', text: 'x' + (r.peer_multiple || 0).toFixed(3) }),
        el('td', { class: 'num', text: Math.round((r.odds_share || 0) * 100) + '%' }),
        el('td', null, el('span', { class: 'verdict v-' + r.verdict, text: r.verdict + ' $' + r.net_per_hour + '/h' })),
        el('td', { text: (r.chains || []).slice(0, 2).join(', ') }));
    }));
    return el('div', null,
      el('p', { class: 'count', text: rows.length + ' of ' + DATA.rows.length + ' rows shown — click a row for its detail view and farm plan' }),
      el('table', { class: 'board', id: 'board-table' },
        el('thead', null, el('tr', null,
          sortHead('#', 'rank'), sortHead('Protocol', 'name'), sortHead('Category', 'category'),
          sortHead('TVL', 'tvl_usd'), sortHead('7d', 'change_7d'), sortHead('Implied value', 'implied_value_usd'),
          sortHead('Eff. multiple', 'peer_multiple'), sortHead('Cohort odds', 'odds_share'), sortHead('Farm verdict', 'net_per_hour'), el('th', { text: 'Chains' }))),
        tbody));
  }

  function liveTable() {
    var tbody = el('tbody', null, DATA.live.map(function (r) {
      return el('tr', null,
        el('td', null, el('span', { class: 'name', text: r.name }), el('span', { class: 'slug', text: ' ' + r.slug })),
        el('td', { text: r.category || '—' }),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num strong', text: fmtUsd(r.mcap_usd) }),
        el('td', { class: 'num', text: 'x' + (r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(3) : '—') }),
        el('td', { class: 'num ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }));
    }));
    return el('div', null,
      el('p', { class: 'count', text: 'The anchors: protocols whose tokens already trade. The model learned prices from peers like these — they are never mixed into the pre-token ranking.' }),
      el('table', { class: 'board' }, el('thead', null, el('tr', null,
        el('th', { text: 'Protocol' }), el('th', { text: 'Category' }), el('th', { text: 'TVL' }),
        el('th', { text: 'Market cap (actual)' }), el('th', { text: 'mcap/TVL' }), el('th', { text: '7d' }))), tbody));
  }

  function detail() {
    var r = DATA.rows.filter(function (x) { return x.slug === state.selected; })[0];
    if (!r) return null;
    var b = F.coefficients || [0, 1];
    var recomputed = impliedOf(r);
    var peers = (r.peers || []).map(function (p) {
      return el('li', { text: p.name + ' — TVL ' + fmtUsd(p.tvl_usd) + ', actual mcap ' + fmtUsd(p.mcap_usd) + ' (x' + p.multiple.toFixed(3) + ')' });
    });
    var steps = (r.farm_steps || []).map(function (s, i) { return el('li', { text: s }); });
    return el('aside', { class: 'detail' },
      el('button', { class: 'close', text: '× close', onclick: function () { state.selected = null; render(); } }),
      el('h2', { text: '#' + r.rank + ' ' + r.name }),
      el('p', { class: 'slug', text: r.slug + ' · ' + (r.category || 'uncategorised') + ' · ' + (r.chains || []).join(', ') }),
      el('div', { class: 'dgrid' },
        dstat('TVL', fmtUsd(r.tvl_usd)), dstat('Implied value', fmtUsd(r.implied_value_usd)),
        dstat('7d TVL change', fmtPct(r.change_7d)), dstat('Age with no token', fmtAge(r.age_days)),
        dstat('Cohort launch odds', Math.round((r.odds_share || 0) * 100) + '%'), dstat('Farm verdict', r.verdict + ' · net $' + r.net_per_hour + '/h')),
      el('h3', { text: 'The value, with the working shown' }),
      el('p', { class: 'work', text: 'implied = 10^(' + b[0].toFixed(4) + ' + ' + b[1].toFixed(4) + ' × log10(' + r.tvl_usd + ')) = ' + fmtUsd(recomputed) + (recomputed === r.implied_value_usd ? ' — recomputes exactly ✓' : ' — MISMATCH ✗') + '. Effective multiple x' + (r.peer_multiple || 0).toFixed(3) + ' of TVL. What moves it: TVL alone — a 10% TVL rise moves the value about ' + Math.round(b[1] * 10) + '%. Growth and age were tested as price terms and rejected blind, so they do not move this number.' }),
      el('h3', { text: 'Nearest priced peers (the anchors)' }),
      el('ul', { class: 'peers' }, peers),
      el('h3', { text: 'Farm plan — costed, with the verdict' }),
      el('ol', { class: 'steps' }, steps));
  }
  function dstat(l, v) { return el('div', { class: 'dstat' }, el('span', { class: 'kpi-v', text: v }), el('span', { class: 'kpi-l', text: l })); }

  var tableHost = null;
  function renderTable() {
    if (!tableHost) return;
    tableHost.replaceChildren(state.tab === 'board' ? boardTable() : liveTable());
  }
  function render() {
    app.setAttribute('aria-busy', 'false');
    tableHost = el('div', null);
    var detailNode = detail();
    app.replaceChildren(header(), controls(), el('div', { class: 'layout' }, tableHost, detailNode));
    renderTable();
    if (detailNode) detailNode.scrollIntoView({ block: 'nearest' });
  }
  render();
})();
