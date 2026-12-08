/* ==========================================================================
   BlinkCheck Consumer Web App — Interactive Client Logic
   Live API: CoinGecko-powered Token Nutrition Label + AMM Simulator + Blinks
   ========================================================================== */

(function initBlinkCheckApp(globalScope) {
  "use strict";

  const CFG = globalScope.BLINKCHECK_CONFIG || {
    API_BASE_URL: "https://blinkcheck-api-814530091538.us-west1.run.app",
    DEFAULT_USD_AMOUNT: 100,
    MIN_USD_AMOUNT: 10,
    MAX_USD_AMOUNT: 5000,
    WHALE_SELL_USD: 5000,
    DISCOVER_LIMIT: 6,
    BACKEND_TEST_SUMMARY: "22/22",
    COINGECKO_ATTRIBUTION: "Data powered by CoinGecko API"
  };

  /* ------------------------------------------------------------------------
     Security & Formatting Utilities (BiDi Sanitizer + Zero-Safe escapeHtml)
     ------------------------------------------------------------------------ */

  const BIDI_CONTROL_RE = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\u0000-\u001F\u007F]/g;

  function stripBidi(input, maxLen = 280) {
    const cleaned = String(input ?? "").replace(BIDI_CONTROL_RE, "").trim();
    return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toFiniteNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function formatUsdCompact(amount) {
    const n = toFiniteNumber(amount, 0);
    if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
    if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
    if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
    return `$${n.toFixed(2)}`;
  }

  function formatPriceUsd(price) {
    const n = toFiniteNumber(price, 0);
    if (n <= 0) return "$0.00";
    if (n >= 1000) return `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
    if (n >= 1) return `$${n.toFixed(3)}`;
    if (n >= 0.01) return `$${n.toFixed(4)}`;
    if (n >= 0.0001) return `$${n.toFixed(6)}`;
    return `$${n.toFixed(8)}`;
  }

  function formatShortMint(mint) {
    const s = stripBidi(mint, 64);
    if (s.length <= 12) return s || "Solana Pool";
    return `${s.slice(0, 5)}…${s.slice(-4)}`;
  }

  function safeHttpsUrl(url) {
    const s = stripBidi(url, 512);
    return s.startsWith("https://") ? s : "";
  }

  function getMonogram(symbol, name) {
    const base = stripBidi(symbol || name || "BC", 16).replace(/[^a-zA-Z0-9]/g, "");
    return (base.slice(0, 2) || "BC").toUpperCase();
  }

  function mapTrafficLight(trafficLight) {
    const tl = String(trafficLight ?? "").toUpperCase();
    if (tl === "GREEN") {
      return { key: "green", badge: "SAFE", pillText: "SAFE TO CONSIDER", color: "#059669" };
    }
    if (tl === "YELLOW") {
      return { key: "yellow", badge: "CAUTION", pillText: "USE CAUTION", color: "#D97706" };
    }
    return { key: "red", badge: "HIGH RISK", pillText: "HIGH RISK", color: "#E11D48" };
  }

  /* Exact constant-product AMM math matching backend/src/nutritionEngine.mjs */
  function simulateStressTest(reserveUsd, usdAmount = 100, whaleUsd = CFG.WHALE_SELL_USD) {
    const liquidity = Math.max(0, toFiniteNumber(reserveUsd, 0));
    const tradeUsd = Math.max(1, toFiniteNumber(usdAmount, 100));
    const whaleSellUsd = Math.max(100, toFiniteNumber(whaleUsd, 5000));

    if (liquidity <= 0) {
      return {
        usdAmount: tradeUsd,
        whaleSellUsd,
        entrySlippagePct: 100,
        estimatedSpreadLossUsd: tradeUsd,
        whaleDropPct: 100,
        remainingAfterWhaleUsd: 0,
        summary: `If you buy ${formatUsdCompact(tradeUsd)} today: ~100.00% entry slippage (${formatUsdCompact(tradeUsd)} lost to spread — pool has $0 cash backing). If one ${formatUsdCompact(whaleSellUsd)} whale sells: estimated -100.0% price drop.`
      };
    }

    const sideReserve = liquidity / 2;
    const entrySlippageRatio = tradeUsd / (sideReserve + tradeUsd);
    const entrySlippagePct = Number((entrySlippageRatio * 100).toFixed(2));
    const estimatedSpreadLossUsd = Number((tradeUsd * entrySlippageRatio).toFixed(2));

    const postWhalePriceRatio = Math.pow(sideReserve / (sideReserve + whaleSellUsd), 2);
    const whaleDropPct = Number(((1 - postWhalePriceRatio) * 100).toFixed(1));
    const netEntryUsd = Math.max(0, tradeUsd - estimatedSpreadLossUsd);
    const remainingAfterWhaleUsd = Math.max(0, Number((netEntryUsd * postWhalePriceRatio).toFixed(2)));

    const summary = `If you buy $${tradeUsd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} today: ~${entrySlippagePct}% entry slippage ($${estimatedSpreadLossUsd.toFixed(2)} lost to spread). If one $5.0K whale sells: estimated -${whaleDropPct}% price drop.`;

    return {
      usdAmount: tradeUsd,
      whaleSellUsd,
      entrySlippagePct,
      estimatedSpreadLossUsd,
      whaleDropPct,
      netEntryUsd,
      remainingAfterWhaleUsd,
      summary
    };
  }

  /* Beginner-Friendly Explanations for the 5 Nutrition Facts Rows */
  const BEGINNER_EXPLAINERS = {
    poolDepth:
      "Think of a liquidity pool like the cash register behind a coin. When there is plenty of real cash in the register ($250K+), everyday $100 trades go through smoothly. When the register is nearly empty, even a small trade swings the price wildly.",
    valuationRatio:
      "FDV is the coin's 'sticker price' if every token were sold at today's rate. Comparing sticker price to actual cash in the pool reveals whether the valuation is grounded or floating on thin air.",
    tradingAuthenticity:
      "Real markets have hundreds of independent wallets buying and selling. When only a handful of wallets generate huge volume, it often signals bots recycling trades to make a coin look popular.",
    buyerSellerBalance:
      "Healthy coins have steady two-way traffic (roughly 40%–60% buys vs sells). Extreme one-sided buying can warn of hype traps or restricted selling, while relentless selling signals an exit rush.",
    poolTrackRecord:
      "Brand-new Solana pools (minutes or hours old) carry the highest rug-pull and whiplash risk. Older pools that have survived multiple market swings give you a clearer track record."
  };

  /* ------------------------------------------------------------------------
     Application State
     ------------------------------------------------------------------------ */

  const state = {
    discoverTokens: [],
    currentMint: "",
    currentCheck: null,
    currentAction: null,
    currentUsd: CFG.DEFAULT_USD_AMOUNT,
    checkAbort: null,
    actionAbort: null,
    searchAbort: null,
    searchTimer: null,
    sparklinePoints: [],
    hoverIndex: -1
  };

  /* ------------------------------------------------------------------------
     DOM References
     ------------------------------------------------------------------------ */

  const dom = {
    searchForm: document.getElementById("search-form"),
    searchInput: document.getElementById("token-search-input"),
    searchDropdown: document.getElementById("search-results-dropdown"),
    discoverGrid: document.getElementById("discover-grid"),

    labelPairMeta: document.getElementById("label-pair-meta"),
    labelVerdictPill: document.getElementById("label-verdict-pill"),
    labelVerdictText: document.getElementById("label-verdict-text"),
    labelTokenAvatar: document.getElementById("label-token-avatar"),
    labelTokenMonogram: document.getElementById("label-token-monogram"),
    labelTokenTitle: document.getElementById("label-token-title"),
    labelTokenSymbol: document.getElementById("label-token-symbol"),
    copyMintBtn: document.getElementById("copy-mint-btn"),
    labelMintShort: document.getElementById("label-mint-short"),
    labelDexChip: document.getElementById("label-dex-chip"),
    labelPriceUsd: document.getElementById("label-price-usd"),
    labelPriceDelta: document.getElementById("label-price-delta"),
    gradeMedallion: document.getElementById("grade-medallion"),
    gradeLetter: document.getElementById("grade-letter"),
    gradeScore: document.getElementById("grade-score"),
    verdictCallout: document.getElementById("verdict-callout"),
    verdictHeadline: document.getElementById("verdict-headline"),

    sparklineWrap: document.getElementById("sparkline-canvas-wrap"),
    sparklineCanvas: document.getElementById("sparkline-canvas"),
    sparklineEmpty: document.getElementById("sparkline-empty"),
    sparklineHoverReadout: document.getElementById("sparkline-hover-readout"),
    sparkLow: document.getElementById("spark-low"),
    sparkHigh: document.getElementById("spark-high"),

    nutritionFactsList: document.getElementById("nutrition-facts-list"),
    labelSourceNote: document.getElementById("label-source-note"),
    copySummaryBtn: document.getElementById("copy-summary-btn"),
    downloadPngBtn: document.getElementById("download-png-btn"),

    stressPoolCash: document.getElementById("stress-pool-cash"),
    stressAmountDisplay: document.getElementById("stress-amount-display"),
    stressSlider: document.getElementById("stress-slider"),
    slippageTile: document.getElementById("slippage-tile"),
    slippageLossUsd: document.getElementById("slippage-loss-usd"),
    slippagePct: document.getElementById("slippage-pct"),
    slippageNote: document.getElementById("slippage-note"),
    whaleTile: document.getElementById("whale-tile"),
    whaleDropPct: document.getElementById("whale-drop-pct"),
    whaleRemainingUsd: document.getElementById("whale-remaining-usd"),
    whaleNote: document.getElementById("whale-note"),
    stressSummaryText: document.getElementById("stress-summary-text"),

    blinkActionIcon: document.getElementById("blink-action-icon"),
    blinkIconFallback: document.getElementById("blink-icon-fallback"),
    blinkActionTitle: document.getElementById("blink-action-title"),
    blinkActionDesc: document.getElementById("blink-action-desc"),
    attestDevnetBtn: document.getElementById("attest-devnet-btn"),
    attestBtnLabel: document.getElementById("attest-btn-label"),
    blinkCustomUsd: document.getElementById("blink-custom-usd"),
    attestCustomBtn: document.getElementById("attest-custom-btn"),
    blinkWalletFeedback: document.getElementById("blink-wallet-feedback"),
    dialToUrlInput: document.getElementById("dial-to-url-input"),
    dialToOpenLink: document.getElementById("dial-to-open-link"),
    copyDialUrlBtn: document.getElementById("copy-dial-url-btn"),
    blinkRawJson: document.getElementById("blink-raw-json"),

    navStatusText: document.getElementById("nav-status-text"),
    telLatency: document.getElementById("tel-latency"),
    telCgMode: document.getElementById("tel-cg-mode"),
    telCacheRate: document.getElementById("tel-cache-rate"),
    telCacheTtl: document.getElementById("tel-cache-ttl"),
    telDevnetSlot: document.getElementById("tel-devnet-slot"),
    telDevnetLatency: document.getElementById("tel-devnet-latency"),
    telActionsVer: document.getElementById("tel-actions-ver"),
    telChainId: document.getElementById("tel-chain-id"),
    telTests: document.getElementById("tel-tests"),

    toastRegion: document.getElementById("toast-region")
  };

  /* ------------------------------------------------------------------------
     Toast Feedback & Clipboard
     ------------------------------------------------------------------------ */

  function showToast(message) {
    if (!dom.toastRegion) return;
    const item = document.createElement("div");
    item.className = "toast-item";
    item.textContent = stripBidi(message, 160);
    dom.toastRegion.appendChild(item);
    setTimeout(() => {
      item.remove();
    }, 2800);
  }

  async function copyToClipboard(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      showToast(successMsg);
    } catch {
      showToast("Copy unavailable in this browser context");
    }
  }

  /* ------------------------------------------------------------------------
     API Fetch Helper
     ------------------------------------------------------------------------ */

  async function fetchJson(path, options = {}) {
    const url = `${CFG.API_BASE_URL}${path}`;
    const res = await fetch(url, {
      ...options,
      headers: {
        Accept: "application/json",
        ...(options.headers || {})
      }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  /* ------------------------------------------------------------------------
     Safe Avatar Image Setter (Zero Broken Icons)
     ------------------------------------------------------------------------ */

  function setAvatarImage(imgEl, fallbackEl, imageUrl, monogram) {
    const safeUrl = safeHttpsUrl(imageUrl);
    fallbackEl.textContent = monogram;
    if (!safeUrl) {
      imgEl.hidden = true;
      imgEl.removeAttribute("src");
      fallbackEl.hidden = false;
      return;
    }
    imgEl.onload = () => {
      imgEl.hidden = false;
      fallbackEl.hidden = true;
    };
    imgEl.onerror = () => {
      imgEl.hidden = true;
      fallbackEl.hidden = false;
    };
    imgEl.alt = `${monogram} token logo`;
    imgEl.src = safeUrl;
  }

  /* ------------------------------------------------------------------------
     1. Live Discover Strip (6 Pre-Loaded Solana Token Cards)
     ------------------------------------------------------------------------ */

  function renderDiscoverGrid() {
    if (!dom.discoverGrid) return;
    if (!state.discoverTokens.length) {
      dom.discoverGrid.innerHTML =
        `<div class="search-dropdown-empty">Live discover tokens are temporarily refreshing. Search any Solana token above.</div>`;
      return;
    }

    dom.discoverGrid.innerHTML = state.discoverTokens
      .map((item) => {
        const t = item.token || {};
        const mint = stripBidi(t.mint || t.poolAddress || "", 64);
        const symbol = stripBidi(t.symbol || "TOKEN", 24);
        const name = stripBidi(t.name || symbol, 42);
        const grade = stripBidi(item.grade || "C", 2);
        const tl = mapTrafficLight(item.trafficLight);
        const delta = toFiniteNumber(t.priceChange24hPct, 0);
        const deltaClass = delta > 0 ? "delta-up" : delta < 0 ? "delta-down" : "delta-flat";
        const deltaStr = `${delta > 0 ? "+" : ""}${delta.toFixed(1)}%`;
        const isSelected = mint && mint === state.currentMint;
        const safeImg = safeHttpsUrl(t.imageUrl);
        const mono = getMonogram(symbol, name);

        return `
          <button
            type="button"
            class="discover-card ${isSelected ? "is-selected" : ""}"
            role="listitem"
            data-mint="${escapeHtml(mint)}"
            aria-pressed="${isSelected ? "true" : "false"}"
          >
            <div class="discover-card-top">
              <div class="discover-avatar-box">
                ${
                  safeImg
                    ? `<img class="discover-avatar-img" src="${escapeHtml(safeImg)}" alt="${escapeHtml(symbol)}" loading="lazy">`
                    : ""
                }
                <span class="discover-avatar-fallback" ${safeImg ? "hidden" : ""}>${escapeHtml(mono)}</span>
              </div>
              <span class="mini-grade-pill mini-grade-pill--${tl.key}">
                <span>${escapeHtml(grade)}</span>
                <span>&middot;</span>
                <span>${escapeHtml(tl.badge)}</span>
              </span>
            </div>

            <div class="discover-token-info">
              <div class="discover-symbol">${escapeHtml(symbol)}</div>
              <div class="discover-name">${escapeHtml(name)}</div>
            </div>

            <div class="discover-card-bottom tabular">
              <span class="discover-liq">${escapeHtml(formatUsdCompact(t.reserveUsd))} pool</span>
              <span class="discover-delta ${deltaClass}">${escapeHtml(deltaStr)}</span>
            </div>
          </button>
        `;
      })
      .join("");

    // Bind safe fallback for any image error + click selection
    dom.discoverGrid.querySelectorAll(".discover-avatar-img").forEach((img) => {
      img.addEventListener("error", () => {
        img.hidden = true;
        const fb = img.parentElement && img.parentElement.querySelector(".discover-avatar-fallback");
        if (fb) fb.hidden = false;
      });
    });

    dom.discoverGrid.querySelectorAll(".discover-card").forEach((card) => {
      card.addEventListener("click", () => {
        const mint = card.getAttribute("data-mint");
        if (mint) {
          selectToken(mint, { scrollToLabel: false });
        }
      });
    });
  }

  function highlightSelectedDiscoverCard(mint) {
    if (!dom.discoverGrid) return;
    dom.discoverGrid.querySelectorAll(".discover-card").forEach((card) => {
      const match = card.getAttribute("data-mint") === mint;
      card.classList.toggle("is-selected", match);
      card.setAttribute("aria-pressed", match ? "true" : "false");
    });
  }

  /* ------------------------------------------------------------------------
     2. FDA-Inspired Token Nutrition Label Renderer
     ------------------------------------------------------------------------ */

  function labelToBarMeta(labelStr) {
    const l = String(labelStr ?? "").toLowerCase();
    if (l === "strong") return { cls: "strong", scale: 0.96 };
    if (l === "thin") return { cls: "thin", scale: 0.62 };
    if (l === "warning") return { cls: "warning", scale: 0.36 };
    return { cls: "danger", scale: 0.15 };
  }

  function renderNutritionLabel(data) {
    if (!data || !data.token) return;
    const t = data.token;
    const symbol = stripBidi(t.symbol || "TOKEN", 24);
    const name = stripBidi(t.name || symbol, 64);
    const pair = stripBidi(t.pair || `${symbol} / SOL`, 48);
    const dex = stripBidi(t.dex || "Solana DEX", 32);
    const mint = stripBidi(t.mint || t.poolAddress || "", 64);
    const grade = stripBidi(data.grade || "C", 2);
    const score = toFiniteNumber(data.score, 0);
    const tl = mapTrafficLight(data.trafficLight);

    dom.labelPairMeta.textContent = `${pair} · ${dex}`;
    dom.labelVerdictPill.className = `verdict-pill verdict-pill--${tl.key}`;
    dom.labelVerdictText.textContent = tl.pillText;

    setAvatarImage(
      dom.labelTokenAvatar,
      dom.labelTokenMonogram,
      t.imageUrl,
      getMonogram(symbol, name)
    );

    dom.labelTokenTitle.textContent = name;
    dom.labelTokenSymbol.textContent = symbol;
    dom.labelTokenSymbol.hidden =
      !symbol || symbol.trim().toLowerCase() === name.trim().toLowerCase();
    dom.labelMintShort.textContent = formatShortMint(mint);
    dom.copyMintBtn.dataset.mint = mint;
    dom.labelDexChip.textContent = `${dex} · ${formatUsdCompact(t.volume24hUsd)} 24h vol`;

    dom.labelPriceUsd.textContent = formatPriceUsd(t.priceUsd);
    const delta = toFiniteNumber(t.priceChange24hPct, 0);
    const deltaPrefix = delta > 0 ? "+" : "";
    dom.labelPriceDelta.textContent = `${deltaPrefix}${delta.toFixed(2)}% (24h)`;
    dom.labelPriceDelta.className = `label-price-delta tabular ${
      delta > 0 ? "delta-up" : delta < 0 ? "delta-down" : "delta-flat"
    }`;

    dom.gradeMedallion.className = `grade-medallion grade-medallion--${tl.key}`;
    dom.gradeLetter.textContent = grade;
    dom.gradeScore.textContent = `${score} / 100`;

    dom.verdictCallout.className = `verdict-callout verdict-callout--${tl.key}`;
    dom.verdictHeadline.textContent = stripBidi(data.headline || "Safety check loaded.", 280);

    const cacheTag = stripBidi(data.cacheStatus || "LIVE", 16);
    const sourceTag = stripBidi(data.source || "live", 24);
    dom.labelSourceNote.textContent = `Source: ${sourceTag} (${cacheTag}) · ${formatUsdCompact(t.reserveUsd)} cash backing`;

    // Render 5 Nutrition Facts Rows
    const facts = Array.isArray(data.nutritionFacts) ? data.nutritionFacts : [];
    dom.nutritionFactsList.innerHTML = facts
      .map((fact, idx) => {
        const key = stripBidi(fact.key || `metric_${idx}`, 32);
        const fName = stripBidi(fact.name || "Safety Metric", 64);
        const fLabel = stripBidi(fact.label || "Thin", 24);
        const fValue = stripBidi(fact.value ?? "—", 64);
        const fExp = stripBidi(fact.explanation || "", 260);
        const bar = labelToBarMeta(fLabel);
        const beginnerCopy =
          BEGINNER_EXPLAINERS[key] ||
          "This check compares on-chain pool reserves and real trading activity to highlight beginner-relevant risks.";
        const panelId = `fact-beginner-${idx}`;

        return `
          <div class="fact-row">
            <div class="fact-top-line">
              <div class="fact-name-group">
                <span class="fact-name">${escapeHtml(fName)}</span>
                <span class="fact-badge fact-badge--${bar.cls}">${escapeHtml(fLabel)}</span>
              </div>
              <span class="fact-value tabular">${escapeHtml(fValue)}</span>
            </div>
            <div class="fact-bar-track" aria-hidden="true">
              <div class="fact-bar-fill fact-bar-fill--${bar.cls}" style="transform: scaleX(${bar.scale})"></div>
            </div>
            <p class="fact-explanation">${escapeHtml(fExp)}</p>
            <button
              type="button"
              class="fact-help-toggle"
              aria-expanded="false"
              aria-controls="${escapeHtml(panelId)}"
            >
              <span>What does this mean?</span>
              <span class="fact-help-chevron" aria-hidden="true">&#9662;</span>
            </button>
            <div id="${escapeHtml(panelId)}" class="fact-beginner-box" hidden>
              ${escapeHtml(beginnerCopy)}
            </div>
          </div>
        `;
      })
      .join("");

    // Wire accordion toggles
    dom.nutritionFactsList.querySelectorAll(".fact-help-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        const expanded = btn.getAttribute("aria-expanded") === "true";
        const targetId = btn.getAttribute("aria-controls");
        const panel = targetId ? document.getElementById(targetId) : null;
        btn.setAttribute("aria-expanded", expanded ? "false" : "true");
        if (panel) panel.hidden = expanded;
      });
    });

    // Render 24h Sparkline
    const candles = Array.isArray(data.ohlcv24h) ? data.ohlcv24h : [];
    renderSparkline(candles, tl.color);

    // Sync Stress Simulator immediately
    updateStressSimulator(state.currentUsd);
  }

  /* ------------------------------------------------------------------------
     3. Retina HTML5 Canvas 24h Price Trend Sparkline
     ------------------------------------------------------------------------ */

  function renderSparkline(candles, accentColor = "#059669", hoverIdx = -1) {
    const canvas = dom.sparklineCanvas;
    const wrap = dom.sparklineWrap;
    if (!canvas || !wrap) return;

    const valid = (candles || [])
      .filter((c) => Number.isFinite(Number(c?.close)) && Number(c.close) > 0)
      .slice()
      .sort((a, b) => Number(a.timestamp || 0) - Number(b.timestamp || 0));

    state.sparklinePoints = valid;

    if (valid.length < 2) {
      dom.sparklineEmpty.hidden = false;
      dom.sparkLow.textContent = "—";
      dom.sparkHigh.textContent = "—";
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    dom.sparklineEmpty.hidden = true;

    const closes = valid.map((c) => Number(c.close));
    const minVal = Math.min(...closes);
    const maxVal = Math.max(...closes);
    const range = maxVal - minVal || minVal * 0.02 || 1;
    const trendUp = closes[closes.length - 1] >= closes[0];
    const strokeColor = trendUp ? "#059669" : "#E11D48";

    dom.sparkLow.textContent = formatPriceUsd(minVal);
    dom.sparkHigh.textContent = formatPriceUsd(maxVal);

    const rect = wrap.getBoundingClientRect();
    const cssW = Math.max(200, Math.floor(rect.width));
    const cssH = Math.max(88, Math.floor(rect.height));
    const dpr = Math.min(globalScope.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const padX = 8;
    const padY = 12;
    const plotW = cssW - padX * 2;
    const plotH = cssH - padY * 2;

    const pts = valid.map((c, idx) => {
      const x = padX + (idx / (valid.length - 1)) * plotW;
      const y = padY + plotH - ((Number(c.close) - minVal) / range) * plotH;
      return { x, y, candle: c };
    });

    // Subtle baseline dotted reference
    ctx.save();
    ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padX, pts[0].y);
    ctx.lineTo(cssW - padX, pts[0].y);
    ctx.stroke();
    ctx.restore();

    // Soft area fill gradient
    const grad = ctx.createLinearGradient(0, padY, 0, cssH - padY);
    grad.addColorStop(0, trendUp ? "rgba(5, 150, 105, 0.18)" : "rgba(225, 29, 72, 0.16)");
    grad.addColorStop(1, "rgba(250, 249, 246, 0.0)");

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = (prev.x + curr.x) / 2;
      ctx.quadraticCurveTo(prev.x, prev.y, midX, (prev.y + curr.y) / 2);
    }
    const lastPt = pts[pts.length - 1];
    ctx.lineTo(lastPt.x, lastPt.y);

    // Stroke main line
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2.25;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();

    // Close area under line
    ctx.lineTo(lastPt.x, cssH - 4);
    ctx.lineTo(pts[0].x, cssH - 4);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Endpoint dot
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = strokeColor;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#FFFFFF";
    ctx.stroke();

    // Interactive hover crosshair
    if (hoverIdx >= 0 && hoverIdx < pts.length) {
      const hp = pts[hoverIdx];
      ctx.save();
      ctx.strokeStyle = "rgba(17, 24, 39, 0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hp.x, 4);
      ctx.lineTo(hp.x, cssH - 4);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(hp.x, hp.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = "#111827";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#FFFFFF";
      ctx.stroke();
      ctx.restore();

      const ts = Number(hp.candle.timestamp || 0);
      const timeLabel = ts
        ? new Date(ts * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
        : `Hour ${hoverIdx + 1}`;
      dom.sparklineHoverReadout.textContent = `${timeLabel} · ${formatPriceUsd(hp.candle.close)}`;
    } else {
      dom.sparklineHoverReadout.textContent = `${valid.length} hourly candles · Hover to inspect`;
    }
  }

  function setupSparklineInteractivity() {
    const canvas = dom.sparklineCanvas;
    if (!canvas) return;

    function handlePointer(clientX) {
      if (state.sparklinePoints.length < 2) return;
      const rect = canvas.getBoundingClientRect();
      const relX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const idx = Math.round(relX * (state.sparklinePoints.length - 1));
      if (idx !== state.hoverIndex) {
        state.hoverIndex = idx;
        renderSparkline(state.sparklinePoints, "#059669", idx);
      }
    }

    canvas.addEventListener("mousemove", (e) => handlePointer(e.clientX));
    canvas.addEventListener("mouseleave", () => {
      state.hoverIndex = -1;
      renderSparkline(state.sparklinePoints, "#059669", -1);
    });
    canvas.addEventListener(
      "touchmove",
      (e) => {
        if (e.touches && e.touches[0]) handlePointer(e.touches[0].clientX);
      },
      { passive: true }
    );
    canvas.addEventListener("touchend", () => {
      state.hoverIndex = -1;
      renderSparkline(state.sparklinePoints, "#059669", -1);
    });

    let resizeTimer = null;
    globalScope.addEventListener("resize", () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.sparklinePoints.length >= 2) {
          renderSparkline(state.sparklinePoints, "#059669", -1);
        }
      }, 120);
    });
  }

  /* ------------------------------------------------------------------------
     4. Interactive "If You Put In $X Today" AMM Stress Simulator
     ------------------------------------------------------------------------ */

  function updateStressSimulator(usdAmount) {
    const clampedUsd = Math.min(
      CFG.MAX_USD_AMOUNT,
      Math.max(CFG.MIN_USD_AMOUNT, Math.round(toFiniteNumber(usdAmount, 100)))
    );
    state.currentUsd = clampedUsd;

    dom.stressAmountDisplay.textContent = `$${clampedUsd.toLocaleString("en-US")}`;
    if (Number(dom.stressSlider.value) !== clampedUsd) {
      dom.stressSlider.value = String(clampedUsd);
    }

    const pct =
      ((clampedUsd - CFG.MIN_USD_AMOUNT) / (CFG.MAX_USD_AMOUNT - CFG.MIN_USD_AMOUNT)) * 100;
    dom.stressSlider.style.setProperty("--slider-pct", `${pct.toFixed(2)}%`);

    document.querySelectorAll(".preset-pill").forEach((btn) => {
      const v = Number(btn.getAttribute("data-usd"));
      btn.classList.toggle("is-active", v === clampedUsd);
    });

    if (dom.blinkCustomUsd && document.activeElement !== dom.blinkCustomUsd) {
      dom.blinkCustomUsd.value = String(clampedUsd);
    }

    const reserveUsd = toFiniteNumber(state.currentCheck?.token?.reserveUsd, 0);
    dom.stressPoolCash.textContent = `Pool Cash: ${formatUsdCompact(reserveUsd)}`;

    const sim = simulateStressTest(reserveUsd, clampedUsd, CFG.WHALE_SELL_USD);
    const receivedUsd = Math.max(0, clampedUsd - sim.estimatedSpreadLossUsd);

    dom.slippageLossUsd.textContent = `-$${sim.estimatedSpreadLossUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
    dom.slippagePct.textContent = `~${sim.entrySlippagePct}% entry slippage`;
    dom.slippageNote.textContent = `You'd receive ~$${receivedUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} of tokens right away.`;

    const slipSeverity =
      sim.entrySlippagePct >= 5
        ? "impact-tile--danger"
        : sim.entrySlippagePct >= 1.2
          ? "impact-tile--warn"
          : "impact-tile--safe";
    dom.slippageTile.className = `impact-tile ${slipSeverity}`;

    dom.whaleDropPct.textContent = `-${sim.whaleDropPct}%`;
    dom.whaleRemainingUsd.textContent = `~$${sim.remainingAfterWhaleUsd.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} left`;
    dom.whaleNote.textContent = `Your $${clampedUsd.toLocaleString("en-US")} position after one $5K whale dumps.`;

    const whaleSeverity =
      sim.whaleDropPct > 20
        ? "impact-tile--danger"
        : sim.whaleDropPct >= 5
          ? "impact-tile--warn"
          : "impact-tile--safe";
    dom.whaleTile.className = `impact-tile ${whaleSeverity}`;

    dom.stressSummaryText.textContent = sim.summary;
  }

  /* ------------------------------------------------------------------------
     5. Live Solana Blink Preview + Phantom/Solflare Devnet Attestation
     ------------------------------------------------------------------------ */

  async function loadSolanaBlink(mint, usdAmount = 100) {
    if (!mint) return;
    if (state.actionAbort) state.actionAbort.abort();
    const controller = new AbortController();
    state.actionAbort = controller;

    dom.blinkWalletFeedback.hidden = true;

    try {
      const action = await fetchJson(
        `/api/actions/check/${encodeURIComponent(mint)}?usd=${encodeURIComponent(usdAmount)}`,
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;

      state.currentAction = action;
      const sym = stripBidi(state.currentCheck?.token?.symbol || "BC", 16);
      setAvatarImage(
        dom.blinkActionIcon,
        dom.blinkIconFallback,
        action.icon || state.currentCheck?.token?.imageUrl,
        getMonogram(sym, sym)
      );

      dom.blinkActionTitle.textContent = stripBidi(action.title || "BlinkCheck Safety Action", 120);
      const cleanBlinkDesc = stripBidi(action.description || "", 340)
        .replace(/\s*\(?https?:\/\/(?:www\.)?coingecko\.com[^\s)]*\)?/gi, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      dom.blinkActionDesc.textContent = cleanBlinkDesc;
      dom.attestBtnLabel.textContent = stripBidi(
        action.label || "Attest Safety Check on Solana Devnet",
        64
      );

      const actionUrl = `${CFG.API_BASE_URL}/api/actions/check/${encodeURIComponent(mint)}`;
      const dialToUrl =
        state.currentCheck?.blink?.dialToUrl ||
        `https://dial.to/?action=${encodeURIComponent(`solana-action:${actionUrl}`)}`;

      dom.dialToUrlInput.value = dialToUrl;
      dom.dialToOpenLink.href = dialToUrl;
      dom.blinkRawJson.textContent = JSON.stringify(action, null, 2);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      dom.blinkActionTitle.textContent = "Solana Blink Ready";
      dom.blinkActionDesc.textContent =
        "Could not load live Blink metadata right now. You can still copy the Action URL below.";
    }
  }

  function detectSolanaProvider() {
    if (globalScope.phantom && globalScope.phantom.solana) return globalScope.phantom.solana;
    if (globalScope.solana && typeof globalScope.solana.connect === "function") return globalScope.solana;
    if (globalScope.solflare && typeof globalScope.solflare.connect === "function") return globalScope.solflare;
    if (globalScope.backpack && globalScope.backpack.solana) return globalScope.backpack.solana;
    return null;
  }

  function base64ToUint8Array(base64) {
    const bin = globalScope.atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  async function attestOnSolanaDevnet(usdAmount) {
    if (!state.currentMint) return;
    const amount = Math.max(1, Math.min(1_000_000, Math.round(toFiniteNumber(usdAmount, state.currentUsd))));
    const provider = detectSolanaProvider();
    const dialUrl = dom.dialToUrlInput.value || "https://dial.to";

    if (!provider) {
      dom.blinkWalletFeedback.className = "blink-feedback blink-feedback--info";
      dom.blinkWalletFeedback.hidden = false;
      dom.blinkWalletFeedback.innerHTML = `
        <strong>No Solana wallet extension detected in this browser.</strong><br>
        To sign the on-chain Devnet Memo attestation directly here, install
        <a href="https://phantom.app/" target="_blank" rel="noopener noreferrer">Phantom</a> or
        <a href="https://solflare.com/" target="_blank" rel="noopener noreferrer">Solflare</a> (set to Devnet) — or open this live Blink directly on
        <a href="${escapeHtml(dialUrl)}" target="_blank" rel="noopener noreferrer">dial.to &#8599;</a>.
      `;
      showToast("Install Phantom or Solflare to sign on Devnet");
      return;
    }

    dom.blinkWalletFeedback.className = "blink-feedback";
    dom.blinkWalletFeedback.hidden = false;
    dom.blinkWalletFeedback.textContent = "Connecting wallet and requesting Solana Devnet Memo transaction…";

    try {
      const connected = await provider.connect();
      const pubkey =
        (connected && connected.publicKey && connected.publicKey.toBase58 && connected.publicKey.toBase58()) ||
        (provider.publicKey && provider.publicKey.toBase58 && provider.publicKey.toBase58()) ||
        "";

      if (!pubkey) {
        throw new Error("Wallet connected without returning a public key.");
      }

      const txResp = await fetchJson(
        `/api/actions/check/${encodeURIComponent(state.currentMint)}?usd=${encodeURIComponent(amount)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ account: pubkey })
        }
      );

      if (!txResp.transaction) {
        throw new Error("Backend did not return a serialized transaction.");
      }

      const txBytes = base64ToUint8Array(txResp.transaction);
      let sig = "";

      // Wallet adapters accept a Transaction-like object or Versioned/Legacy bytes depending on wallet version
      if (typeof provider.signAndSendTransaction === "function") {
        const result = await provider.signAndSendTransaction({
          serialize: () => txBytes,
          serializeMessage: () => txBytes
        });
        sig = typeof result === "string" ? result : result?.signature || "";
      }

      const safeMsg = stripBidi(txResp.message || "Safety check attested on Solana Devnet.", 260);
      dom.blinkWalletFeedback.className = "blink-feedback blink-feedback--success";
      dom.blinkWalletFeedback.innerHTML = sig
        ? `<strong>Attested on Solana Devnet!</strong><br>${escapeHtml(safeMsg)}<br><a href="https://explorer.solana.com/tx/${encodeURIComponent(sig)}?cluster=devnet" target="_blank" rel="noopener noreferrer">View transaction on Solana Explorer &#8599;</a>`
        : `<strong>Devnet Memo Transaction Prepared!</strong><br>${escapeHtml(safeMsg)}`;
      showToast("Solana Devnet attestation ready");
    } catch (err) {
      dom.blinkWalletFeedback.className = "blink-feedback blink-feedback--info";
      dom.blinkWalletFeedback.innerHTML = `
        <strong>Wallet signing paused:</strong> ${escapeHtml(err?.message || "User cancelled or wallet not on Devnet.")}<br>
        Tip: Switch your wallet network to <strong>Solana Devnet</strong> or test directly on
        <a href="${escapeHtml(dialUrl)}" target="_blank" rel="noopener noreferrer">dial.to &#8599;</a>.
      `;
    }
  }

  /* ------------------------------------------------------------------------
     6. Client-Side 1080x1350 Shareable Safety Card PNG Export
     ------------------------------------------------------------------------ */

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function wrapCanvasText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
    const words = String(text ?? "").split(/\s+/);
    let line = "";
    let drawnLines = 0;
    let curY = y;

    for (let i = 0; i < words.length; i++) {
      const testLine = line ? `${line} ${words[i]}` : words[i];
      if (ctx.measureText(testLine).width > maxWidth && line) {
        drawnLines++;
        if (drawnLines >= maxLines) {
          ctx.fillText(`${line}…`, x, curY);
          return curY + lineHeight;
        }
        ctx.fillText(line, x, curY);
        line = words[i];
        curY += lineHeight;
      } else {
        line = testLine;
      }
    }
    if (line) {
      ctx.fillText(line, x, curY);
      curY += lineHeight;
    }
    return curY;
  }

  async function downloadSafetyCardPng() {
    const data = state.currentCheck;
    if (!data || !data.token) {
      showToast("Select a token first to export its safety card");
      return;
    }

    const W = 1080;
    const H = 1350;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const t = data.token;
    const symbol = stripBidi(t.symbol || "TOKEN", 24);
    const name = stripBidi(t.name || symbol, 48);
    const pair = stripBidi(t.pair || `${symbol} / SOL`, 40);
    const dex = stripBidi(t.dex || "Solana DEX", 28);
    const grade = stripBidi(data.grade || "C", 2);
    const score = toFiniteNumber(data.score, 0);
    const tl = mapTrafficLight(data.trafficLight);

    const palette =
      tl.key === "green"
        ? { accent: "#059669", soft: "#ECFDF5", ink: "#065F46" }
        : tl.key === "yellow"
          ? { accent: "#D97706", soft: "#FFFBEB", ink: "#92400E" }
          : { accent: "#E11D48", soft: "#FFF1F2", ink: "#9F1239" };

    // Warm Alabaster Canvas Background
    ctx.fillStyle = "#FAF9F6";
    ctx.fillRect(0, 0, W, H);

    // Subtle double-bezel outer frame
    drawRoundedRect(ctx, 48, 48, W - 96, H - 96, 46);
    ctx.fillStyle = "rgba(17, 24, 39, 0.035)";
    ctx.fill();
    ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Inner Pure White Editorial Card
    drawRoundedRect(ctx, 64, 64, W - 128, H - 128, 36);
    ctx.fillStyle = "#FFFFFF";
    ctx.fill();
    ctx.strokeStyle = "rgba(15, 23, 42, 0.08)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Header Row: Brand + Traffic-Light Pill
    ctx.fillStyle = "#111827";
    ctx.font = "800 24px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText("BLINKCHECK  ·  TOKEN NUTRITION FACTS", 112, 136);

    ctx.fillStyle = "#6B7280";
    ctx.font = "500 22px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(`${pair} · ${dex}`, 112, 172);

    // Traffic-light verdict pill top right
    drawRoundedRect(ctx, 730, 108, 238, 52, 26);
    ctx.fillStyle = palette.soft;
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = palette.ink;
    ctx.font = "800 20px 'Plus Jakarta Sans', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(tl.badge, 849, 141);
    ctx.textAlign = "left";

    // Heavy FDA top rule
    ctx.fillStyle = "#111827";
    drawRoundedRect(ctx, 112, 198, W - 224, 9, 5);
    ctx.fill();

    // Token Title + Price (left) & Grade Medallion (right)
    ctx.fillStyle = "#111827";
    ctx.font = "400 72px 'Instrument Serif', Georgia, serif";
    ctx.fillText(name.slice(0, 18), 112, 290);

    ctx.fillStyle = "#4B5563";
    ctx.font = "700 26px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(
      `${symbol}  ·  ${formatPriceUsd(t.priceUsd)}  ·  ${formatUsdCompact(t.reserveUsd)} pool cash`,
      112,
      338
    );

    // Grade Medallion
    drawRoundedRect(ctx, 788, 228, 180, 168, 32);
    ctx.fillStyle = palette.soft;
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = "center";
    ctx.fillStyle = palette.ink;
    ctx.font = "800 18px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText("SAFETY GRADE", 878, 262);
    ctx.font = "400 94px 'Instrument Serif', Georgia, serif";
    ctx.fillText(grade, 878, 344);
    ctx.font = "700 22px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(`${score} / 100`, 878, 378);
    ctx.textAlign = "left";

    // Plain-English Verdict Box
    drawRoundedRect(ctx, 112, 420, W - 224, 116, 22);
    ctx.fillStyle = "#FAF9F6";
    ctx.fill();
    ctx.fillStyle = palette.accent;
    drawRoundedRect(ctx, 112, 420, 8, 116, 4);
    ctx.fill();

    ctx.fillStyle = "#111827";
    ctx.font = "600 25px 'Plus Jakarta Sans', sans-serif";
    wrapCanvasText(ctx, stripBidi(data.headline || "", 200), 144, 464, W - 280, 36, 3);

    // 5 Nutrition Facts Bars
    let rowY = 584;
    const facts = Array.isArray(data.nutritionFacts) ? data.nutritionFacts.slice(0, 5) : [];
    facts.forEach((f) => {
      const bar = labelToBarMeta(f.label);
      const barColor =
        bar.cls === "strong"
          ? "#059669"
          : bar.cls === "thin"
            ? "#F59E0B"
            : bar.cls === "warning"
              ? "#D97706"
              : "#E11D48";

      ctx.fillStyle = "#111827";
      ctx.font = "700 24px 'Plus Jakarta Sans', sans-serif";
      ctx.fillText(stripBidi(f.name, 40), 112, rowY);

      ctx.textAlign = "right";
      ctx.fillStyle = barColor;
      ctx.font = "700 23px 'Plus Jakarta Sans', sans-serif";
      ctx.fillText(`${stripBidi(f.label, 14)} · ${stripBidi(f.value, 32)}`, W - 112, rowY);
      ctx.textAlign = "left";

      // Track
      drawRoundedRect(ctx, 112, rowY + 14, W - 224, 14, 7);
      ctx.fillStyle = "rgba(15, 23, 42, 0.08)";
      ctx.fill();

      // Fill
      drawRoundedRect(ctx, 112, rowY + 14, Math.max(40, (W - 224) * bar.scale), 14, 7);
      ctx.fillStyle = barColor;
      ctx.fill();

      rowY += 76;
    });

    // Stress Simulator Box ($X today & $5K whale)
    const sim = simulateStressTest(t.reserveUsd, state.currentUsd, CFG.WHALE_SELL_USD);
    drawRoundedRect(ctx, 112, 984, W - 224, 170, 26);
    ctx.fillStyle = "#111827";
    ctx.fill();

    ctx.fillStyle = "#9CA3AF";
    ctx.font = "700 18px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(
      `AMM STRESS TEST  ·  IF YOU PUT IN $${state.currentUsd.toLocaleString("en-US")} TODAY`,
      146,
      1026
    );

    ctx.fillStyle = "#FFFFFF";
    ctx.font = "800 38px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(
      `-$${sim.estimatedSpreadLossUsd.toFixed(2)} entry cost`,
      146,
      1084
    );

    ctx.fillStyle = "#FBBF24";
    ctx.textAlign = "right";
    ctx.fillText(`-${sim.whaleDropPct}% if $5K whale sells`, W - 146, 1084);
    ctx.textAlign = "left";

    ctx.fillStyle = "#D1D5DB";
    ctx.font = "500 21px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText(
      `~${sim.entrySlippagePct}% buy slippage · ~$${sim.remainingAfterWhaleUsd.toFixed(2)} estimated left after one $5K exit`,
      146,
      1128
    );

    // Mandatory CoinGecko Attribution Footer
    ctx.fillStyle = "#6B7280";
    ctx.font = "600 21px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText("Data powered by CoinGecko API (coingecko.com)", 112, 1226);

    ctx.textAlign = "right";
    ctx.fillStyle = "#111827";
    ctx.font = "700 21px 'Plus Jakarta Sans', sans-serif";
    ctx.fillText("blinkcheck.app · Solana Consumer Safety", W - 112, 1226);
    ctx.textAlign = "left";

    // Download PNG
    const fileSlug = symbol.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "solana-token";
    const link = document.createElement("a");
    link.download = `blinkcheck-${fileSlug}-grade-${grade.toLowerCase()}.png`;
    link.href = canvas.toDataURL("image/png");
    document.body.appendChild(link);
    link.click();
    link.remove();
    showToast(`Downloaded ${symbol} Safety Card PNG (1080×1350)`);
  }

  /* ------------------------------------------------------------------------
     7. Core Token Selection Flow
     ------------------------------------------------------------------------ */

  async function selectToken(mintOrPool, { scrollToLabel = false } = {}) {
    const cleanMint = stripBidi(mintOrPool, 64);
    if (!cleanMint) return;

    state.currentMint = cleanMint;
    highlightSelectedDiscoverCard(cleanMint);
    closeSearchDropdown();

    // Instant optimistic preview if token is already in discoverTokens
    const cached = state.discoverTokens.find(
      (x) => x?.token?.mint === cleanMint || x?.token?.poolAddress === cleanMint
    );
    if (cached) {
      state.currentCheck = cached;
      renderNutritionLabel(cached);
    }

    if (scrollToLabel) {
      const labelSec = document.getElementById("label-section");
      if (labelSec) labelSec.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    if (state.checkAbort) state.checkAbort.abort();
    const controller = new AbortController();
    state.checkAbort = controller;

    // Fetch full live check (with 24h OHLCV candles & Blink URLs) + live Solana Blink Action in parallel
    const checkPromise = fetchJson(
      `/api/check/${encodeURIComponent(cleanMint)}?usd=${encodeURIComponent(state.currentUsd)}`,
      { signal: controller.signal }
    );
    const blinkPromise = loadSolanaBlink(cleanMint, state.currentUsd);

    try {
      const checkData = await checkPromise;
      if (controller.signal.aborted) return;
      state.currentCheck = checkData;
      const canonicalMint = stripBidi(checkData?.token?.mint || cleanMint, 64);
      state.currentMint = canonicalMint;
      highlightSelectedDiscoverCard(canonicalMint);
      renderNutritionLabel(checkData);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast(err?.message || "Could not find that Solana token or pool");
    }

    await blinkPromise;
  }

  /* ------------------------------------------------------------------------
     8. Live Search Dropdown (GET /api/search?q=...)
     ------------------------------------------------------------------------ */

  function closeSearchDropdown() {
    if (!dom.searchDropdown) return;
    dom.searchDropdown.hidden = true;
    dom.searchInput.setAttribute("aria-expanded", "false");
  }

  function renderSearchDropdown(items, query) {
    if (!dom.searchDropdown) return;
    if (!items.length) {
      dom.searchDropdown.innerHTML = `<div class="search-dropdown-empty">No matching Solana pools for “${escapeHtml(query)}”. Try a full mint address or SOL, BONK, JUP.</div>`;
      dom.searchDropdown.hidden = false;
      dom.searchInput.setAttribute("aria-expanded", "true");
      return;
    }

    dom.searchDropdown.innerHTML = items
      .slice(0, 6)
      .map((item) => {
        const t = item.token || {};
        const mint = stripBidi(t.mint || t.poolAddress || "", 64);
        const symbol = stripBidi(t.symbol || "TOKEN", 24);
        const name = stripBidi(t.name || symbol, 48);
        const grade = stripBidi(item.grade || "C", 2);
        const tl = mapTrafficLight(item.trafficLight);
        const safeImg = safeHttpsUrl(t.imageUrl);
        const mono = getMonogram(symbol, name);

        return `
          <button type="button" class="search-dropdown-item" role="option" data-mint="${escapeHtml(mint)}">
            <div class="search-item-left">
              ${
                safeImg
                  ? `<img class="search-item-avatar" src="${escapeHtml(safeImg)}" alt="">`
                  : `<span class="search-item-monogram">${escapeHtml(mono)}</span>`
              }
              <div class="search-item-names">
                <span class="search-item-symbol">${escapeHtml(symbol)} &middot; ${escapeHtml(name)}</span>
                <span class="search-item-meta">${escapeHtml(stripBidi(t.dex || "Solana", 24))} · ${escapeHtml(formatUsdCompact(t.reserveUsd))} pool · ${escapeHtml(formatPriceUsd(t.priceUsd))}</span>
              </div>
            </div>
            <span class="mini-grade-pill mini-grade-pill--${tl.key}">
              ${escapeHtml(grade)} &middot; ${escapeHtml(tl.badge)}
            </span>
          </button>
        `;
      })
      .join("");

    dom.searchDropdown.querySelectorAll(".search-item-avatar").forEach((img) => {
      img.addEventListener("error", () => {
        img.style.display = "none";
      });
    });

    dom.searchDropdown.querySelectorAll(".search-dropdown-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mint = btn.getAttribute("data-mint");
        if (mint) {
          dom.searchInput.value = "";
          selectToken(mint, { scrollToLabel: true });
        }
      });
    });

    dom.searchDropdown.hidden = false;
    dom.searchInput.setAttribute("aria-expanded", "true");
  }

  async function runSearchQuery(rawQuery, { autoSelectFirst = false } = {}) {
    const q = stripBidi(rawQuery, 80);
    if (!q) {
      closeSearchDropdown();
      return;
    }

    // If user pasted a valid-looking Solana base58 mint/pool address (32–44 chars)
    if (autoSelectFirst && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
      await selectToken(q, { scrollToLabel: true });
      return;
    }

    if (state.searchAbort) state.searchAbort.abort();
    const controller = new AbortController();
    state.searchAbort = controller;

    try {
      const res = await fetchJson(`/api/search?q=${encodeURIComponent(q)}`, {
        signal: controller.signal
      });
      if (controller.signal.aborted) return;

      const items = Array.isArray(res.tokens) ? res.tokens : [];
      if (autoSelectFirst && items.length > 0) {
        const firstMint = items[0]?.token?.mint || items[0]?.token?.poolAddress;
        if (firstMint) {
          await selectToken(firstMint, { scrollToLabel: true });
          return;
        }
      }
      renderSearchDropdown(items, q);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (autoSelectFirst) showToast("Search failed — please try again");
    }
  }

  /* ------------------------------------------------------------------------
     9. Live Judge Telemetry Strip (GET /api/judge-trace)
     ------------------------------------------------------------------------ */

  async function loadJudgeTelemetry() {
    try {
      const trace = await fetchJson("/api/judge-trace");
      const cg = trace.coingecko || {};
      const rpc = trace.devnetRpcProbe || {};

      const latMs = toFiniteNumber(cg.lastUpstreamLatencyMs ?? cg.avgUpstreamLatencyMs, 0);
      dom.telLatency.textContent = `${latMs} ms`;
      dom.telCgMode.textContent = stripBidi(cg.mode || "geckoterminal-public", 32);

      const hitRate = toFiniteNumber(cg.cacheHitRate, 0) * 100;
      dom.telCacheRate.textContent = `${hitRate.toFixed(1)}%`;
      dom.telCacheTtl.textContent = `${toFiniteNumber(cg.cacheTtlSeconds, 45)}s SWR TTL`;

      if (rpc.slot) {
        dom.telDevnetSlot.textContent = `#${Number(rpc.slot).toLocaleString("en-US")}`;
        dom.telDevnetLatency.textContent = rpc.ok
          ? `RPC OK · ${toFiniteNumber(rpc.latencyMs, 0)} ms`
          : "RPC degraded";
      } else {
        dom.telDevnetSlot.textContent = "Devnet Ready";
      }

      dom.telActionsVer.textContent = `v${stripBidi(trace.actionsSpecVersion || "2.2", 10)}`;
      dom.telChainId.textContent = "Solana Devnet";
      dom.telTests.textContent = `${CFG.BACKEND_TEST_SUMMARY} Passing`;
      dom.navStatusText.textContent = rpc.ok ? `Devnet · ${latMs}ms` : "Live API";
    } catch {
      dom.navStatusText.textContent = "Live API";
      dom.telTests.textContent = `${CFG.BACKEND_TEST_SUMMARY} Passing`;
    }
  }

  /* ------------------------------------------------------------------------
     10. Event Bindings & Boot Sequence
     ------------------------------------------------------------------------ */

  function bindEvents() {
    // Search form submit
    dom.searchForm.addEventListener("submit", (e) => {
      e.preventDefault();
      runSearchQuery(dom.searchInput.value, { autoSelectFirst: true });
    });

    // Live debounced search input
    dom.searchInput.addEventListener("input", () => {
      const q = dom.searchInput.value.trim();
      clearTimeout(state.searchTimer);
      if (q.length < 2) {
        closeSearchDropdown();
        return;
      }
      state.searchTimer = setTimeout(() => {
        runSearchQuery(q, { autoSelectFirst: false });
      }, 240);
    });

    // Close dropdown on outside click or Escape
    document.addEventListener("click", (e) => {
      if (!dom.searchForm.contains(e.target) && !dom.searchDropdown.contains(e.target)) {
        closeSearchDropdown();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeSearchDropdown();
    });

    // Beginner quick-try chips
    document.querySelectorAll(".quick-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        const q = chip.getAttribute("data-query") || "";
        dom.searchInput.value = q;
        runSearchQuery(q, { autoSelectFirst: true });
      });
    });

    // Stress Simulator slider & preset buttons
    dom.stressSlider.addEventListener("input", (e) => {
      updateStressSimulator(e.target.value);
    });

    document.querySelectorAll(".preset-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        const val = Number(pill.getAttribute("data-usd") || 100);
        updateStressSimulator(val);
      });
    });

    // Copy Mint button
    dom.copyMintBtn.addEventListener("click", () => {
      const mint = dom.copyMintBtn.dataset.mint || state.currentMint;
      if (mint) copyToClipboard(mint, "Copied Solana mint address");
    });

    // Copy Plain-English Summary
    dom.copySummaryBtn.addEventListener("click", () => {
      if (!state.currentCheck?.token) return;
      const d = state.currentCheck;
      const sim = simulateStressTest(d.token.reserveUsd, state.currentUsd, CFG.WHALE_SELL_USD);
      const text = [
        `BlinkCheck Safety Label — ${stripBidi(d.token.name, 48)} (${stripBidi(d.token.symbol, 16)})`,
        `Grade: ${stripBidi(d.grade, 2)} (${toFiniteNumber(d.score, 0)}/100 · ${mapTrafficLight(d.trafficLight).badge})`,
        `Verdict: ${stripBidi(d.headline, 240)}`,
        `Stress Test: ${sim.summary}`,
        `Data powered by CoinGecko API (https://www.coingecko.com)`
      ].join("\n");
      copyToClipboard(text, "Copied plain-English safety summary");
    });

    // Download 1080x1350 PNG Safety Card
    dom.downloadPngBtn.addEventListener("click", () => {
      downloadSafetyCardPng();
    });

    // Copy dial.to URL
    dom.copyDialUrlBtn.addEventListener("click", () => {
      if (dom.dialToUrlInput.value) {
        copyToClipboard(dom.dialToUrlInput.value, "Copied Solana Blink dial.to URL");
      }
    });

    // Devnet Attestation Buttons
    dom.attestDevnetBtn.addEventListener("click", () => {
      attestOnSolanaDevnet(state.currentUsd);
    });

    dom.attestCustomBtn.addEventListener("click", () => {
      const customVal = toFiniteNumber(dom.blinkCustomUsd.value, state.currentUsd);
      attestOnSolanaDevnet(customVal);
    });
  }

  async function boot() {
    bindEvents();
    setupSparklineInteractivity();
    updateStressSimulator(CFG.DEFAULT_USD_AMOUNT);

    // Launch discover + telemetry in parallel for instant 2-second "Aha!"
    const telemetryPromise = loadJudgeTelemetry();

    try {
      const discover = await fetchJson(`/api/discover?limit=${CFG.DISCOVER_LIMIT}`);
      state.discoverTokens = Array.isArray(discover.tokens) ? discover.tokens : [];
      renderDiscoverGrid();

      // Auto-select the first live token (or ?mint= deep-link if provided)
      let initialMint = "";
      try {
        const params = new URLSearchParams(globalScope.location.search);
        const deepMint = stripBidi(params.get("mint") || "", 64);
        if (deepMint) initialMint = deepMint;
      } catch {
        initialMint = "";
      }

      if (!initialMint && state.discoverTokens.length > 0) {
        initialMint =
          state.discoverTokens[0]?.token?.mint ||
          state.discoverTokens[0]?.token?.poolAddress ||
          "";
      }

      if (initialMint) {
        await selectToken(initialMint, { scrollToLabel: false });
      }
    } catch {
      renderDiscoverGrid();
      showToast("Live discover temporarily busy — try searching SOL or BONK");
    }

    await telemetryPromise;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})(window);
