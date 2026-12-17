import axios from 'axios';

let cachedSolPriceUsd = 155;
let lastFetchAt = 0;
const CACHE_TTL_MS = 60_000;

/**
 * Returns a cached public SOL/USD price when available.
 * This is a market-data utility only; it never creates or simulates a trade.
 */
export async function fetchLiveSolPrice(): Promise<number> {
  const now = Date.now();
  if (now - lastFetchAt < CACHE_TTL_MS && cachedSolPriceUsd > 10) {
    return cachedSolPriceUsd;
  }

  try {
    const response = await axios.get(
      'https://api.dexscreener.com/latest/dex/tokens/So11111111111111111111111111111111111111112',
      { timeout: 3500 }
    );
    const price = Number.parseFloat(response.data?.pairs?.[0]?.priceUsd);
    if (Number.isFinite(price) && price > 10) {
      cachedSolPriceUsd = price;
      lastFetchAt = now;
    }
  } catch {
    // Retain the last known price when the public provider is unavailable.
  }

  return cachedSolPriceUsd;
}
