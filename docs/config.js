/* BlinkCheck Consumer Web App Configuration */
(function initConfig(globalScope) {
  "use strict";

  const LIVE_API_BASE = "https://blinkcheck-api-814530091538.us-west1.run.app";

  // Allow optional ?api= override for local backend development while defaulting to live Cloud Run
  let apiBaseUrl = LIVE_API_BASE;
  try {
    const params = new URLSearchParams(globalScope.location.search);
    const override = params.get("api");
    if (override && /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(override.trim())) {
      apiBaseUrl = override.trim().replace(/\/+$/, "");
    }
  } catch {
    apiBaseUrl = LIVE_API_BASE;
  }

  globalScope.BLINKCHECK_CONFIG = Object.freeze({
    API_BASE_URL: apiBaseUrl,
    DEFAULT_USD_AMOUNT: 100,
    MIN_USD_AMOUNT: 10,
    MAX_USD_AMOUNT: 5000,
    WHALE_SELL_USD: 5000,
    DISCOVER_LIMIT: 6,
    BACKEND_TEST_SUMMARY: "22/22",
    COINGECKO_URL: "https://www.coingecko.com",
    COINGECKO_ATTRIBUTION: "Data powered by CoinGecko API"
  });
})(window);
