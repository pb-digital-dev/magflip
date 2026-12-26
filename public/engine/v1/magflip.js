/*! MagFlip engine v1 — plays any MagFlip manifest (v1). No dependencies. */
(function () {
  'use strict';

  var ICON = {
    prev: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
    next: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
    first: '<svg viewBox="0 0 24 24"><path d="M17 5l-7 7 7 7M8 5v14"/></svg>',
    last: '<svg viewBox="0 0 24 24"><path d="M7 5l7 7-7 7M16 5v14"/></svg>',
    toc: '<svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/></svg>',
    thumbs: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="7" height="7" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>',
    search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
    zoom: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5M11 8v6M8 11h6"/></svg>',
    zoomIn: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    zoomOut: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
    full: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
    unfull: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
    download: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M4 19h16"/></svg>',
    share: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7L11.5 6.8"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/></svg>',
    close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    link: '<svg viewBox="0 0 24 24"><path d="M9 7H7a5 5 0 0 0 0 10h2M15 7h2a5 5 0 0 1 0 10h-2M8 12h8"/></svg>'
  };

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null) return;
        if (k === 'class') el.className = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'text') el.textContent = v;
        else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
        else el.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c == null) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x != null) el.appendChild(x); });
      else el.appendChild(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function btn(icon, label, onclick, cls) {
    return h('button', { type: 'button', class: 'mf-btn' + (cls ? ' ' + cls : ''), 'aria-label': label, title: label, html: ICON[icon], onclick: onclick });
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  // Hotspots that open INSIDE the reader (a video page, an order form) instead of a new tab: a link whose
  // URL carries the fragment #mf-popup (set in InDesign, survives the PDF -> ingest path) or a hand-written
  // pages.links entry with popup:true. The target page must allow framing by the reader's host.
  function isPopup(l) { return !!l && (l.popup === true || (typeof l.url === 'string' && l.url.indexOf('#mf-popup') !== -1)); }
  function popupUrl(l) { return String(l.url).replace('#mf-popup', ''); }
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function MagFlip(root, opts) {
    this.root = root;
    this.opts = opts || {};
    this.manifestUrl = this.opts.manifest;
    this.base = this.manifestUrl.replace(/[^\/]*$/, '');
    this.mode = 'spread';
    this.views = [];
    this.view = 0;
    this.animating = false;
    this.searchData = null;
    this.thumbsBuilt = false;
    this.zoomScale = 1;
    this.el = {};
    this.build();
    this.load();
  }

  MagFlip.prototype.build = function () {
    var self = this, el = this.el, root = this.root;
    root.classList.add('mf');
    root.setAttribute('data-mode', 'spread');
    root.innerHTML = '';
    if (this.opts.accent) root.style.setProperty('--mf-accent', this.opts.accent);

    el.brand = h('div', { class: 'mf-brand' });
    el.title = h('div', { class: 'mf-title' });
    el.btnToc = btn('toc', 'Contents', function () { self.togglePanel('toc'); });
    el.btnThumbs = btn('thumbs', 'Pages', function () { self.toggleThumbs(); });
    el.btnSearch = btn('search', 'Search', function () { self.togglePanel('search'); });
    el.top = h('header', { class: 'mf-top' }, el.brand, el.title, h('div', { class: 'mf-actions' }, el.btnToc, el.btnThumbs, el.btnSearch));

    el.book = h('div', { class: 'mf-book' });
    el.edgePrev = btn('prev', 'Previous page', function () { self.prev(); }, 'mf-edge mf-edge-prev');
    el.edgeNext = btn('next', 'Next page', function () { self.next(); }, 'mf-edge mf-edge-next');
    el.stage = h('div', { class: 'mf-stage' }, el.edgePrev, el.book, el.edgeNext);

    el.pageInput = h('input', { type: 'text', inputmode: 'numeric', 'aria-label': 'Page number' });
    el.pageCount = h('span', { class: 'mf-pagecount' });
    el.pageBox = h('form', { class: 'mf-pagebox', onsubmit: function (e) { e.preventDefault(); var n = parseInt(el.pageInput.value, 10); if (n) self.goToPage(n); el.pageInput.blur(); } }, el.pageInput, el.pageCount);
    el.btnFirst = btn('first', 'First page', function () { self.first(); }, 'mf-hide-sm');
    el.btnPrev = btn('prev', 'Previous page', function () { self.prev(); });
    el.btnNext = btn('next', 'Next page', function () { self.next(); });
    el.btnLast = btn('last', 'Last page', function () { self.last(); }, 'mf-hide-sm');
    el.btnZoom = btn('zoom', 'Zoom', function () { self.openZoom(); });
    el.btnFull = btn('full', 'Full screen', function () { self.toggleFullscreen(); });
    el.btnShare = btn('share', 'Copy link to this page', function () { self.share(); });
    el.btnDownload = h('a', { class: 'mf-btn', 'aria-label': 'Download PDF', title: 'Download PDF', html: ICON.download, download: '' });
    el.btnDownload.hidden = true;
    el.bar = h('footer', { class: 'mf-bar' },
      el.btnFirst, el.btnPrev, el.pageBox, el.btnNext, el.btnLast,
      h('span', { class: 'mf-sep' }),
      el.btnZoom, el.btnFull, el.btnDownload, el.btnShare);

    el.thumbStrip = h('div', { class: 'mf-thumbstrip' });
    el.thumbs = h('div', { class: 'mf-thumbs' }, el.thumbStrip);

    el.tocBody = h('div', { class: 'mf-panel-body' });
    el.tocPanel = h('aside', { class: 'mf-panel mf-panel-toc', 'aria-label': 'Contents' },
      h('div', { class: 'mf-panel-head' }, 'Contents', btn('close', 'Close', function () { self.closePanels(); })), el.tocBody);

    el.searchInput = h('input', { type: 'search', placeholder: 'Search this issue', 'aria-label': 'Search this issue', autocomplete: 'off' });
    el.searchCount = h('div', { class: 'mf-search-count' });
    el.searchBody = h('div', { class: 'mf-panel-body' });
    var timer = null;
    el.searchInput.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { self.search(el.searchInput.value); }, 220); });
    el.searchPanel = h('aside', { class: 'mf-panel mf-panel-search', 'aria-label': 'Search' },
      h('div', { class: 'mf-panel-head' }, 'Search', btn('close', 'Close', function () { self.closePanels(); })),
      h('form', { class: 'mf-search-form', onsubmit: function (e) { e.preventDefault(); self.search(el.searchInput.value); } }, el.searchInput),
      el.searchCount, el.searchBody);

    el.zoomInner = h('div', { class: 'mf-zoom-inner' });
    el.zoomScroll = h('div', { class: 'mf-zoom-scroll' }, el.zoomInner);
    el.zoomLevel = h('span', { class: 'mf-zoom-level' });
    el.zoom = h('div', { class: 'mf-zoom', hidden: '' },
      h('div', { class: 'mf-zoom-tools' },
        btn('zoomOut', 'Zoom out', function () { self.setZoom(self.zoomScale / 1.35); }),
        el.zoomLevel,
        btn('zoomIn', 'Zoom in', function () { self.setZoom(self.zoomScale * 1.35); }),
        h('span', { class: 'mf-sep' }),
        btn('prev', 'Previous page', function () { self.prev(); self.fillZoom(); }),
        btn('next', 'Next page', function () { self.next(); self.fillZoom(); }),
        h('span', { class: 'mf-sep' }),
        btn('close', 'Close zoom', function () { self.closeZoom(); })),
      el.zoomScroll);

    el.popupTitle = h('span', { class: 'mf-popup-title' });
    el.popupOpen = h('a', { class: 'mf-btn', target: '_blank', rel: 'noopener', 'aria-label': 'Open in a new tab', title: 'Open in a new tab', html: ICON.link });
    el.popupClose = btn('close', 'Close', function () { self.closePopup(); });
    el.popupFrame = h('iframe', { class: 'mf-popup-frame', title: 'Embedded page', allow: 'autoplay; fullscreen; picture-in-picture', allowfullscreen: '', referrerpolicy: 'strict-origin-when-cross-origin' });
    el.popup = h('div', { class: 'mf-popup', hidden: '', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Embedded page' },
      h('div', { class: 'mf-popup-tools' }, el.popupTitle, el.popupOpen, el.popupClose),
      h('div', { class: 'mf-popup-body', onclick: function (e) { if (e.target === e.currentTarget) self.closePopup(); } }, el.popupFrame));

    el.loader = h('div', { class: 'mf-loader' }, h('div', { class: 'mf-spinner' }));
    el.toast = h('div', { class: 'mf-toast', role: 'status' });

    root.appendChild(el.top);
    root.appendChild(el.stage);
    root.appendChild(el.thumbs);
    root.appendChild(el.bar);
    root.appendChild(el.tocPanel);
    root.appendChild(el.searchPanel);
    root.appendChild(el.zoom);
    root.appendChild(el.popup);
    root.appendChild(el.toast);
    root.appendChild(el.loader);
    this.bindEvents();
  };

  MagFlip.prototype.load = function () {
    var self = this;
    fetch(this.manifestUrl, { cache: 'no-cache' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (m) {
      if (!m || m.magflip !== 1 || !m.pages || !m.pages.length) throw new Error('Not a MagFlip v1 manifest');
      self.m = m;
      self.applyManifest();
      self.relayout(true);
      var start = self.pageFromHash() || (m.options && m.options.startPage) || 1;
      self.view = Math.max(0, self.viewOfPage(clamp(start, 1, m.pageCount)));
      self.render();
      self.waitForImages().then(function () { self.el.loader.classList.add('mf-hide'); });
    }).catch(function (e) {
      self.el.loader.classList.add('mf-hide');
      self.root.appendChild(h('div', { class: 'mf-error' }, h('div', null, h('div', { text: 'This issue could not be loaded.' }), h('div', { text: String(e.message || e), style: 'font-size:12px;margin-top:6px' }))));
    });
  };

  MagFlip.prototype.applyManifest = function () {
    var m = this.m, el = this.el, o = m.options || {};
    document.title = m.title || document.title;
    el.title.textContent = m.title || '';
    if (o.brandColor && !this.opts.accent) this.root.style.setProperty('--mf-accent', o.brandColor);
    if (o.logo) {
      var logoSrc = /^https?:\/\//i.test(o.logo) ? o.logo : this.base + o.logo;
      var logoImg = h('img', { src: logoSrc, alt: o.brandTitle || m.publication || '' });
      // Brand link navigates THIS tab (the reader is usually opened from the
      // site in a new tab, so "back to the site" should not open another).
      el.brand.appendChild(o.brandUrl ? h('a', { class: 'mf-brand-link', href: o.brandUrl, title: o.brandTitle || 'Back to the site' }, logoImg) : logoImg);
    }
    el.pageCount.textContent = '/ ' + m.pageCount;
    if (o.download) { el.btnDownload.href = this.base + o.download; el.btnDownload.hidden = false; }
    var p1 = m.pages[0];
    this.aspect = (p1.w && p1.h) ? p1.w / p1.h : ((m.pageSize && m.pageSize.width && m.pageSize.height) ? m.pageSize.width / m.pageSize.height : 0.773);
    this.allowSpreads = o.spreads !== false;
    // TOC panel
    el.tocBody.innerHTML = '';
    var toc = m.toc || [];
    if (!toc.length) el.tocBody.appendChild(h('div', { class: 'mf-empty', text: 'No contents listed for this issue.' }));
    var self = this;
    toc.forEach(function (t) {
      el.tocBody.appendChild(h('button', { type: 'button', class: 'mf-toc-item', onclick: function () { self.goToPage(t.page); if (window.innerWidth < 900) self.closePanels(); } },
        h('span', { class: 'mf-toc-page', text: t.page }), h('span', { class: 'mf-toc-title', text: t.title })));
    });
  };

  // ---------- layout ----------
  MagFlip.prototype.decideMode = function () {
    var r = this.el.stage.getBoundingClientRect();
    return (this.allowSpreads && r.width > r.height && r.width >= 720) ? 'spread' : 'single';
  };
  MagFlip.prototype.computeViews = function () {
    var N = this.m.pageCount, views = [];
    if (this.mode === 'spread') {
      views.push([null, 1]);
      for (var p = 2; p <= N; p += 2) views.push([p, p + 1 <= N ? p + 1 : null]);
    } else {
      for (var q = 1; q <= N; q++) views.push([q]);
    }
    this.views = views;
  };
  MagFlip.prototype.viewOfPage = function (p) {
    for (var i = 0; i < this.views.length; i++) if (this.views[i].indexOf(p) !== -1) return i;
    return 0;
  };
  MagFlip.prototype.currentPage = function () {
    var v = this.views[this.view] || [];
    return v[0] || v[1] || 1;
  };
  MagFlip.prototype.relayout = function (initial) {
    var mode = this.decideMode();
    if (mode !== this.mode || initial) {
      var cur = initial ? null : this.currentPage();
      this.mode = mode;
      this.root.setAttribute('data-mode', mode);
      this.computeViews();
      if (cur) this.view = this.viewOfPage(cur);
      if (!initial) this.render();
    }
    this.sizeBook();
  };
  MagFlip.prototype.sizeBook = function () {
    var r = this.el.stage.getBoundingClientRect();
    var cs = getComputedStyle(this.el.stage);
    var W = r.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    var H = r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    var ar = this.aspect, pageH, pageW;
    if (this.mode === 'spread') { pageH = Math.min(H, (W / 2) / ar); pageW = pageH * ar; this.el.book.style.width = (pageW * 2) + 'px'; }
    else { pageH = Math.min(H, W / ar); pageW = pageH * ar; this.el.book.style.width = pageW + 'px'; }
    this.el.book.style.height = pageH + 'px';
    this.pageW = pageW; this.pageH = pageH;
  };

  // ---------- rendering ----------
  MagFlip.prototype.pageEl = function (n, side, size) {
    var self = this;
    var el = h('div', { class: 'mf-page mf-' + side });
    if (!n) { el.classList.add('mf-blank'); return el; }
    var p = this.m.pages[n - 1];
    el.appendChild(h('img', { src: this.base + p.img[size || 'medium'], alt: 'Page ' + n, draggable: 'false', decoding: 'async' }));
    var links = h('div', { class: 'mf-links' });
    (p.links || []).forEach(function (l) {
      var a;
      if (l.url && isPopup(l)) a = h('button', { type: 'button', class: 'mf-link mf-link-popup', title: l.title || 'Play video', 'aria-label': l.title || 'Play video', onclick: function (e) { e.stopPropagation(); self.openPopup(l); } });
      else if (l.url) a = h('a', { class: 'mf-link', href: l.url, target: '_blank', rel: 'noopener', title: l.url, 'aria-label': 'Open ' + l.url });
      else a = h('button', { type: 'button', class: 'mf-link', title: 'Go to page ' + l.page, 'aria-label': 'Go to page ' + l.page, onclick: function (e) { e.stopPropagation(); self.goToPage(l.page); } });
      a.style.left = (l.x * 100) + '%'; a.style.top = (l.y * 100) + '%';
      a.style.width = (l.w * 100) + '%'; a.style.height = (l.h * 100) + '%';
      a.addEventListener('dblclick', function (e) { e.stopPropagation(); });
      links.appendChild(a);
    });
    el.appendChild(links);
    if (side !== 'zoom') el.addEventListener('dblclick', function () { self.openZoom(n); });
    return el;
  };
  MagFlip.prototype.render = function () {
    var v = this.views[this.view], book = this.el.book;
    book.innerHTML = '';
    if (this.mode === 'spread') { book.appendChild(this.pageEl(v[0], 'left')); book.appendChild(this.pageEl(v[1], 'right')); }
    else book.appendChild(this.pageEl(v[0], 'single'));
    this.afterRender();
  };
  MagFlip.prototype.afterRender = function () {
    var v = this.views[this.view], el = this.el;
    el.pageInput.value = (this.mode === 'spread' && v[0] && v[1]) ? v[0] + '-' + v[1] : String(v[0] || v[1]);
    var atStart = this.view === 0, atEnd = this.view === this.views.length - 1;
    [el.btnPrev, el.btnFirst, el.edgePrev].forEach(function (b) { b.disabled = atStart; });
    [el.btnNext, el.btnLast, el.edgeNext].forEach(function (b) { b.disabled = atEnd; });
    this.writeHash();
    this.markThumb();
    this.preload();
  };
  MagFlip.prototype.preload = function () {
    var self = this;
    [this.view - 1, this.view + 1, this.view + 2].forEach(function (i) {
      var v = self.views[i]; if (!v) return;
      v.forEach(function (n) { if (n) { var im = new Image(); im.src = self.base + self.m.pages[n - 1].img.medium; } });
    });
  };
  MagFlip.prototype.waitForImages = function () {
    var imgs = Array.prototype.slice.call(this.el.book.querySelectorAll('img'));
    return Promise.race([
      Promise.all(imgs.map(function (im) { return im.decode ? im.decode().catch(function () {}) : Promise.resolve(); })),
      new Promise(function (res) { setTimeout(res, 4000); })
    ]);
  };

  // ---------- navigation ----------
  MagFlip.prototype.goToView = function (target, instant) {
    var self = this;
    target = clamp(target, 0, this.views.length - 1);
    if (target === this.view || this.animating) return;
    var dir = target > this.view ? 1 : -1;
    var adjacent = Math.abs(target - this.view) === 1;
    var done = function () { self.view = target; self.render(); };
    if (instant || reduceMotion || !adjacent) { done(); return; }
    if (this.mode === 'spread') this.flip(target, dir, done);
    else this.slide(target, dir, done);
  };
  MagFlip.prototype.flip = function (target, dir, done) {
    var self = this, book = this.el.book;
    var cur = this.views[this.view], nxt = this.views[target];
    var leaf;
    if (dir > 0) {
      book.replaceChild(this.pageEl(nxt[1], 'right'), book.querySelector('.mf-right'));
      leaf = h('div', { class: 'mf-leaf mf-leaf-fwd' },
        h('div', { class: 'mf-face mf-face-front' }, this.pageEl(cur[1], 'face')),
        h('div', { class: 'mf-face mf-face-back' }, this.pageEl(nxt[0], 'face')));
    } else {
      book.replaceChild(this.pageEl(nxt[0], 'left'), book.querySelector('.mf-left'));
      leaf = h('div', { class: 'mf-leaf mf-leaf-back' },
        h('div', { class: 'mf-face mf-face-front' }, this.pageEl(cur[0], 'face')),
        h('div', { class: 'mf-face mf-face-back' }, this.pageEl(nxt[1], 'face')));
    }
    book.appendChild(leaf);
    this.animating = true;
    var finished = false;
    var finish = function () { if (finished) return; finished = true; self.animating = false; done(); };
    leaf.addEventListener('transitionend', function (e) { if (e.target === leaf) finish(); });
    setTimeout(finish, 900);
    requestAnimationFrame(function () { requestAnimationFrame(function () { leaf.classList.add('mf-turning'); }); });
  };
  MagFlip.prototype.slide = function (target, dir, done) {
    var self = this, book = this.el.book;
    var cur = book.querySelector('.mf-page');
    var nxt = this.pageEl(this.views[target][0], 'single');
    nxt.classList.add(dir > 0 ? 'mf-enter-right' : 'mf-enter-left');
    book.appendChild(nxt);
    this.animating = true;
    var finished = false;
    var finish = function () { if (finished) return; finished = true; self.animating = false; done(); };
    nxt.addEventListener('transitionend', function (e) { if (e.target === nxt) finish(); });
    setTimeout(finish, 500);
    requestAnimationFrame(function () { requestAnimationFrame(function () {
      nxt.classList.remove('mf-enter-right', 'mf-enter-left');
      if (cur) cur.classList.add(dir > 0 ? 'mf-exit-left' : 'mf-exit-right');
    }); });
  };
  MagFlip.prototype.next = function () { this.goToView(this.view + 1); };
  MagFlip.prototype.prev = function () { this.goToView(this.view - 1); };
  MagFlip.prototype.first = function () { this.goToView(0, true); };
  MagFlip.prototype.last = function () { this.goToView(this.views.length - 1, true); };
  MagFlip.prototype.goToPage = function (n) {
    if (!this.m) return;
    n = clamp(parseInt(n, 10) || 1, 1, this.m.pageCount);
    this.goToView(this.viewOfPage(n));
  };

  MagFlip.prototype.pageFromHash = function () {
    var m = (location.hash || '').match(/(?:p|page)=(\d+)|^#(\d+)$/);
    return m ? parseInt(m[1] || m[2], 10) : 0;
  };
  MagFlip.prototype.writeHash = function () {
    var n = this.currentPage();
    if (this.pageFromHash() === n) return;
    try { history.replaceState(null, '', '#p=' + n); } catch (e) { /* ignore */ }
  };

  // ---------- panels ----------
  MagFlip.prototype.togglePanel = function (which) {
    var el = this.el, open = which === 'toc' ? el.tocPanel : el.searchPanel;
    var isOpen = open.classList.contains('mf-open');
    this.closePanels();
    if (!isOpen) {
      open.classList.add('mf-open');
      (which === 'toc' ? el.btnToc : el.btnSearch).classList.add('mf-on');
      if (which === 'search') setTimeout(function () { el.searchInput.focus(); }, 250);
    }
  };
  MagFlip.prototype.closePanels = function () {
    var el = this.el;
    el.tocPanel.classList.remove('mf-open'); el.searchPanel.classList.remove('mf-open');
    el.btnToc.classList.remove('mf-on'); el.btnSearch.classList.remove('mf-on');
  };
  MagFlip.prototype.toggleThumbs = function () {
    var open = this.root.classList.toggle('mf-thumbs-open');
    this.el.btnThumbs.classList.toggle('mf-on', open);
    if (open && !this.thumbsBuilt) this.buildThumbs();
    if (open) this.markThumb();
  };
  MagFlip.prototype.buildThumbs = function () {
    var self = this, strip = this.el.thumbStrip;
    this.m.pages.forEach(function (p) {
      strip.appendChild(h('button', { type: 'button', class: 'mf-thumb', 'data-page': p.n, onclick: function () { self.goToPage(p.n); } },
        h('img', { src: self.base + p.img.thumb, alt: 'Page ' + p.n, loading: 'lazy', draggable: 'false' }), h('span', { text: p.n })));
    });
    this.thumbsBuilt = true;
  };
  MagFlip.prototype.markThumb = function () {
    if (!this.thumbsBuilt) return;
    var v = this.views[this.view], strip = this.el.thumbStrip, firstEl = null;
    Array.prototype.forEach.call(strip.children, function (t) {
      var on = v.indexOf(parseInt(t.getAttribute('data-page'), 10)) !== -1;
      t.classList.toggle('mf-current', on);
      if (on && !firstEl) firstEl = t;
    });
    if (firstEl && this.root.classList.contains('mf-thumbs-open')) {
      var left = firstEl.offsetLeft - strip.clientWidth / 2 + firstEl.offsetWidth / 2;
      strip.scrollTo({ left: left, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
  };

  // ---------- search ----------
  MagFlip.prototype.ensureSearch = function () {
    var self = this;
    if (this.searchData) return Promise.resolve(this.searchData);
    if (!this.m.search) return Promise.resolve(null);
    return fetch(this.base + this.m.search).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) { self.searchData = d; return d; }).catch(function () { return null; });
  };
  MagFlip.prototype.search = function (q) {
    var self = this, el = this.el;
    q = String(q || '').trim();
    el.searchBody.innerHTML = '';
    el.searchCount.textContent = '';
    if (q.length < 2) return;
    this.ensureSearch().then(function (d) {
      if (!d || !d.pages) { el.searchCount.textContent = 'Search is not available for this issue.'; return; }
      var needle = q.toLowerCase(), hits = 0, pagesHit = 0;
      d.pages.forEach(function (p) {
        var t = p.t || '', lower = t.toLowerCase(), idx = lower.indexOf(needle);
        if (idx === -1) return;
        var count = 0, i = idx;
        while (i !== -1) { count++; i = lower.indexOf(needle, i + needle.length); }
        hits += count; pagesHit++;
        var a = Math.max(0, idx - 70), b = Math.min(t.length, idx + needle.length + 90);
        var snip = (a > 0 ? '…' : '') + esc(t.slice(a, idx)) + '<mark>' + esc(t.slice(idx, idx + needle.length)) + '</mark>' + esc(t.slice(idx + needle.length, b)) + (b < t.length ? '…' : '');
        el.searchBody.appendChild(h('button', { type: 'button', class: 'mf-result', onclick: function () { self.goToPage(p.n); if (window.innerWidth < 900) self.closePanels(); } },
          h('span', { class: 'mf-result-page', text: 'Page ' + p.n + (count > 1 ? ' · ' + count + ' matches' : '') }),
          h('span', { class: 'mf-result-snip', html: snip.replace(/\n/g, ' ') })));
      });
      el.searchCount.textContent = hits ? hits + ' match' + (hits === 1 ? '' : 'es') + ' on ' + pagesHit + ' page' + (pagesHit === 1 ? '' : 's') : 'No matches for "' + q + '".';
    });
  };

  // ---------- zoom ----------
  MagFlip.prototype.openZoom = function (pageHint) {
    if (pageHint) { var vi = this.viewOfPage(pageHint); if (vi !== this.view) { this.view = vi; this.render(); } }
    this.el.zoom.hidden = false;
    this.root.classList.add('mf-zooming');
    this.zoomScale = 1;
    this.fillZoom();
    this.setZoom(1.5);
  };
  MagFlip.prototype.closeZoom = function () {
    this.el.zoom.hidden = true;
    this.root.classList.remove('mf-zooming');
    this.el.zoomInner.innerHTML = '';
  };
  // ---------- popup: a page (video, order form) shown inside the reader ----------
  MagFlip.prototype.openPopup = function (l) {
    var url = popupUrl(l), el = this.el, host = url;
    try { host = new URL(url, location.href).host; } catch (e) { /* keep the url as the title */ }
    el.popupTitle.textContent = l.title || host;
    el.popupOpen.href = url;
    el.popupFrame.src = url;
    el.popup.hidden = false;
    this.root.classList.add('mf-popup-open');
    el.popupClose.focus();
  };
  MagFlip.prototype.closePopup = function () {
    var el = this.el;
    if (el.popup.hidden) return;
    el.popupFrame.src = 'about:blank';
    el.popup.hidden = true;
    this.root.classList.remove('mf-popup-open');
  };
  MagFlip.prototype.fillZoom = function () {
    var self = this, inner = this.el.zoomInner, v = this.views[this.view];
    inner.innerHTML = '';
    var pages = v.filter(function (n) { return !!n; });
    pages.forEach(function (n) { inner.appendChild(self.pageEl(n, 'zoom', 'large')); });
    this.zoomPages = pages.length;
    this.setZoom(this.zoomScale || 1, true);
  };
  MagFlip.prototype.setZoom = function (scale, keepScroll) {
    var sc = this.el.zoomScroll, inner = this.el.zoomInner;
    scale = clamp(scale, 1, 6);
    var cw = sc.clientWidth, ch = sc.clientHeight;
    // base = fit the spread to the viewport
    var pages = this.zoomPages || 1;
    var baseW = Math.min(cw, ch * this.aspect * pages), baseH = baseW / (this.aspect * pages);
    var oldW = inner.offsetWidth || baseW, oldH = inner.offsetHeight || baseH;
    var cx = (sc.scrollLeft + cw / 2) / oldW, cy = (sc.scrollTop + ch / 2) / oldH;
    var W = Math.round(baseW * scale), H = Math.round(baseH * scale);
    inner.style.width = W + 'px'; inner.style.height = H + 'px';
    inner.style.marginTop = Math.max(0, (ch - H) / 2) + 'px';
    this.zoomScale = scale;
    this.el.zoomLevel.textContent = Math.round(scale * 100) + '%';
    if (keepScroll) { sc.scrollLeft = cx * W - cw / 2; sc.scrollTop = cy * H - ch / 2; }
    else { sc.scrollLeft = cx * W - cw / 2; sc.scrollTop = cy * H - ch / 2; }
  };

  // ---------- misc ----------
  MagFlip.prototype.toggleFullscreen = function () {
    var d = document;
    if (d.fullscreenElement) { if (d.exitFullscreen) d.exitFullscreen(); }
    else if (this.root.requestFullscreen) this.root.requestFullscreen().catch(function () {});
  };
  MagFlip.prototype.share = function () {
    var self = this, url = location.href.split('#')[0] + '#p=' + this.currentPage();
    var ok = function () { self.toast('Link copied'); };
    var fail = function () { window.prompt('Copy this link', url); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(ok, fail); else fail();
  };
  MagFlip.prototype.toast = function (msg) {
    var t = this.el.toast; t.textContent = msg; t.classList.add('mf-show');
    clearTimeout(this._toastTimer); this._toastTimer = setTimeout(function () { t.classList.remove('mf-show'); }, 1800);
  };

  MagFlip.prototype.bindEvents = function () {
    var self = this, el = this.el;
    if (window.ResizeObserver) new ResizeObserver(function () { if (self.m) self.relayout(false); }).observe(el.stage);
    else window.addEventListener('resize', function () { if (self.m) self.relayout(false); });
    document.addEventListener('fullscreenchange', function () { el.btnFull.innerHTML = document.fullscreenElement ? ICON.unfull : ICON.full; });
    window.addEventListener('hashchange', function () { var p = self.pageFromHash(); if (p && self.m && p !== self.currentPage()) self.goToPage(p); });

    document.addEventListener('keydown', function (e) {
      if (!self.m) return;
      var t = e.target, tag = t && t.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) { if (e.key === 'Escape') t.blur(); return; }
      if (!el.popup.hidden) { if (e.key === 'Escape') self.closePopup(); return; }
      var zooming = !el.zoom.hidden;
      switch (e.key) {
        case 'ArrowRight': case 'PageDown': case ' ': e.preventDefault(); self.next(); if (zooming) self.fillZoom(); break;
        case 'ArrowLeft': case 'PageUp': e.preventDefault(); self.prev(); if (zooming) self.fillZoom(); break;
        case 'Home': e.preventDefault(); self.first(); if (zooming) self.fillZoom(); break;
        case 'End': e.preventDefault(); self.last(); if (zooming) self.fillZoom(); break;
        case 'Escape': if (zooming) self.closeZoom(); else { self.closePanels(); if (self.root.classList.contains('mf-thumbs-open')) self.toggleThumbs(); } break;
        case '+': case '=': if (zooming) self.setZoom(self.zoomScale * 1.35); else self.openZoom(); break;
        case '-': if (zooming) self.setZoom(self.zoomScale / 1.35); break;
        case 'f': self.toggleFullscreen(); break;
        case 't': self.toggleThumbs(); break;
        case 'c': self.togglePanel('toc'); break;
        case '/': e.preventDefault(); self.togglePanel('search'); break;
        default: return;
      }
    });

    // swipe on the stage
    var sx = 0, sy = 0, st = 0;
    el.stage.addEventListener('touchstart', function (e) { if (e.touches.length !== 1) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; st = Date.now(); }, { passive: true });
    el.stage.addEventListener('touchend', function (e) {
      if (!st) return;
      var dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy, dt = Date.now() - st; st = 0;
      if (dt < 700 && Math.abs(dx) > 48 && Math.abs(dy) < 80) { if (dx < 0) self.next(); else self.prev(); }
    }, { passive: true });

    // zoom overlay: drag to pan, ctrl+wheel to zoom, pinch on touch
    var sc = el.zoomScroll, dragging = false, dx0 = 0, dy0 = 0, sl0 = 0, st0 = 0;
    sc.addEventListener('mousedown', function (e) { if (e.button !== 0 || e.target.closest('.mf-link')) return; dragging = true; dx0 = e.clientX; dy0 = e.clientY; sl0 = sc.scrollLeft; st0 = sc.scrollTop; sc.classList.add('mf-dragging'); e.preventDefault(); });
    window.addEventListener('mousemove', function (e) { if (!dragging) return; sc.scrollLeft = sl0 - (e.clientX - dx0); sc.scrollTop = st0 - (e.clientY - dy0); });
    window.addEventListener('mouseup', function () { dragging = false; sc.classList.remove('mf-dragging'); });
    sc.addEventListener('wheel', function (e) { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); self.setZoom(self.zoomScale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), true); }, { passive: false });
    sc.addEventListener('dblclick', function (e) { if (e.target.closest('.mf-link')) return; self.setZoom(self.zoomScale >= 2.5 ? 1 : self.zoomScale * 1.6, true); });
    var pinchDist = 0, pinchScale = 1;
    sc.addEventListener('touchstart', function (e) { if (e.touches.length === 2) { pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); pinchScale = self.zoomScale; } }, { passive: true });
    sc.addEventListener('touchmove', function (e) {
      if (e.touches.length !== 2 || !pinchDist) return;
      e.preventDefault();
      var d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      self.setZoom(pinchScale * (d / pinchDist), true);
    }, { passive: false });
    sc.addEventListener('touchend', function () { pinchDist = 0; }, { passive: true });
    // touch swipe inside zoom to change page when not zoomed in
    var zx = 0, zt = 0;
    sc.addEventListener('touchstart', function (e) { if (e.touches.length === 1) { zx = e.touches[0].clientX; zt = Date.now(); } }, { passive: true });
    sc.addEventListener('touchend', function (e) {
      if (!zt || self.zoomScale > 1.05) { zt = 0; return; }
      var dx = e.changedTouches[0].clientX - zx, dt = Date.now() - zt; zt = 0;
      if (dt < 600 && Math.abs(dx) > 60) { if (dx < 0) self.next(); else self.prev(); self.fillZoom(); }
    }, { passive: true });
  };

  // ---------- public API + auto-init ----------
  window.MagFlip = {
    mount: function (el, opts) { return new MagFlip(el, opts); },
    version: 1
  };
  function autoInit() {
    var nodes = document.querySelectorAll('[data-magflip-manifest]');
    Array.prototype.forEach.call(nodes, function (el) {
      if (el.__magflip) return;
      el.__magflip = new MagFlip(el, { manifest: el.getAttribute('data-magflip-manifest'), accent: el.getAttribute('data-magflip-accent') || null });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoInit); else autoInit();
})();
