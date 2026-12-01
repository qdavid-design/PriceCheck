/**
 * kaina24.lt parser and adapter.
 *
 * Note: kaina24.lt frequently protects direct HTTP clients with Cloudflare's
 * automated challenge (HTTP 403, `cf-mitigated: challenge`). This module
 * never attempts to bypass anti-bot challenges; instead, it reports the block
 * cleanly and provides full parsing support for both direct responses (when
 * unchallenged) and user-imported kaina24.lt price-graph / HTML snippets.
 */

const BASE_URL = 'https://www.kaina24.lt';

const DEFAULT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'lt-LT,lt;q=0.9,en;q=0.8',
};

/**
 * Parse kaina24.lt `/price-graph/<slug>/` JavaScript payload:
 *   min.push([gd(2024,05,01), 779.00, 'Pasiula.lt']);
 *   avg.push([gd(2024,05,01), 839.98, 'Pardavėjų 8']);
 *
 * @param {string} jsPayload
 * @returns {Array<{date: string, price: number, avgPrice?: number, seller?: string}>}
 */
export function parseKaina24PriceGraphJs(jsPayload) {
  if (!jsPayload || typeof jsPayload !== 'string') return [];

  const byDate = new Map();

  // Match min.push([gd(YYYY,MM,DD), PRICE, 'SELLER']) or similar quote styles
  const minRegex = /min\.push\(\[\s*gd\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)\s*,\s*([0-9]+(?:\.[0-9]+)?)\s*(?:,\s*(['"])(.*?)\5)?\s*\]\)/g;
  let m;
  while ((m = minRegex.exec(jsPayload)) !== null) {
    const date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    const price = Number(m[4]);
    const seller = m[6] ? m[6].replace(/\\'/g, "'").trim() : undefined;
    if (!Number.isFinite(price) || price <= 0) continue;
    byDate.set(date, { date, price, ...(seller ? { seller } : {}) });
  }

  const avgRegex = /avg\.push\(\[\s*gd\(\s*(\d{4})\s*,\s*(\d{1,2})\s*,\s*(\d{1,2})\s*\)\s*,\s*([0-9]+(?:\.[0-9]+)?)/g;
  while ((m = avgRegex.exec(jsPayload)) !== null) {
    const date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    const avgPrice = Number(m[4]);
    if (!Number.isFinite(avgPrice) || avgPrice <= 0) continue;
    const existing = byDate.get(date);
    if (existing) {
      existing.avgPrice = avgPrice;
    }
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Parse kaina24.lt search HTML (`.products-list > .product-item`) into product entries.
 * @param {string} html
 * @returns {Array<object>}
 */
export function parseKaina24ListingHtml(html) {
  const items = [];
  const seen = new Set();
  // Match product links /p/<slug>/ inside product items
  const blockRegex = /<div[^>]+class="[^"]*\bproduct-item\b[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?=<div[^>]+class="[^"]*\bproduct-item\b|<\/div>)/gi;
  let m;
  while ((m = blockRegex.exec(html)) !== null) {
    const chunk = m[1];
    const linkMatch = chunk.match(/href="((?:https?:\/\/www\.kaina24\.lt)?\/p\/([^/"?#]+)\/?)"[^>]*>([^<]+)<\/a>/i);
    if (!linkMatch) continue;
    const slug = linkMatch[2];
    const url = linkMatch[1].startsWith('http') ? linkMatch[1] : `${BASE_URL}${linkMatch[1]}`;
    if (seen.has(url)) continue;
    seen.add(url);

    const title = linkMatch[3].replace(/\s+/g, ' ').trim();
    const priceMatch = chunk.match(/<p[^>]+class="[^"]*price[^"]*"[^>]*>[\s\S]*?([0-9]+(?:[.,][0-9]+)?)\s*€/i);
    const lowPrice = priceMatch ? Number(priceMatch[1].replace(',', '.')) : null;
    const sellersMatch = chunk.match(/(\d+)\s+pardav/i);
    const offerCount = sellersMatch ? Number(sellersMatch[1]) : 0;
    const imgMatch = chunk.match(/<img[^>]+(?:data-src|src)="([^"]+)"/i);

    items.push({
      source: 'kaina24.lt',
      id: slug,
      slug,
      title,
      url,
      image: imgMatch ? imgMatch[1] : null,
      lowPrice: Number.isFinite(lowPrice) ? lowPrice : null,
      highPrice: null,
      offerCount,
      isAggregated: true,
      cheapestSeller: null,
    });
  }
  return items;
}

/**
 * Detect if an HTTP response is a Cloudflare anti-bot challenge.
 * @param {Response} res
 * @param {string} body
 */
function isCloudflareChallenge(res, body) {
  const cfMitigated = res.headers.get('cf-mitigated') || '';
  if (cfMitigated.toLowerCase().includes('challenge')) return true;
  if (res.status === 403 && (body.includes('challenges.cloudflare.com') || body.includes('<title>Just a moment...</title>'))) {
    return true;
  }
  return false;
}

/**
 * Search kaina24.lt for products and fetch their `/price-graph/<slug>/` history.
 * Gracefully reports Cloudflare challenge blocks without attempting any bypass.
 * @param {object} params
 * @param {string} params.query
 * @param {number} [params.maxProducts]
 */
export async function searchKaina24({ query = '', maxProducts = 10 }) {
  if (!query.trim()) {
    return {
      source: 'kaina24.lt',
      status: 'skipped',
      message: 'Įveskite paieškos frazę norint ieškoti kaina24.lt.',
      products: [],
    };
  }

  const searchUrl = `${BASE_URL}/search?q=${encodeURIComponent(query.trim())}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(searchUrl, {
      headers: DEFAULT_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    });
    const html = await res.text();

    if (isCloudflareChallenge(res, html)) {
      return {
        source: 'kaina24.lt',
        status: 'blocked_by_challenge',
        message:
          'kaina24.lt apsaugojo užklausą Cloudflare patikra (HTTP 403). Galite įkelti kainų istorijos ištrauką iš naršyklės per „Įkelti kaina24.lt“.',
        searchUrl,
        products: [],
      };
    }

    if (!res.ok) {
      return {
        source: 'kaina24.lt',
        status: 'error',
        message: `kaina24.lt grąžino HTTP ${res.status}`,
        products: [],
      };
    }

    const listings = parseKaina24ListingHtml(html).slice(0, maxProducts);
    const todayStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const products = [];

    for (const item of listings) {
      const graphUrl = `${BASE_URL}/price-graph/${item.slug}/?${todayStamp}&v=2&_=${Date.now()}`;
      try {
        const gRes = await fetch(graphUrl, { headers: DEFAULT_HEADERS });
        const gBody = await gRes.text();
        if (isCloudflareChallenge(gRes, gBody)) {
          return {
            source: 'kaina24.lt',
            status: 'blocked_by_challenge',
            message: 'kaina24.lt kainų grafiko užklausa buvo sustabdyta Cloudflare patikra (HTTP 403).',
            searchUrl,
            products,
          };
        }
        const history = parseKaina24PriceGraphJs(gBody);
        const latest = history[history.length - 1];
        products.push({
          ...item,
          lowPrice: latest?.price ?? item.lowPrice,
          cheapestSeller: latest?.seller ?? item.cheapestSeller,
          offers: latest?.seller ? [{ price: latest.price, seller: latest.seller, url: item.url }] : [],
          history,
        });
      } catch (err) {
        products.push({ ...item, offers: [], history: [], fetchError: err.message });
      }
    }

    return {
      source: 'kaina24.lt',
      status: 'ok',
      products,
    };
  } catch (err) {
    return {
      source: 'kaina24.lt',
      status: 'error',
      message: err.message,
      products: [],
    };
  } finally {
    clearTimeout(timer);
  }
}
