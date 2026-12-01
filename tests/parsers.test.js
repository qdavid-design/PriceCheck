import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePriceDrop, getVilniusToday, subtractDays } from '../src/dropAnalyzer.js';
import { parseKainosListingHtml, parseKainosProductHtml } from '../src/parsers/kainos.js';
import { parseKaina24ListingHtml, parseKaina24PriceGraphJs } from '../src/parsers/kaina24.js';
import { createAppServer } from '../src/server.js';

test('analyzePriceDrop detects 1-day and 7-day drops accurately', () => {
  const history = [
    { date: '2026-11-10', price: 800 },
    { date: '2026-11-22', price: 760 },
    { date: '2026-11-27', price: 729 },
  ];

  // 1-day window on 2026-11-27: dropped 760 -> 729 on 2026-11-27
  const oneDay = analyzePriceDrop(history, 1, { referenceDate: '2026-11-27' });
  assert.equal(oneDay.dropped, true);
  assert.equal(oneDay.previousPrice, 760);
  assert.equal(oneDay.currentPrice, 729);
  assert.equal(oneDay.dropAmount, 31);
  assert.equal(oneDay.dropDate, '2026-11-27');

  // 7-day window (cutoff 2026-11-20): baseline 800 -> 729
  const sevenDay = analyzePriceDrop(history, 7, { referenceDate: '2026-11-27' });
  assert.equal(sevenDay.dropped, true);
  assert.equal(sevenDay.previousPrice, 800);
  assert.equal(sevenDay.dropAmount, 71);
  assert.equal(sevenDay.dropPercent, 8.9);

  // No drop in last 1 day when last drop was 5 days ago
  const flatHistory = [
    { date: '2026-11-10', price: 800 },
    { date: '2026-11-22', price: 729 },
    { date: '2026-11-27', price: 729 },
  ];
  const noRecentDrop = analyzePriceDrop(flatHistory, 1, { referenceDate: '2026-11-27' });
  assert.equal(noRecentDrop.dropped, false);

  const weekDrop = analyzePriceDrop(flatHistory, 7, { referenceDate: '2026-11-27' });
  assert.equal(weekDrop.dropped, true);
  assert.equal(weekDrop.dropDate, '2026-11-22');

  // Spike and partial return above period baseline is NOT a net drop for that period
  const spikeReturn = [
    { date: '2026-11-18', price: 700 },
    { date: '2026-11-24', price: 750 },
    { date: '2026-11-27', price: 710 },
  ];
  assert.equal(analyzePriceDrop(spikeReturn, 7, { referenceDate: '2026-11-27' }).dropped, false);
  assert.equal(analyzePriceDrop(spikeReturn, 1, { referenceDate: '2026-11-27' }).dropped, true);
});

test('analyzePriceDrop handles real Bosch HBG7721B1 series across windows', () => {
  const boschHistory = [
    { date: '2025-09-05', price: 739 },
    { date: '2025-09-18', price: 729 },
    { date: '2025-09-24', price: 739 },
    { date: '2026-06-22', price: 725 },
    { date: '2026-06-29', price: 729 },
    { date: '2026-11-27', price: 729 },
  ];

  assert.equal(analyzePriceDrop(boschHistory, 1, { referenceDate: '2026-11-27' }).dropped, false);
  assert.equal(analyzePriceDrop(boschHistory, 7, { referenceDate: '2026-11-27' }).dropped, false);

  const halfYear = analyzePriceDrop(boschHistory, 180, { referenceDate: '2026-11-27' });
  assert.equal(halfYear.dropped, true);
  assert.equal(halfYear.previousPrice, 739);
  assert.equal(halfYear.currentPrice, 729);
  assert.equal(halfYear.dropAmount, 10);
});

test('parseKainosListingHtml & parseKainosProductHtml extract JSON-LD and window.priceChangeData', () => {
  const listingHtml = `
    <link rel="next" href="/paieska?q=bosch&amp;page=2">
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"ItemList","itemListElement":[{"@type":"ListItem","position":1,"item":{"@type":"Product","name":"Bosch HBG7721B1","url":"https://www.kainos.lt/orkaites/bosch-hbg7721b1-v3381304","image":"https://img.example/1.jpg","offers":{"@type":"AggregateOffer","lowPrice":729,"highPrice":1160,"offerCount":24}}}]}]}</script>
  `;
  const listed = parseKainosListingHtml(listingHtml);
  assert.equal(listed.hasNextPage, true);
  assert.equal(listed.items.length, 1);
  assert.equal(listed.items[0].id, '3381304');
  assert.equal(listed.items[0].lowPrice, 729);
  assert.equal(listed.items[0].isAggregated, true);

  const prodHtml = `
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Bosch HBG7721B1","offers":[{"@type":"AggregateOffer","lowPrice":729,"highPrice":1160,"offerCount":24},{"@type":"Offer","price":729,"seller":{"name":"Varle.lt"},"url":"https://www.kainos.lt/redirect-to-shop?offer_id=1"}]}]}</script>
    <script>
      window.priceChangeData = [{"x":"2026-11-20","y":749},{"x":"2026-11-27","y":729}];
    </script>
  `;
  const parsedProd = parseKainosProductHtml(prodHtml);
  assert.equal(parsedProd.title, 'Bosch HBG7721B1');
  assert.equal(parsedProd.cheapestSeller, 'Varle.lt');
  assert.equal(parsedProd.history.length, 2);
  assert.deepEqual(parsedProd.history[1], { date: '2026-11-27', price: 729 });
});

