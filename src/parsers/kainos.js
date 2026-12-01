/**
 * kainos.lt live scraper and HTML / JSON-LD / priceChangeData parser.
 */

const BASE_URL = 'https://www.kainos.lt';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'lt-LT,lt;q=0.9,en;q=0.8',
};

export const KAINOS_CATEGORIES = [
  { id: 'orkaites', label: 'Orkaitės', path: '/orkaites' },
  { id: 'saldytuvai', label: 'Šaldytuvai', path: '/saldytuvai' },
  { id: 'skalbimo-masinos', label: 'Skalbimo mašinos', path: '/skalbimo-masinos' },
  { id: 'indaploves', label: 'Indaplovės', path: '/indaploves' },
  { id: 'televizoriai', label: 'Televizoriai', path: '/televizoriai' },
  { id: 'mobilieji-telefonai', label: 'Mobilieji telefonai', path: '/mobilieji-telefonai' },
  { id: 'nesiojami-kompiuteriai', label: 'Nešiojami kompiuteriai', path: '/nesiojami-kompiuteriai' },
  { id: 'dulkiu-siurbliai', label: 'Dulkių siurbliai', path: '/dulkiu-siurbliai' },
  { id: 'kavos-aparatai', label: 'Kavos aparatai', path: '/kavos-aparatai' },
  { id: 'monitoriai', label: 'Monitoriai', path: '/monitoriai' },
  { id: 'vaizdo-plokstes', label: 'Vaizdo plokštės', path: '/vaizdo-plokstes' },
  { id: 'zaidimu-konsolems', label: 'Žaidimų konsolės', path: '/zaidimu-konsoles' },
  { id: 'plauku-barzdos-kirpimo-masineles', label: 'Plaukų kirpimo mašinėlės', path: '/plauku-barzdos-kirpimo-masineles' },
  { id: 'elektriniai-skustuvai', label: 'Elektriniai skutimosi aparatai', path: '/elektriniai-skustuvai' },
  { id: 'dulkiu-siurbliai', label: 'Dulkių siurbliai', path: '/dulkiu-siurbliai' },
  { id: 'kavos-aparatai', label: 'Kavos aparatai', path: '/kavos-aparatai' },
];

/**
 * Decode common HTML entities.
 * @param {string} str
 */
function decodeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&euro;/g, '€')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extract all JSON-LD script blocks from HTML.
 * @param {string} html
 * @returns {Array<object>}
 */
