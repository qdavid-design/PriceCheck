import { analyzePriceDrop } from '/dropAnalyzer.js';

const state = {
  days: 7,
  onlyDrops: true,
  lastResponse: null,
  importedProducts: [],
};

const els = {
  searchForm: document.getElementById('searchForm'),
  queryInput: document.getElementById('queryInput'),
  categorySelect: document.getElementById('categorySelect'),
  priceFromInput: document.getElementById('priceFromInput'),
  priceToInput: document.getElementById('priceToInput'),
  dayPills: document.getElementById('dayPills'),
  customDaysInput: document.getElementById('customDaysInput'),
  filterModeGroup: document.getElementById('filterModeGroup'),
  onlyDropsBtn: document.getElementById('onlyDropsBtn'),
  allItemsBtn: document.getElementById('allItemsBtn'),
  selectedPeriodLabel: document.getElementById('selectedPeriodLabel'),
  sortSelect: document.getElementById('sortSelect'),
  pagesSelect: document.getElementById('pagesSelect'),
  sourceStatusBadges: document.getElementById('sourceStatusBadges'),
  summaryBar: document.getElementById('summaryBar'),
  summaryText: document.getElementById('summaryText'),
  loadingState: document.getElementById('loadingState'),
  welcomeState: document.getElementById('welcomeState'),
  quickCategoryChips: document.getElementById('quickCategoryChips'),
  emptyState: document.getElementById('emptyState'),
  emptyHint: document.getElementById('emptyHint'),
  expand30DaysBtn: document.getElementById('expand30DaysBtn'),
  showAllItemsBtn: document.getElementById('showAllItemsBtn'),
  resultsGrid: document.getElementById('resultsGrid'),
  openImportBtn: document.getElementById('openImportBtn'),
  closeImportBtn: document.getElementById('closeImportBtn'),
  importModal: document.getElementById('importModal'),
  importForm: document.getElementById('importForm'),
  importTitle: document.getElementById('importTitle'),
  importUrl: document.getElementById('importUrl'),
  importPayload: document.getElementById('importPayload'),
};