test('parseKaina24PriceGraphJs & parseKaina24ListingHtml parse min/avg series and product cards', () => {
  const js = `
    var min = [], avg = [];
    min.push([gd(2024,05,01), 779.00, 'Pasiula.lt']);
    avg.push([gd(2024,05,01), 839.98, 'Pardavėjų 8']);
    min.push([gd(2026,11,27), 727.99, 'Tausa.lt']);
    avg.push([gd(2026,11,27), 790.10, 'Pardavėjų 46']);
  `;
  const history = parseKaina24PriceGraphJs(js);
  assert.equal(history.length, 2);
  assert.deepEqual(history[0], {
    date: '2024-05-01',
    price: 779,
    seller: 'Pasiula.lt',
    avgPrice: 839.98,
  });
  assert.deepEqual(history[1], {
    date: '2026-11-27',
    price: 727.99,
    seller: 'Tausa.lt',
    avgPrice: 790.1,
  });

  const html = `
    <div class="products-list">
      <div class="product-item">
        <div class="details-1"><h2><a href="/p/bosch-hbg7721b1/">Orkaitė Bosch HBG7721B1</a></h2></div>
        <div class="details-2"><p class="price">727.99 €</p><p class="sellers-count">46 pardavėjai</p></div>
      </div>
    </div>
  `;
  const items = parseKaina24ListingHtml(html);
  assert.equal(items.length, 1);
  assert.equal(items[0].slug, 'bosch-hbg7721b1');
  assert.equal(items[0].lowPrice, 727.99);
  assert.equal(items[0].offerCount, 46);
});

test('HTTP server serves UI, categories, health, and import-kaina24 endpoint', async () => {
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const health = await fetch(`${base}/api/health`).then((r) => r.json());
    assert.equal(health.ok, true);

    const cats = await fetch(`${base}/api/categories`).then((r) => r.json());
    assert.ok(Array.isArray(cats.categories) && cats.categories.length > 5);

    const today = getVilniusToday();
    const threeDaysAgo = subtractDays(today, 3).replace(/-/g, ',');
    const todayComma = today.replace(/-/g, ',');
    const imported = await fetch(`${base}/api/import-kaina24`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Bosch HBG7721B1',
        url: 'https://www.kaina24.lt/p/bosch-hbg7721b1/',
        days: 7,
        payload: `min.push([gd(${threeDaysAgo}), 750.00, 'Varle.lt']);\nmin.push([gd(${todayComma}), 727.99, 'Tausa.lt']);`,
      }),
    }).then((r) => r.json());

    assert.equal(imported.product.analysis.dropped, true);
    assert.equal(imported.product.analysis.dropAmount, 22.01);

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.ok(htmlText.includes('Kainų Kritimo Paieška'));

    const analyzerRes = await fetch(`${base}/dropAnalyzer.js`);
    assert.equal(analyzerRes.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('Vercel serverless handlers work with Node req/res and pre-parsed req.body', async () => {
  const { default: healthHandler } = await import('../api/health.js');
  const { default: categoriesHandler } = await import('../api/categories.js');
  const { default: importHandler } = await import('../api/import-kaina24.js');

  function makeMockRes() {
    let statusCode = 200;
    let body = '';
    return {
      writeHead(code) { statusCode = code; },
      end(chunk) { body += chunk || ''; },
      result() { return { statusCode, json: JSON.parse(body) }; },
    };
  }

  const resHealth = makeMockRes();
  healthHandler({ method: 'GET', url: '/api/health', headers: {} }, resHealth);
  assert.equal(resHealth.result().statusCode, 200);
  assert.equal(resHealth.result().json.ok, true);

  const resCats = makeMockRes();
  categoriesHandler({ method: 'GET', url: '/api/categories', headers: {} }, resCats);
  assert.equal(resCats.result().statusCode, 200);
  assert.ok(resCats.result().json.categories.length > 5);

  const today = getVilniusToday();
  const threeDaysAgo = subtractDays(today, 3).replace(/-/g, ',');
  const todayComma = today.replace(/-/g, ',');
  const resImport = makeMockRes();
  await importHandler(
    {
      method: 'POST',
      url: '/api/import-kaina24',
      headers: {},
      body: {
        title: 'Test Product',
        url: 'https://www.kaina24.lt/p/test/',
        days: 7,
        payload: `min.push([gd(${threeDaysAgo}), 500, 'ShopA']);\nmin.push([gd(${todayComma}), 450, 'ShopB']);`,
      },
    },
    resImport
  );
  assert.equal(resImport.result().statusCode, 200);
  assert.equal(resImport.result().json.product.analysis.dropped, true);
  assert.equal(resImport.result().json.product.analysis.dropAmount, 50);
});
