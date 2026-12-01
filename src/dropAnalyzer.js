/**
 * Pure price-history analysis utilities for detecting price drops
 * within a configurable lookback window (in days).
 */

/**
 * Format a Date as YYYY-MM-DD in UTC (or local ISO date).
 * @param {Date} date
 * @returns {string}
 */
export function toIsoDate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parse YYYY-MM-DD into a UTC midnight Date.
 * @param {string} isoDate
 * @returns {Date}
 */
export function parseIsoDate(isoDate) {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/**
 * Return today's date string (YYYY-MM-DD) in Europe/Vilnius timezone.
 * @param {Date} [now]
 * @returns {string}
 */
export function getVilniusToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Vilnius',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

/**
 * Subtract `days` calendar days from a YYYY-MM-DD date string.
 * @param {string} isoDate
 * @param {number} days
 * @returns {string}
 */
export function subtractDays(isoDate, days) {
  const dt = parseIsoDate(isoDate);
  dt.setUTCDate(dt.getUTCDate() - days);
  return toIsoDate(dt);
}

/**
 * Normalize and sort price history points ascending by date.
 * Deduplicates identical dates by keeping the last entry for that date.
 * @param {Array<{date: string, price: number, avgPrice?: number, seller?: string}>} points
 */
export function normalizeHistory(points) {
  if (!Array.isArray(points)) return [];
  const byDate = new Map();
  for (const pt of points) {
    if (!pt || typeof pt.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(pt.date)) continue;
    const price = Number(pt.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    const entry = {
      date: pt.date,
      price: Math.round(price * 100) / 100,
    };
    if (Number.isFinite(Number(pt.avgPrice)) && Number(pt.avgPrice) > 0) {
      entry.avgPrice = Math.round(Number(pt.avgPrice) * 100) / 100;
    }
    if (pt.seller) {
      entry.seller = String(pt.seller);
    }
    byDate.set(pt.date, entry);
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Analyze a product's price history to determine whether its price dropped
 * within the last `days` calendar days up to `referenceDate`.
 *
 * A drop is detected when:
 * 1. A step-down transition (point[i].price < point[i-1].price) occurs on a date >= cutoffDate, AND
 * 2. The latest known price is still strictly lower than the pre-drop reference price
 *    (either the baseline price entering the window, or the price immediately before the latest drop step).
 *
 * @param {Array<{date: string, price: number, avgPrice?: number, seller?: string}>} rawHistory
 * @param {number} days - Lookback window in days (e.g. 1, 7, 30). Use 0 or null for all-time.
 * @param {object} [options]
 * @param {string} [options.referenceDate] - YYYY-MM-DD anchor date (defaults to today in Europe/Vilnius)
 * @param {number} [options.liveLowestPrice] - Optional current offer lowPrice from listing/offers
 * @returns {object}
 */
export function analyzePriceDrop(rawHistory, days, options = {}) {
  const history = normalizeHistory(rawHistory);
  const referenceDate = options.referenceDate || getVilniusToday();
  const windowDays = Number.isFinite(Number(days)) && Number(days) > 0 ? Math.floor(Number(days)) : null;
  const cutoffDate = windowDays ? subtractDays(referenceDate, windowDays) : null;

  if (history.length === 0) {
    return {
      hasHistory: false,
      dropped: false,
      windowDays,
      cutoffDate,
      referenceDate,
      currentPrice: options.liveLowestPrice ?? null,
      previousPrice: null,
      dropAmount: 0,
      dropPercent: 0,
      dropDate: null,
      windowHigh: null,
      windowLow: null,
      allTimeLow: null,
      allTimeHigh: null,
      history: [],
    };
  }

  const allPrices = history.map((p) => p.price);
  const allTimeLow = Math.min(...allPrices);
  const allTimeHigh = Math.max(...allPrices);

  const latestPoint = history[history.length - 1];
  const currentPrice = Number.isFinite(Number(options.liveLowestPrice)) && Number(options.liveLowestPrice) > 0
    ? Math.round(Number(options.liveLowestPrice) * 100) / 100
    : latestPoint.price;

  // Baseline price entering the window: last recorded point <= cutoffDate
  let baselinePoint = history[0];
  if (cutoffDate) {
    const beforeOrAtCutoff = history.filter((p) => p.date <= cutoffDate);
    if (beforeOrAtCutoff.length > 0) {
      baselinePoint = beforeOrAtCutoff[beforeOrAtCutoff.length - 1];
    }
  }

  const windowPoints = cutoffDate
    ? history.filter((p) => p.date >= cutoffDate && p.date <= referenceDate)
    : history;

  const relevantPrices = [baselinePoint.price, ...windowPoints.map((p) => p.price), currentPrice];
  const windowHigh = Math.max(...relevantPrices);
  const windowLow = Math.min(...relevantPrices);

  // Scan step-downs inside the window [cutoffDate, referenceDate]
  const dropEvents = [];
  for (let i = 1; i < history.length; i++) {
    const prev = history[i - 1];
    const curr = history[i];
    if (cutoffDate && (curr.date < cutoffDate || curr.date > referenceDate)) continue;
    if (curr.price < prev.price) {
      dropEvents.push({
        date: curr.date,
        fromPrice: prev.price,
        toPrice: curr.price,
        amount: Math.round((prev.price - curr.price) * 100) / 100,
      });
    }
  }

  // Also check if liveLowestPrice dropped below the last recorded history point today
  if (
    Number.isFinite(Number(options.liveLowestPrice)) &&
    options.liveLowestPrice > 0 &&
    options.liveLowestPrice < latestPoint.price &&
    latestPoint.date <= referenceDate
  ) {
    dropEvents.push({
      date: referenceDate,
      fromPrice: latestPoint.price,
      toPrice: currentPrice,
      amount: Math.round((latestPoint.price - currentPrice) * 100) / 100,
    });
  }

  let dropped = false;
  let previousPrice = baselinePoint.price;
  let dropDate = null;

  if (dropEvents.length > 0 && currentPrice < baselinePoint.price) {
    const latestDrop = dropEvents[dropEvents.length - 1];
    dropped = true;
    previousPrice = baselinePoint.price;
    dropDate = latestDrop.date;
  } else if (currentPrice < baselinePoint.price && (!cutoffDate || latestPoint.date >= cutoffDate)) {
    // Handle case where first point inside window is already lower than baseline
    dropped = true;
    previousPrice = baselinePoint.price;
    dropDate = latestPoint.date;
  }

  const dropAmount = dropped ? Math.round((previousPrice - currentPrice) * 100) / 100 : 0;
  const dropPercent = dropped && previousPrice > 0
    ? Math.round((dropAmount / previousPrice) * 1000) / 10
    : 0;

  return {
    hasHistory: true,
    dropped,
    windowDays,
    cutoffDate,
    referenceDate,
    currentPrice,
    previousPrice: dropped ? previousPrice : baselinePoint.price,
    dropAmount,
    dropPercent,
    dropDate,
    windowHigh,
    windowLow,
    allTimeLow,
    allTimeHigh,
    isAtAllTimeLow: currentPrice <= allTimeLow,
    dropEvents,
    history,
  };
}