function formatEur(val) {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return `${Number(val).toFixed(2).replace(/\.00$/, '')} €`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setDays(days) {
  state.days = days;
  els.customDaysInput.value = days > 0 ? String(days) : '';
  els.selectedPeriodLabel.textContent = days > 0 ? `per ${days} d.` : 'visa istorija';
  for (const btn of els.dayPills.querySelectorAll('.pill')) {
    btn.classList.toggle('active', Number(btn.dataset.days) === days);
  }
}

function setOnlyDrops(onlyDrops) {
  state.onlyDrops = Boolean(onlyDrops);
  els.onlyDropsBtn.classList.toggle('active', state.onlyDrops);
  els.allItemsBtn.classList.toggle('active', !state.onlyDrops);
}

async function loadCategories() {
  try {
    const res = await fetch('/api/categories');
    const data = await res.json();
    for (const cat of data.categories || []) {
      const opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = cat.label;
      els.categorySelect.appendChild(opt);

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'btn-chip';
      chip.style.padding = '8px 14px';
      chip.textContent = cat.label;
      chip.addEventListener('click', () => {
        els.categorySelect.value = cat.id;
        els.queryInput.value = '';
        runSearch();
      });
      els.quickCategoryChips.appendChild(chip);
    }
  } catch {
    // Ignore category load failure
  }
}

function getSelectedSources() {
  return Array.from(document.querySelectorAll('input[name="source"]:checked')).map((el) => el.value);
}

async function runSearch({ refresh = false } = {}) {
  const query = els.queryInput.value.trim();
  const category = els.categorySelect.value;
  if (!query && !category) {
    els.welcomeState.classList.remove('hidden');
    els.emptyState.classList.add('hidden');
    els.summaryBar.classList.add('hidden');
    els.resultsGrid.innerHTML = '';
    return;
  }

  const sources = getSelectedSources();
  if (sources.length === 0) {
    alert('Pasirinkite bent vieną šaltinį (pvz., kainos.lt).');
    return;
  }

  els.welcomeState.classList.add('hidden');
  els.loadingState.classList.remove('hidden');
  els.emptyState.classList.add('hidden');
  els.resultsGrid.innerHTML = '';

  const params = new URLSearchParams({
    q: query,
    category,
    days: String(state.days),
    onlyDrops: String(state.onlyDrops),
    sort: els.sortSelect.value,
    pages: els.pagesSelect.value,
    sources: sources.join(','),
  });
  if (els.priceFromInput.value) params.set('priceFrom', els.priceFromInput.value);
  if (els.priceToInput.value) params.set('priceTo', els.priceToInput.value);
  if (refresh) params.set('refresh', 'true');

  try {
    const res = await fetch(`/api/search?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Paieškos klaida');
    state.lastResponse = data;
    renderResponse(data);
  } catch (err) {
    els.resultsGrid.innerHTML = `<div class="card" style="padding:20px;color:#fca5a5;">Klaida: ${escapeHtml(err.message)}</div>`;
  } finally {
    els.loadingState.classList.add('hidden');
  }
}

function renderSourceBadges(sources = []) {
  els.sourceStatusBadges.innerHTML = '';
  for (const src of sources) {
    const span = document.createElement('span');
    if (src.status === 'ok') {
      span.className = 'badge badge-ok';
      span.textContent = `${src.source}: ${src.productCount} prek.`;
    } else if (src.status === 'blocked_by_challenge') {
      span.className = 'badge badge-warn';
      span.title = src.message || '';
      span.textContent = `${src.source}: Cloudflare patikra (403)`;
    } else if (src.status === 'skipped') {
      span.className = 'badge badge-warn';
      span.textContent = `${src.source}: praleista`;
    } else {
      span.className = 'badge badge-warn';
      span.title = src.message || '';
      span.textContent = `${src.source}: klaida`;
    }
    els.sourceStatusBadges.appendChild(span);
  }
}

function renderResponse(data) {
  renderSourceBadges(data.sources);
  els.welcomeState.classList.add('hidden');

  const reanalyzedImports = state.importedProducts
    .map((p) => ({
      ...p,
      analysis: analyzePriceDrop(p.history, state.days, {
        referenceDate: data.referenceDate,
        liveLowestPrice: p.lowPrice,
      }),
    }))
    .filter((p) => !state.onlyDrops || p.analysis.dropped);

  const allProducts = [...reanalyzedImports, ...(data.products || [])];

  const dayLabel = data.days > 0 ? `per paskutines ${data.days} d.` : 'per visą istoriją';
  els.summaryBar.classList.remove('hidden');
  els.summaryText.innerHTML = `Patikrinta <strong>${data.totalScanned + state.importedProducts.length}</strong> prekių · Rasta kritimų ${dayLabel}: <strong>${data.totalDropped + reanalyzedImports.filter((p) => p.analysis.dropped).length}</strong> · Rodoma: <strong>${allProducts.length}</strong>${data.fromCache ? ' · <em>(iš talpyklos)</em>' : ''}`;

  if (allProducts.length === 0) {
    els.emptyState.classList.remove('hidden');
    els.resultsGrid.innerHTML = '';
    return;
  }

  els.emptyState.classList.add('hidden');
  els.resultsGrid.innerHTML = '';
  for (const prod of allProducts) {
    els.resultsGrid.appendChild(createProductCard(prod));
  }
}

function createProductCard(product) {
  const a = product.analysis || {};
  const isAllTimeLow = Boolean(a.isAtAllTimeLow);
  const card = document.createElement('article');
  card.className = `product-card ${a.dropped ? 'has-drop' : ''} ${isAllTimeLow ? 'is-atl' : ''}`;

  const thumbHtml = product.image
    ? `<img class="thumb" src="${escapeHtml(product.image)}" alt="" loading="lazy" />`
    : `<div class="thumb-placeholder">🏷️</div>`;

  const atlBannerHtml = isAllTimeLow
    ? `<div class="atl-banner">🏆 Istorinis kainų dugnas</div>`
    : '';

  const dropBadgeHtml = a.dropped
    ? `<span class="drop-pill down">-${formatEur(a.dropAmount)} (-${a.dropPercent}%) · ${escapeHtml(a.dropDate)}</span>`
    : `<span class="drop-pill flat">${a.hasHistory ? 'Nekrito per langą' : 'Nėra grafiko'}</span>`;

  const oldPriceHtml =
    a.dropped && a.previousPrice > (product.lowPrice || 0)
      ? `<span class="old-price">${formatEur(a.previousPrice)}</span>`
      : '';

  const sellerName = product.cheapestSeller ? escapeHtml(product.cheapestSeller) : 'Keli pardavėjai';
  const offersLabel = product.offerCount ? `${product.offerCount} pasiūl.` : '';

  const recordLowNote = isAllTimeLow && a.allTimeLow
    ? `<span class="atl-note" title="Žemiausia kada nors užfiksuota kaina">📌 Rekordiškai žema: ${formatEur(a.allTimeLow)}</span>`
    : '';

  card.innerHTML = `
    ${atlBannerHtml}
    <div class="card-top">
      ${thumbHtml}
      <div class="card-meta">
        <div class="source-tag-row">
          <span class="source-tag">${escapeHtml(product.source)}</span>
          ${dropBadgeHtml}
        </div>
        <h3 class="product-title">
          <a href="${escapeHtml(product.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(product.title)}</a>
        </h3>
      </div>
    </div>

    <div class="price-row ${isAllTimeLow ? 'price-row-atl' : ''}">
      <div>
        <span class="current-price">${formatEur(product.lowPrice)}</span>
        ${oldPriceHtml}
      </div>
      <div class="seller-info">
        <strong>${sellerName}</strong>
        <span>${offersLabel}</span>
      </div>
    </div>
    ${recordLowNote}

    <div class="chart-box">
      <div class="chart-header">
        <span>Istorija (${a.history?.length || 0} tšk.)</span>
        <span>Min: ${formatEur(a.allTimeLow)} · Maks: ${formatEur(a.allTimeHigh)}</span>
      </div>
      <div class="chart-svg-wrap"></div>
    </div>

    <div class="card-footer">
      <span>${product.lastChangeLabel ? `Pask. pokytis: ${escapeHtml(product.lastChangeLabel)}` : a.cutoffDate ? `Langas nuo: ${a.cutoffDate}` : 'Visa istorija'}</span>
      <a href="${escapeHtml(product.url)}" target="_blank" rel="noopener noreferrer">Atidaryti prekę →</a>
    </div>
  `;

  const chartWrap = card.querySelector('.chart-svg-wrap');
  renderPriceChart(chartWrap, a);
  return card;
}

function renderPriceChart(container, analysis) {
  const history = analysis.history || [];
  if (history.length === 0) {
    container.innerHTML = `<div style="height:105px;display:grid;place-items:center;color:#64748b;font-size:0.8rem;">Kainų istorijos duomenų nėra</div>`;
    return;
  }

  const width = 330;
  const height = 110;
  const padL = 8;
  const padR = 8;
  const padT = 10;
  const padB = 18;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const times = history.map((p) => Date.parse(p.date));
  const minT = Math.min(...times);
  const maxT = Math.max(...times, minT + 86400000);
  const prices = history.map((p) => p.price);
  const minP = Math.min(...prices);
  const maxP = Math.max(...prices);
  const pSpan = maxP - minP || Math.max(1, minP * 0.05);
  const yMin = minP - pSpan * 0.12;
  const yMax = maxP + pSpan * 0.12;

  const xOf = (t) => padL + ((t - minT) / (maxT - minT)) * innerW;
  const yOf = (p) => padT + innerH - ((p - yMin) / (yMax - yMin)) * innerH;

  let pathD = '';
  for (let i = 0; i < history.length; i++) {
    const x = xOf(times[i]);
    const y = yOf(history[i].price);
    if (i === 0) {
      pathD += `M ${x.toFixed(1)} ${y.toFixed(1)}`;
    } else {
      const prevY = yOf(history[i - 1].price);
      pathD += ` L ${x.toFixed(1)} ${prevY.toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)}`;
    }
  }

  let windowRect = '';
  if (analysis.cutoffDate) {
    const cutT = Math.max(minT, Date.parse(analysis.cutoffDate));
    const endT = Math.min(maxT, Date.parse(analysis.referenceDate || history[history.length - 1].date));
    const rx = xOf(cutT);
    const rw = Math.max(4, xOf(endT) - rx);
    windowRect = `<rect x="${rx.toFixed(1)}" y="${padT}" width="${rw.toFixed(1)}" height="${innerH}" fill="rgba(16, 185, 129, 0.13)" stroke="rgba(16, 185, 129, 0.35)" stroke-dasharray="3 3" />`;
  }

  const circles = history
    .map((pt, idx) => {
      const cx = xOf(times[idx]).toFixed(1);
      const cy = yOf(pt.price).toFixed(1);
      const isDrop = analysis.dropDate === pt.date && analysis.dropped;
      const isAtl = pt.price === analysis.allTimeLow;
      const fill = isDrop ? '#10b981' : isAtl ? '#f59e0b' : '#60a5fa';
      const r = isDrop || isAtl ? 4.5 : 2.6;
      const extra = isAtl ? ` stroke="#78350f" stroke-width="1"` : '';
      return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"${extra} data-idx="${idx}" />`;
    })
    .join('');

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.width = '100%';
  svg.style.height = '112px';
  svg.style.display = 'block';
  svg.innerHTML = `
    ${windowRect}
    <path d="${pathD}" fill="none" stroke="#60a5fa" stroke-width="2" />
    ${circles}
    <text x="${padL}" y="${height - 4}" fill="#64748b" font-size="9">${history[0].date}</text>
    <text x="${width - padR}" y="${height - 4}" fill="#64748b" font-size="9" text-anchor="end">${history[history.length - 1].date}</text>
  `;

  const tooltip = document.createElement('div');
  tooltip.className = 'chart-tooltip hidden';
  container.style.position = 'relative';
  container.appendChild(svg);
  container.appendChild(tooltip);

  svg.addEventListener('mousemove', (ev) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((ev.clientX - rect.left) / rect.width) * width;
    let nearest = 0;
    let bestDist = Infinity;
    for (let i = 0; i < history.length; i++) {
      const d = Math.abs(xOf(times[i]) - relX);
      if (d < bestDist) {
        bestDist = d;
        nearest = i;
      }
    }
    const pt = history[nearest];
    const pxPct = (xOf(times[nearest]) / width) * 100;
    const pyPct = (yOf(pt.price) / height) * 100;
    tooltip.style.left = `${pxPct}%`;
    tooltip.style.top = `${pyPct}%`;
    tooltip.innerHTML = `<strong>${formatEur(pt.price)}</strong> · ${pt.date}${pt.seller ? `<br/>${escapeHtml(pt.seller)}` : ''}`;
    tooltip.classList.remove('hidden');
  });

  svg.addEventListener('mouseleave', () => {
    tooltip.classList.add('hidden');
  });
}