export function extractJsonLdBlocks(html) {
  const results = [];
  const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      results.push(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return results;
}

/**
 * Parse kainos.lt search or category listing HTML into product summaries.
 * @param {string} html
 * @returns {{items: Array<object>, hasNextPage: boolean}}
 */
export function parseKainosListingHtml(html) {
  const items = [];
  const seenUrls = new Set();
  const blocks = extractJsonLdBlocks(html);

  for (const block of blocks) {
    const graph = Array.isArray(block['@graph']) ? block['@graph'] : [block];
    for (const node of graph) {
      if (node && node['@type'] === 'ItemList' && Array.isArray(node.itemListElement)) {
        for (const el of node.itemListElement) {
          const prod = el.item || el;
          if (!prod || !prod.url) continue;
          const url = prod.url.startsWith('http') ? prod.url : `${BASE_URL}${prod.url}`;
          if (seenUrls.has(url)) continue;
          seenUrls.add(url);

          const offers = prod.offers || {};
          const isAggregated = offers['@type'] === 'AggregateOffer' || !url.includes('/redirect-to-shop');
          const lowPrice = Number(offers.lowPrice ?? offers.price);
          const highPrice = Number(offers.highPrice ?? offers.price);
          const offerCount = Number(offers.offerCount ?? (offers['@type'] === 'Offer' ? 1 : 0));

          items.push({
            source: 'kainos.lt',
            id: url.match(/-v(\d+)(?:$|[?#])/)?.[1] || url,
            title: decodeHtml(prod.name || ''),
            url,
            image: prod.image || null,
            lowPrice: Number.isFinite(lowPrice) ? lowPrice : null,
            highPrice: Number.isFinite(highPrice) ? highPrice : null,
            offerCount: Number.isFinite(offerCount) ? offerCount : 0,
            isAggregated,
            cheapestSeller: offers.seller?.name || null,
          });
        }
      }
    }
  }

  // Fallback HTML parser if ItemList JSON-LD was absent
  if (items.length === 0) {
    const tileRegex = /<a[^>]+href="([^"]+)"[^>]*data-title="([^"]+)"[^>]*class="[^"]*js-main-link[^"]*"/gi;
    let m;
    while ((m = tileRegex.exec(html)) !== null) {
      const relUrl = decodeHtml(m[1]);
      const url = relUrl.startsWith('http') ? relUrl : `${BASE_URL}${relUrl}`;
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);
      items.push({
        source: 'kainos.lt',
        id: url.match(/-v(\d+)(?:$|[?#])/)?.[1] || url,
        title: decodeHtml(m[2]),
        url,
        image: null,
        lowPrice: null,
        highPrice: null,
        offerCount: 0,
        isAggregated: !url.includes('/redirect-to-shop'),
        cheapestSeller: null,
      });
    }
  }

  const hasNextPage = /<link\s+rel=["']next["']/i.test(html);
  return { items, hasNextPage };
}

/**
 * Parse a kainos.lt product page HTML to extract price history and detailed offers.
 * @param {string} html
 * @param {string} [productUrl]
 */
export function parseKainosProductHtml(html, productUrl = '') {
  let history = [];
  const priceDataMatch = html.match(/window\.priceChangeData\s*=\s*(\[[\s\S]*?\])\s*;/);
  if (priceDataMatch) {
    try {
      const rawArr = JSON.parse(priceDataMatch[1]);
      history = rawArr
        .map((pt) => ({
          date: String(pt.x || ''),
          price: Number(pt.y),
        }))
        .filter((pt) => /^\d{4}-\d{2}-\d{2}$/.test(pt.date) && Number.isFinite(pt.price));
    } catch {
      history = [];
    }
  }

  // Extract last price change note if present
  const lastChangeMatch = html.match(/Paskutinis žemiausios kainos pokytis:\s*([0-9]{4}-[0-9]{2}-[0-9]{2})/i);
  const lastChangeLabel = lastChangeMatch ? lastChangeMatch[1] : null;

  // Extract detailed offers & AggregateOffer from JSON-LD
  let title = null;
  let image = null;
  let lowPrice = null;
  let highPrice = null;
  let offerCount = 0;
  const offers = [];

  const blocks = extractJsonLdBlocks(html);
  for (const block of blocks) {
    const graph = Array.isArray(block['@graph']) ? block['@graph'] : [block];
    for (const node of graph) {
      if (!node || node['@type'] !== 'Product') continue;
      title = node.name ? decodeHtml(node.name) : title;
      if (!image && node.image) {
        image = Array.isArray(node.image) ? node.image[0] : node.image;
      }
      const rawOffers = Array.isArray(node.offers) ? node.offers : node.offers ? [node.offers] : [];
      for (const entry of rawOffers) {
        if (!entry) continue;
        if (entry['@type'] === 'AggregateOffer') {
          if (Number.isFinite(Number(entry.lowPrice))) lowPrice = Number(entry.lowPrice);
          if (Number.isFinite(Number(entry.highPrice))) highPrice = Number(entry.highPrice);
          if (Number.isFinite(Number(entry.offerCount))) offerCount = Number(entry.offerCount);
          if (Array.isArray(entry.offers)) {
            for (const off of entry.offers) {
              const p = Number(off.price);
              if (!Number.isFinite(p)) continue;
              offers.push({
                price: p,
                seller: off.seller?.name || 'Nežinomas pardavėjas',
                url: off.url || productUrl,
              });
            }
          }
        } else if (entry['@type'] === 'Offer') {
          const p = Number(entry.price);
          if (!Number.isFinite(p)) continue;
          offers.push({
            price: p,
            seller: entry.seller?.name || 'Nežinomas pardavėjas',
            url: entry.url || productUrl,
          });
        }
      }
    }
  }

  offers.sort((a, b) => a.price - b.price);
  const cheapestSeller = offers.length > 0 ? offers[0].seller : null;
  if (lowPrice === null && offers.length > 0) lowPrice = offers[0].price;

  return {
    title,
    image,
    lowPrice,
    highPrice,
    offerCount: offerCount || offers.length,
    cheapestSeller,
    offers: offers.slice(0, 8),
    lastChangeLabel,
    history,
  };
}

/**
 * Fetch HTML with timeout and standard headers.
 * @param {string} url
 * @param {number} [timeoutMs]
 */
async function fetchHtml(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: DEFAULT_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} from ${url}`);
      err.status = res.status;
      throw err;
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Run async tasks with a bounded concurrency pool.
 * @template T, R
 * @param {Array<T>} items
 * @param {number} concurrency
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<Array<R>>}
 */
async function mapConcurrent(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runWorker() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const count = Math.min(concurrency, Math.max(1, items.length));
  await Promise.all(Array.from({ length: count }, runWorker));
  return results;
}

/**
 * Search kainos.lt (by query or category) and fetch product price histories.
 * @param {object} params
 * @param {string} [params.query]
 * @param {string} [params.categoryPath]
 * @param {string} [params.sort] - e.g. 'default-desc', 'price-asc'
 * @param {number} [params.pages] - number of listing pages to scan (1-3)
 * @param {number} [params.maxProducts] - max aggregated products to inspect
 * @param {number} [params.priceFrom]
 * @param {number} [params.priceTo]
 */
export async function searchKainos({
  query = '',
  categoryPath = '',
  sort = 'default-desc',
  pages = 1,
  maxProducts = 25,
  priceFrom = null,
  priceTo = null,
}) {
  const pageCount = Math.min(3, Math.max(1, Number(pages) || 1));
  const listings = [];
  const seen = new Set();

  for (let p = 1; p <= pageCount; p++) {
    const urlObj = new URL(categoryPath ? `${BASE_URL}${categoryPath}` : `${BASE_URL}/paieska`);
    if (query && !categoryPath) urlObj.searchParams.set('q', query.trim());
    if (query && categoryPath) urlObj.searchParams.set('q', query.trim());
    if (sort) urlObj.searchParams.set('sort', sort);
    if (Number.isFinite(Number(priceFrom)) && Number(priceFrom) > 0) {
      urlObj.searchParams.set('price_from', String(priceFrom));
    }
    if (Number.isFinite(Number(priceTo)) && Number(priceTo) > 0) {
      urlObj.searchParams.set('price_to', String(priceTo));
    }
    if (p > 1) urlObj.searchParams.set('page', String(p));

    const html = await fetchHtml(urlObj.toString());
    const { items, hasNextPage } = parseKainosListingHtml(html);

    for (const item of items) {
      if (seen.has(item.url)) continue;
      seen.add(item.url);
      listings.push(item);
    }
    if (!hasNextPage) break;
  }

  // Only aggregated product pages have price history charts
  const aggregated = listings.filter((i) => i.isAggregated).slice(0, maxProducts);
  const directOffers = listings.filter((i) => !i.isAggregated);

  const enriched = await mapConcurrent(aggregated, 6, async (item) => {
    try {
      const prodHtml = await fetchHtml(item.url);
      const details = parseKainosProductHtml(prodHtml, item.url);
      return {
        ...item,
        title: details.title || item.title,
        image: details.image || item.image,
        lowPrice: details.lowPrice ?? item.lowPrice,
        highPrice: details.highPrice ?? item.highPrice,
        offerCount: details.offerCount || item.offerCount,
        cheapestSeller: details.cheapestSeller || item.cheapestSeller,
        offers: details.offers,
        lastChangeLabel: details.lastChangeLabel,
        history: details.history,
      };
    } catch (err) {
      return {
        ...item,
        offers: [],
        history: [],
        fetchError: err.message,
      };
    }
  });

  return {
    source: 'kainos.lt',
    status: 'ok',
    totalListingsFound: listings.length,
    directOffersCount: directOffers.length,
    products: enriched,
  };
}