// Event bindings
els.searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (els.queryInput.value.trim()) {
    els.categorySelect.value = '';
  }
  runSearch();
});

els.dayPills.addEventListener('click', (e) => {
  const btn = e.target.closest('.pill');
  if (!btn) return;
  const days = Number(btn.dataset.days);
  setDays(days);
  runSearch();
});

els.customDaysInput.addEventListener('change', () => {
  const val = Math.max(1, Math.min(1000, Number(els.customDaysInput.value) || 7));
  setDays(val);
  runSearch();
});

els.filterModeGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('.mode-btn');
  if (!btn) return;
  setOnlyDrops(btn.dataset.onlyDrops === 'true');
  runSearch();
});

els.sortSelect.addEventListener('change', () => runSearch());
els.pagesSelect.addEventListener('change', () => runSearch());
els.categorySelect.addEventListener('change', () => {
  if (els.categorySelect.value) {
    els.queryInput.value = '';
  }
  runSearch();
});

els.expand30DaysBtn.addEventListener('click', () => {
  setDays(30);
  runSearch();
});

els.showAllItemsBtn.addEventListener('click', () => {
  setOnlyDrops(false);
  runSearch();
});

// Import kaina24.lt modal
els.openImportBtn.addEventListener('click', () => {
  els.importModal.classList.remove('hidden');
});
els.closeImportBtn.addEventListener('click', () => {
  els.importModal.classList.add('hidden');
});
els.importModal.querySelector('.modal-backdrop').addEventListener('click', () => {
  els.importModal.classList.add('hidden');
});

els.importForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await fetch('/api/import-kaina24', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: els.importTitle.value,
        url: els.importUrl.value,
        payload: els.importPayload.value,
        days: state.days,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Importo klaida');
    state.importedProducts.unshift(data.product);
    els.importModal.classList.add('hidden');
    if (state.lastResponse) {
      renderResponse(state.lastResponse);
    } else {
      renderResponse({ totalScanned: 0, totalDropped: 0, days: state.days, sources: [], products: [] });
    }
  } catch (err) {
    alert(err.message);
  }
});

// Init
await loadCategories();
setDays(7);
setOnlyDrops(true);
