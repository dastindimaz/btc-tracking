/**
 * BTC/USD Real-Time MVRV Tracker - Core Logic
 * TradingView-Style Dual-Pane Layout (BTC Price Top + MVRV Indicator Bottom)
 * Multi-Timeframe with Favorite Star System ⭐ and Binance Klines Sync
 */

(function () {
    'use strict';

    // Available Timeframes Definition
    const AVAILABLE_TIMEFRAMES = [
        { id: '1s', label: '1s (Live)', isKline: false, limit: 60 },
        { id: '1m', label: '1m', isKline: true, interval: '1m', limit: 70 },
        { id: '5m', label: '5m', isKline: true, interval: '5m', limit: 70 },
        { id: '15m', label: '15m', isKline: true, interval: '15m', limit: 70 },
        { id: '1h', label: '1h', isKline: true, interval: '1h', limit: 70 },
        { id: '4h', label: '4h', isKline: true, interval: '4h', limit: 70 },
        { id: '1d', label: '1D', isKline: true, interval: '1d', limit: 365 },
        { id: '1w', label: '1W', isKline: true, interval: '1w', limit: 500 },
        { id: '1M', label: '1M', isKline: true, interval: '1M', limit: 1000 }
    ];

    // Global Application State
    const state = {
        btcPrice: 0,
        prevPrice: 0,
        high24h: 0,
        low24h: 0,
        deltaPercent24h: 0,
        realizedPrice: 53500.0,      // On-chain cost basis (USD)
        balancedPrice: 34775.0,      // Balanced Price (updated every 6h)
        circulatingSupply: 19780000, // Approximate BTC circulating supply
        mvrvRatio: 1.0,
        currentZone: 'fair',         // 'under' | 'fair' | 'hot' | 'top'
        previousZone: null,
        wsSource: 'binance',         // 'binance' | 'coinbase'
        soundEnabled: true,
        chartPaused: false,
        overlayMode: false,
        theme: 'system',             // 'dark' | 'light' | 'system'
        telegramChatId: '',
        telegramBotToken: '',
        telegramTrigger: 'under1',
        telegramLastSentTime: 0,
        telegramLastConditionFired: null,
        currentTimeframe: '1M',      // Default active timeframe (1 Month)
        favoriteTimeframes: ['1s', '1m', '5m', '15m', '1h', '1d', '1M'], // Pinned favorites
        klineData: [],               // Stores candles: [{time, o, h, l, c, mvrv}]
        tickBuffer: [],              // Stores tick buffer for '1s'
        lastTickTime: null,
        ws: null,
        reconnectTimer: null,
        restFallbackTimer: null,
        audioCtx: null,
        language: 'id'               // 'id' | 'en'
    };

    // Load persisted favorites from localStorage if present
    try {
        const savedFavorites = localStorage.getItem('tv_mvrv_favorites');
        if (savedFavorites) {
            state.favoriteTimeframes = JSON.parse(savedFavorites);
        }
        const savedTf = localStorage.getItem('tv_mvrv_active_tf');
        if (savedTf && AVAILABLE_TIMEFRAMES.some(t => t.id === savedTf)) {
            state.currentTimeframe = savedTf;
        }
        const savedRP = localStorage.getItem('balt_realized_price');
        if (savedRP) {
            const parsedRP = parseFloat(savedRP);
            if (!isNaN(parsedRP) && parsedRP > 10000) {
                state.realizedPrice = parsedRP;
            }
        }
        const savedBP = localStorage.getItem('balt_balanced_price');
        if (savedBP && !isNaN(parseFloat(savedBP))) state.balancedPrice = parseFloat(savedBP);
        state.overlayMode = localStorage.getItem('balt_overlay_mode') === 'true';
        state.theme = localStorage.getItem('balt_theme') || 'system';
        state.language = localStorage.getItem('balt_language') || 'id';
        state.telegramChatId = localStorage.getItem('balt_tg_chat_id') || '';
        state.telegramBotToken = localStorage.getItem('balt_tg_bot_token') || '';
        state.telegramTrigger = localStorage.getItem('balt_tg_trigger') || 'under1';
    } catch (e) {
        console.warn('Could not load localStorage preferences', e);
    }

    // DOM Elements Cache
    const el = {
        wsStatus: document.getElementById('ws-status'),
        wsStatusText: document.getElementById('ws-status-text'),
        liveClock: document.getElementById('live-clock'),
        btcPrice: document.getElementById('btc-price'),
        priceDelta: document.getElementById('price-delta'),
        deltaIcon: document.getElementById('delta-icon'),
        deltaPercent: document.getElementById('delta-percent'),
        btcHigh: document.getElementById('btc-high'),
        btcLow: document.getElementById('btc-low'),
        rpBadge: document.getElementById('rp-badge'),
        realizedPriceVal: document.getElementById('realized-price-val'),
        balancedPriceVal: document.getElementById('balanced-price-val'),
        realizedCap: document.getElementById('realized-cap'),
        marketCap: document.getElementById('market-cap'),
        mvrvValue: document.getElementById('mvrv-value'),
        mvrvConditionBadge: document.getElementById('mvrv-condition-badge'),
        mvrvProfitText: document.getElementById('mvrv-profit-text'),
        currentZoneBanner: document.getElementById('current-zone-banner'),
        zoneDescription: document.getElementById('zone-description'),
        breakevenDiff: document.getElementById('breakeven-diff'),
        breakevenProgress: document.getElementById('breakeven-progress'),
        breakevenSubtext: document.getElementById('breakeven-subtext'),
        breakevenPrice: document.getElementById('breakeven-price'),
        potentialBottomPrice: document.getElementById('potential-bottom-price'),
        bottomDrawdownPct: document.getElementById('bottom-drawdown-pct'),
        modelAvgPrice: document.getElementById('model-avg-price'),
        model2022Price: document.getElementById('model-2022-price'),
        model2015Price: document.getElementById('model-2015-price'),
        bottomRangeRef: document.getElementById('bottom-range-ref'),
        gaugeNeedle: document.getElementById('gauge-needle-group'),
        gaugeRatioText: document.getElementById('gauge-ratio-text'),
        gaugeZoneLabel: document.getElementById('gauge-zone-label'),
        lastTickTime: document.getElementById('last-tick-time'),
        zones: {
            under: document.getElementById('zone-under'),
            fair: document.getElementById('zone-fair'),
            hot: document.getElementById('zone-hot'),
            top: document.getElementById('zone-top')
        },
        simPriceInput: document.getElementById('sim-price-input'),
        simMvrvResult: document.getElementById('sim-mvrv-result'),
        simZoneResult: document.getElementById('sim-zone-result'),
        targetP10: document.getElementById('target-p-10'),
        targetP20: document.getElementById('target-p-20'),
        targetP24: document.getElementById('target-p-24'),
        targetP37: document.getElementById('target-p-37'),
        histCurrentPrice: document.getElementById('hist-current-price'),
        histCurrentMvrv: document.getElementById('hist-current-mvrv'),
        histCurrentStatus: document.getElementById('hist-current-status'),
        settingsPanel: document.getElementById('settings-panel'),
        settingsToggle: document.getElementById('settings-toggle'),
        closeSettings: document.getElementById('close-settings'),
        inputRealizedPrice: document.getElementById('input-realized-price'),
        inputSupply: document.getElementById('input-supply'),
        selectSource: document.getElementById('select-source'),
        btnApplyParams: document.getElementById('btn-apply-params'),
        btnResetParams: document.getElementById('btn-reset-params'),
        btnSyncOnchain: document.getElementById('btn-sync-onchain'),
        soundToggle: document.getElementById('sound-toggle'),
        soundIconOn: document.getElementById('sound-icon-on'),
        soundIconOff: document.getElementById('sound-icon-off'),

        // TradingView Toolbar & Panes Elements
        tvTfBar: document.getElementById('tv-tf-bar'),
        btnTfDropdown: document.getElementById('btn-tf-dropdown'),
        tfDropdownMenu: document.getElementById('tf-dropdown-menu'),
        tfOptionsList: document.getElementById('tf-options-list'),
        currentTfLabel: document.getElementById('current-tf-label'),
        panePriceLive: document.getElementById('pane-price-live'),
        indicatorRpLabel: document.getElementById('indicator-rp-label'),
        indicatorLiveTag: document.getElementById('indicator-live-tag'),
        ohlcO: document.getElementById('ohlc-o'),
        ohlcH: document.getElementById('ohlc-h'),
        ohlcL: document.getElementById('ohlc-l'),
        ohlcC: document.getElementById('ohlc-c'),
        btnPauseChart: document.getElementById('btn-pause-chart'),
        btnResetZoom: document.getElementById('btn-reset-zoom'),

        // Theme Switcher Elements (now buttons inside settings panel)
        themeQuickBtn: document.getElementById('theme-quick-btn'),
        themeIconDark: document.getElementById('theme-icon-dark'),
        themeIconLight: document.getElementById('theme-icon-light'),
        themeIconSystem: document.getElementById('theme-icon-system'),
        themeBtns: document.querySelectorAll('.theme-btn'),
        langBtns: document.querySelectorAll('.lang-btn'),

        // Telegram Notification Elements
        inputTelegramChatId: document.getElementById('input-telegram-chat-id'),
        inputTelegramBotToken: document.getElementById('input-telegram-bot-token'),
        selectTelegramTrigger: document.getElementById('select-telegram-trigger'),
        btnTestTelegram: document.getElementById('btn-test-telegram'),
        btnSaveTelegram: document.getElementById('btn-save-telegram'),
        telegramStatusMsg: document.getElementById('telegram-status-msg')
    };

    // Chart instances
    let priceChartInstance = null;
    let candlestickSeries = null;
    let accBandSeries = null;
    let overlayMvrvSeries = null;
    let overlayZscoreSeries = null;
    let mvrvChartInstance = null;
    let zscoreChartInstance = null;
    let nuplChartInstance = null;

    // ===================================================================
    // Audio Synthesizer (Web Audio API)
    // ===================================================================
    function getAudioContext() {
        if (!state.audioCtx) {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (AudioContext) {
                state.audioCtx = new AudioContext();
            }
        }
        if (state.audioCtx && state.audioCtx.state === 'suspended') {
            state.audioCtx.resume();
        }
        return state.audioCtx;
    }

    function playTone(freq, type = 'sine', duration = 0.25, gainVal = 0.15) {
        if (!state.soundEnabled) return;
        try {
            const ctx = getAudioContext();
            if (!ctx) return;
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();

            osc.type = type;
            osc.frequency.setValueAtTime(freq, ctx.currentTime);

            gain.gain.setValueAtTime(gainVal, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start();
            osc.stop(ctx.currentTime + duration);
        } catch (e) {
            console.warn('Audio playback error:', e);
        }
    }

    function playZoneTransitionSound(newZone) {
        if (!state.soundEnabled) return;
        if (newZone === 'under') {
            // Euphoric golden chord (accumulation)
            playTone(523.25, 'triangle', 0.2, 0.12); // C5
            setTimeout(() => playTone(659.25, 'triangle', 0.3, 0.15), 120); // E5
            setTimeout(() => playTone(783.99, 'triangle', 0.4, 0.18), 240); // G5
        } else if (newZone === 'top' || newZone === 'hot') {
            // Alert chime
            playTone(880, 'sawtooth', 0.15, 0.15); // A5
            setTimeout(() => playTone(740, 'sawtooth', 0.25, 0.2), 140);
        }
    }

    // ===================================================================
    // Number & Currency Formatting Helpers
    // ===================================================================
    function formatUSD(num, decimals = 2) {
        if (isNaN(num)) return '--';
        return num.toLocaleString('en-US', {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals
        });
    }

    function formatCompactTrillion(usdAmount) {
        if (isNaN(usdAmount) || usdAmount === 0) return '$0.00 T';
        const trillions = usdAmount / 1e12;
        return `$${trillions.toFixed(2)} T`;
    }

    function updateLiveClock() {
        const now = new Date();
        const utcStr = now.toUTCString().split(' ')[4] + ' UTC';
        if (el.liveClock) {
            el.liveClock.textContent = utcStr;
        }
    }
    setInterval(updateLiveClock, 1000);
    updateLiveClock();

    // ===================================================================
    // MVRV Calculations & Logic
    // ===================================================================
    function computeMVRV() {
        if (!state.btcPrice || !state.realizedPrice) return;

        state.mvrvRatio = state.btcPrice / state.realizedPrice;

        const marketCapUSD = state.btcPrice * state.circulatingSupply;
        const realizedCapUSD = state.realizedPrice * state.circulatingSupply;
        const profitMultiple = ((state.mvrvRatio - 1.0) * 100);
        const priceDiff = state.btcPrice - state.realizedPrice;

        // Determine Zone
        let zone = 'fair';
        let zoneLabel = 'Fair Value & Growth';
        let badgeColor = 'var(--color-blue)';
        let badgeBg = 'rgba(59, 130, 246, 0.15)';

        if (state.mvrvRatio < 1.00) {
            zone = 'under';
            zoneLabel = 'Undervalued / Bottom Accumulation';
            badgeColor = 'var(--color-green)';
            badgeBg = 'rgba(16, 185, 129, 0.15)';
        } else if (state.mvrvRatio < 2.40) {
            zone = 'fair';
            zoneLabel = 'Fair Value (Pertumbuhan Normal)';
            badgeColor = 'var(--color-blue)';
            badgeBg = 'rgba(59, 130, 246, 0.15)';
        } else if (state.mvrvRatio < 3.70) {
            zone = 'hot';
            zoneLabel = 'Overheated / Risiko Tinggi';
            badgeColor = 'var(--color-orange)';
            badgeBg = 'rgba(245, 158, 11, 0.15)';
        } else {
            zone = 'top';
            zoneLabel = 'Cycle Top / Mania Peak';
            badgeColor = 'var(--color-red)';
            badgeBg = 'rgba(239, 68, 68, 0.15)';
        }

        // Trigger sound if zone changed
        if (state.previousZone && state.previousZone !== zone) {
            playZoneTransitionSound(zone);
        }
        state.previousZone = zone;
        state.currentZone = zone;

        // Render to UI
        renderMVRVUI({
            marketCapUSD,
            realizedCapUSD,
            profitMultiple,
            priceDiff,
            zone,
            zoneLabel,
            badgeColor,
            badgeBg
        });

        // Check user-configured Telegram triggers
        checkTelegramRealtimeTriggers();
    }

    function renderMVRVUI(data) {
        // MVRV Core Metric
        el.mvrvValue.textContent = state.mvrvRatio.toFixed(3);
        el.mvrvConditionBadge.textContent = data.zone.toUpperCase();
        el.mvrvConditionBadge.style.color = data.badgeColor;
        el.mvrvConditionBadge.style.backgroundColor = data.badgeBg;
        el.mvrvConditionBadge.style.border = `1px solid ${data.badgeColor}`;

        // Profit text
        const sign = data.profitMultiple >= 0 ? '+' : '';
        const profitClass = data.profitMultiple >= 0 ? 'text-positive' : 'text-negative';
        el.mvrvProfitText.innerHTML = `${state.language === 'en' ? 'Aggregate market profit:' : 'Keuntungan agregat pasar:'} <strong class="${profitClass}">${sign}${data.profitMultiple.toFixed(2)}%</strong>`;

        // Zone Banner
        el.zoneDescription.textContent = data.zoneLabel;
        const bullet = el.currentZoneBanner.querySelector('.zone-bullet');
        if (bullet) bullet.style.background = data.badgeColor;

        // Breakeven Card
        const diffSign = data.priceDiff >= 0 ? '+$' : '-$';
        el.breakevenDiff.textContent = `${diffSign}${formatUSD(Math.abs(data.priceDiff), 0)}`;
        el.breakevenDiff.className = `main-metric mono ${data.priceDiff >= 0 ? 'text-positive' : 'text-negative'}`;

        const percentFromRP = ((state.btcPrice / state.realizedPrice - 1) * 100).toFixed(1);
        if (data.priceDiff >= 0) {
            el.breakevenSubtext.textContent = state.language === 'en'
                ? `Market price is ${percentFromRP}% ABOVE on-chain investor cost basis ($${formatUSD(state.realizedPrice, 0)}).`
                : `Harga pasar berada ${percentFromRP}% di atas basis biaya on-chain investor ($${formatUSD(state.realizedPrice, 0)}).`;
        } else {
            el.breakevenSubtext.textContent = state.language === 'en'
                ? `Market price is ${Math.abs(percentFromRP)}% BELOW investor cost basis (Extreme Discount Zone).`
                : `Harga pasar berada ${Math.abs(percentFromRP)}% DI BAWAH basis biaya investor (Zona Diskon Ekstrem).`;
        }

        // Breakeven progress bar
        let progressPercent = ((state.mvrvRatio - 0.5) / (3.5 - 0.5)) * 100;
        progressPercent = Math.max(5, Math.min(100, progressPercent));
        el.breakevenProgress.style.width = `${progressPercent}%`;

        // Caps & RP card
        el.realizedPriceVal.textContent = formatUSD(state.realizedPrice, 0);
        el.breakevenPrice.textContent = `$${formatUSD(state.realizedPrice, 0)}`;
        el.realizedCap.textContent = formatCompactTrillion(data.realizedCapUSD);
        el.marketCap.textContent = formatCompactTrillion(data.marketCapUSD);

        // Potential Bottom Model Calculations based on historical cycles
        // Historical Bottom MVRV: 2015 = 0.60x, 2018 = 0.69x, 2022 = 0.76x -> Average ~0.70x
        const rp = state.realizedPrice;
        const avgBottomMvrv = 0.70;
        const bottomPriceAvg = rp * avgBottomMvrv;
        const bottomPrice2022 = rp * 0.76;
        const bottomPrice2015 = rp * 0.60;

        if (el.potentialBottomPrice) {
            el.potentialBottomPrice.textContent = formatUSD(bottomPriceAvg, 0);
        }
        if (el.modelAvgPrice) {
            el.modelAvgPrice.textContent = `$${formatUSD(bottomPriceAvg, 0)}`;
        }
        if (el.model2022Price) {
            el.model2022Price.textContent = `$${formatUSD(bottomPrice2022, 0)}`;
        }
        if (el.model2015Price) {
            el.model2015Price.textContent = `$${formatUSD(bottomPrice2015, 0)}`;
        }
        if (el.bottomRangeRef) {
            el.bottomRangeRef.textContent = `$${(bottomPrice2015 / 1000).toFixed(1)}k – $${(bottomPrice2022 / 1000).toFixed(1)}k`;
        }

        // Distance from current price to the average bottom
        if (el.bottomDrawdownPct && state.btcPrice > 0) {
            const drawdownPct = ((bottomPriceAvg - state.btcPrice) / state.btcPrice) * 100;
            const sign = drawdownPct >= 0 ? '+' : '';
            el.bottomDrawdownPct.textContent = `${sign}${drawdownPct.toFixed(1)}%`;
        }

        // Sub-pane tags
        if (el.indicatorRpLabel) el.indicatorRpLabel.textContent = `$${formatUSD(state.realizedPrice, 0)}`;
        if (el.indicatorLiveTag) el.indicatorLiveTag.textContent = `${state.mvrvRatio.toFixed(3)}x`;
        if (el.panePriceLive) el.panePriceLive.textContent = `$${formatUSD(state.btcPrice, 2)}`;

        // Update Speedometer Needle
        updateSpeedometer(state.mvrvRatio, data.zoneLabel, data.badgeColor);

        // Update Zone highlight list
        Object.keys(el.zones).forEach(zKey => {
            if (zKey === data.zone) {
                el.zones[zKey].classList.add('active');
            } else {
                el.zones[zKey].classList.remove('active');
            }
        });

        // Historical table live row
        // Update browser tab title with live BTC price
        if (state.btcPrice > 0) {
            document.title = `$${formatUSD(state.btcPrice, 0)} - BALT - Bitcoin Accumulation Loop Theory`;
        }

        if (el.histCurrentPrice) el.histCurrentPrice.textContent = `$${formatUSD(state.btcPrice, 2)}`;
        if (el.histCurrentMvrv) el.histCurrentMvrv.textContent = `${state.mvrvRatio.toFixed(2)}x`;

        // Toggle dynamic card colors: Bottom (Green = Accumulate) / Peak (Red = Exit)
        const mvrvCardEl = document.getElementById('mvrv-card');
        if (mvrvCardEl) {
            mvrvCardEl.classList.remove('signal-bottom', 'signal-peak');
            if (state.currentZone === 'under') {
                mvrvCardEl.classList.add('signal-bottom');
            } else if (state.currentZone === 'hot' || state.currentZone === 'top') {
                mvrvCardEl.classList.add('signal-peak');
            }
        }

        // MVRV Z-Score = (Market Cap - Realized Cap) / StdDev(Market Cap)
        const rCap = data.realizedCapUSD || (state.realizedPrice * state.circulatingSupply);
        const mCap = data.marketCapUSD || (state.btcPrice * state.circulatingSupply);
        const stdDevProxy = rCap * 0.52;
        const zScore = stdDevProxy > 0 ? (mCap - rCap) / stdDevProxy : 0;
        const zValEl = document.getElementById('mvrv-zscore-val');
        const zBadgeEl = document.getElementById('zscore-badge');
        const zDescEl = document.getElementById('zscore-desc');
        const histZEl = document.getElementById('hist-current-zscore');

        if (zValEl) zValEl.textContent = zScore.toFixed(2);
        if (histZEl) histZEl.textContent = zScore.toFixed(2);
        updateAutoCycleHistory(state.btcPrice, state.mvrvRatio, zScore);
        if (zBadgeEl && zDescEl) {
            if (zScore <= 0.1) {
                zBadgeEl.textContent = 'ACCUMULATION';
                zBadgeEl.className = 'badge badge-live';
                zDescEl.textContent = state.language === 'en' ? 'Green Zone (Cycle Bottom / Extreme Discount)' : 'Zona Hijau (Bottom Siklus / Diskon Ekstrem)';
            } else if (zScore < 3.0) {
                zBadgeEl.textContent = 'FAIR VALUE';
                zBadgeEl.className = 'badge badge-info';
                zDescEl.textContent = state.language === 'en' ? 'Healthy growth between Cost Basis & Overheated' : 'Pertumbuhan sehat di antara Cost Basis & Overheated';
            } else if (zScore < 6.0) {
                zBadgeEl.textContent = 'OVERHEATED';
                zBadgeEl.className = 'badge badge-warning';
                zDescEl.textContent = state.language === 'en' ? 'Market heating up, watch for profit taking' : 'Pasar mulai panas, waspada aksi profit taking';
            } else {
                zBadgeEl.textContent = 'CYCLE TOP';
                zBadgeEl.className = 'badge badge-danger';
                zDescEl.textContent = state.language === 'en' ? 'Historical Red Zone (Cycle Euphoria Peak)' : 'Zona Merah Historis (Puncak Euforia Siklus)';
            }
        }

        // NUPL = (Market Value - Realized Value) / Market Value * 100
        const nuplPct = mCap > 0 ? (mCap - rCap) / mCap : 0;
        const nuplValEl = document.getElementById('nupl-val');
        const nuplBadgeEl = document.getElementById('nupl-badge');
        const nuplDescEl = document.getElementById('nupl-desc');
        const nuplCardEl = document.getElementById('card-nupl');

        if (nuplValEl) nuplValEl.textContent = nuplPct.toFixed(3);
        if (nuplCardEl) {
            nuplCardEl.classList.remove('signal-bottom', 'signal-peak');
            if (nuplPct < 0) nuplCardEl.classList.add('signal-bottom');
            else if (nuplPct > 0.50) nuplCardEl.classList.add('signal-peak');
        }
        if (nuplBadgeEl && nuplDescEl) {
            if (nuplPct < 0) {
                nuplBadgeEl.textContent = 'CAPITULATION';
                nuplBadgeEl.className = 'badge badge-live';
                nuplDescEl.textContent = state.language === 'en' ? 'Fear / Capitulation Zone (Potential Bottom)' : 'Zona Ketakutan / Kapitulasi (Potensi Bottom)';
            } else if (nuplPct < 0.25) {
                nuplBadgeEl.textContent = 'HOPE / FEAR';
                nuplBadgeEl.className = 'badge badge-info';
                nuplDescEl.textContent = state.language === 'en' ? 'Early recovery phase from cost basis' : 'Fase pemulihan awal dari zona modal';
            } else if (nuplPct <= 0.50) {
                nuplBadgeEl.textContent = 'OPTIMISM';
                nuplBadgeEl.className = 'badge badge-info';
                nuplDescEl.textContent = state.language === 'en' ? 'Majority of holders in healthy profit (Expansion)' : 'Mayoritas holder profit sehat (Ekspansi)';
            } else {
                nuplBadgeEl.textContent = 'GREED / PEAK';
                nuplBadgeEl.className = 'badge badge-danger';
                nuplDescEl.textContent = state.language === 'en' ? 'High Greed (>50%) — Watch for Cycle Top' : 'Keserakahan Tinggi (>50%) — Waspada Puncak';
            }
        }

        // Balanced Price distance % & green signal when spot <= balancedPrice * 1.05
        const bpDiffEl = document.getElementById('balanced-diff-pct');
        const bpCardEl = document.getElementById('card-balanced-price');
        if (state.balancedPrice > 0 && state.btcPrice > 0) {
            const bpDiff = ((state.btcPrice - state.balancedPrice) / state.balancedPrice) * 100;
            if (bpDiffEl) {
                bpDiffEl.textContent = `${bpDiff >= 0 ? '+' : ''}${bpDiff.toFixed(1)}%`;
                bpDiffEl.style.color = bpDiff >= 0 ? '#10B981' : '#EF4444';
            }
            if (bpCardEl) {
                bpCardEl.classList.toggle('signal-bottom', state.btcPrice <= state.balancedPrice * 1.05);
            }
        }
        if (el.histCurrentStatus) el.histCurrentStatus.textContent = data.zoneLabel;

        // Target Prices in Simulator
        updateKeyTargetPrices();
    }

    function updateAutoCycleHistory(price, ratio, zScore) {
        if (!price || price <= 0 || !ratio) return;
        const STORAGE_KEY = 'balt_auto_cycle_events';
        let events = [];
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (raw) events = JSON.parse(raw);
        } catch (e) {}

        const now = new Date();
        const periodLabel = now.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' });
        let changed = false;

        if (ratio <= 0.85) {
            const existing = events.find(ev => ev.type === 'bottom' && ev.period === periodLabel);
            if (!existing) {
                events.push({
                    type: 'bottom',
                    period: periodLabel,
                    price: price,
                    ratio: ratio,
                    zScore: zScore
                });
                changed = true;
            } else if (ratio < existing.ratio) {
                existing.price = price;
                existing.ratio = ratio;
                existing.zScore = zScore;
                changed = true;
            }
        } else if (ratio >= 2.50) {
            const existing = events.find(ev => ev.type === 'top' && ev.period === periodLabel);
            if (!existing) {
                events.push({
                    type: 'top',
                    period: periodLabel,
                    price: price,
                    ratio: ratio,
                    zScore: zScore
                });
                changed = true;
            } else if (ratio > existing.ratio) {
                existing.price = price;
                existing.ratio = ratio;
                existing.zScore = zScore;
                changed = true;
            }
        }

        if (changed) {
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(events)); } catch (e) {}
        }

        const tbody = document.querySelector('.history-table tbody');
        const currentRow = tbody ? tbody.querySelector('tr.row-current') : null;
        if (!tbody || !currentRow) return;

        // Remove previously rendered auto rows before re-rendering
        tbody.querySelectorAll('tr.row-auto-cycle').forEach(r => r.remove());

        events.forEach(ev => {
            const tr = document.createElement('tr');
            tr.className = (ev.type === 'bottom' ? 'row-bottom' : 'row-top') + ' row-auto-cycle';
            const badgeHtml = ev.type === 'bottom'
                ? '<span class="badge-tag green">Cycle Bottom (Auto)</span>'
                : '<span class="badge-tag red">Cycle Top (Auto)</span>';
            const condText = ev.type === 'bottom'
                ? (state.language === 'en' ? 'Auto-Recorded Accumulation Bottom' : 'Tercatat Otomatis (Zona Bottom)')
                : (state.language === 'en' ? 'Auto-Recorded Cycle Peak' : 'Tercatat Otomatis (Zona Puncak)');

            tr.innerHTML =
                `<td>${ev.period}</td>` +
                `<td>${badgeHtml}</td>` +
                `<td>$${formatUSD(ev.price, 0)}</td>` +
                `<td class="mono font-bold">${ev.ratio.toFixed(2)}x</td>` +
                `<td class="mono font-bold">${ev.zScore.toFixed(2)}</td>` +
                `<td>${condText}</td>`;
            tbody.insertBefore(tr, currentRow);
        });
    }

    function updateSpeedometer(ratio, label, color) {
        let angle = -90;
        if (ratio <= 1.0) {
            const t = Math.max(0, ratio) / 1.0;
            angle = -90 + t * 45;
        } else if (ratio <= 2.4) {
            const t = (ratio - 1.0) / (2.4 - 1.0);
            angle = -45 + t * 65;
        } else if (ratio <= 3.7) {
            const t = (ratio - 2.4) / (3.7 - 2.4);
            angle = 20 + t * 45;
        } else {
            const t = Math.min(1.0, (ratio - 3.7) / (5.0 - 3.7));
            angle = 65 + t * 25;
        }

        if (el.gaugeNeedle) {
            el.gaugeNeedle.setAttribute('transform', `rotate(${angle} 150 150)`);
        }
        if (el.gaugeRatioText) {
            el.gaugeRatioText.textContent = ratio.toFixed(2);
            el.gaugeRatioText.style.color = color;
        }
        if (el.gaugeZoneLabel) {
            el.gaugeZoneLabel.textContent = label;
            el.gaugeZoneLabel.style.color = color;
            el.gaugeZoneLabel.style.backgroundColor = `${color}20`;
        }
    }

    function updateKeyTargetPrices() {
        const rp = state.realizedPrice;
        if (el.targetP10) el.targetP10.textContent = `$${formatUSD(rp * 1.0, 0)}`;
        if (el.targetP20) el.targetP20.textContent = `$${formatUSD(rp * 2.0, 0)}`;
        if (el.targetP24) el.targetP24.textContent = `$${formatUSD(rp * 2.4, 0)}`;
        if (el.targetP37) el.targetP37.textContent = `$${formatUSD(rp * 3.7, 0)}`;
    }

    // ===================================================================
    // TradingView Toolbar & Favorite Star System ⭐
    // ===================================================================
    function saveFavorites() {
        try {
            localStorage.setItem('tv_mvrv_favorites', JSON.stringify(state.favoriteTimeframes));
            localStorage.setItem('tv_mvrv_active_tf', state.currentTimeframe);
        } catch (e) {}
    }

    function renderTimeframeToolbar() {
        if (!el.tvTfBar) return;
        el.tvTfBar.innerHTML = '';

        // Render each favorite timeframe button
        AVAILABLE_TIMEFRAMES.forEach(tf => {
            if (state.favoriteTimeframes.includes(tf.id)) {
                const btn = document.createElement('button');
                btn.className = `tv-tf-btn ${tf.id === state.currentTimeframe ? 'active' : ''}`;
                btn.textContent = tf.id;
                btn.title = tf.label;
                btn.addEventListener('click', () => switchTimeframe(tf.id));
                el.tvTfBar.appendChild(btn);
            }
        });

        // Update current TF label in pane
        const currentObj = AVAILABLE_TIMEFRAMES.find(t => t.id === state.currentTimeframe);
        if (el.currentTfLabel && currentObj) {
            el.currentTfLabel.textContent = currentObj.label;
        }

        renderDropdownOptions();
    }

    function renderDropdownOptions() {
        if (!el.tfOptionsList) return;
        el.tfOptionsList.innerHTML = '';

        AVAILABLE_TIMEFRAMES.forEach(tf => {
            const isFav = state.favoriteTimeframes.includes(tf.id);
            const isActive = state.currentTimeframe === tf.id;

            const row = document.createElement('div');
            row.className = `tf-item-row ${isActive ? 'active' : ''}`;

            const labelSpan = document.createElement('span');
            labelSpan.textContent = tf.label;
            labelSpan.addEventListener('click', () => {
                switchTimeframe(tf.id);
                el.tfDropdownMenu.classList.add('hidden');
            });

            const starBtn = document.createElement('button');
            starBtn.className = `star-btn ${isFav ? 'starred' : ''}`;
            starBtn.innerHTML = isFav ? '★' : '☆';
            starBtn.title = isFav ? 'Hapus dari favorit' : 'Tambahkan ke favorit toolbar';
            starBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleFavoriteTimeframe(tf.id);
            });

            row.appendChild(labelSpan);
            row.appendChild(starBtn);
            el.tfOptionsList.appendChild(row);
        });
    }

    function toggleFavoriteTimeframe(tfId) {
        const idx = state.favoriteTimeframes.indexOf(tfId);
        if (idx > -1) {
            // Prevent removing if it's the last one
            if (state.favoriteTimeframes.length > 1) {
                state.favoriteTimeframes.splice(idx, 1);
            }
        } else {
            state.favoriteTimeframes.push(tfId);
        }
        saveFavorites();
        renderTimeframeToolbar();
    }

    function switchTimeframe(tfId) {
        if (state.currentTimeframe === tfId) return;
        state.currentTimeframe = tfId;
        saveFavorites();
        renderTimeframeToolbar();

        const tfConfig = AVAILABLE_TIMEFRAMES.find(t => t.id === tfId);
        if (!tfConfig) return;

        if (tfConfig.isKline) {
            fetchBinanceKlines(tfConfig.interval, tfConfig.limit);
        } else {
            // Switch to Live Tick buffer
            loadLiveTickBuffer();
        }
    }

    // ===================================================================
    // Binance Klines Data Fetcher
    // ===================================================================
    async function fetchBinanceKlines(interval, limit = 70) {
        try {
            const url = `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${interval}&limit=${limit}`;
            const res = await fetch(url);
            if (!res.ok) throw new Error('Kline fetch failed');

            const rawKlines = await res.json();
            // Kline format: [openTime, open, high, low, close, volume, closeTime, ...]
            let klines = rawKlines.map(k => {
                const openTime = new Date(k[0]);
                let timeStr = '';
                if (interval === '1M') {
                    timeStr = openTime.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' });
                } else if (interval.includes('d') || interval.includes('w')) {
                    timeStr = openTime.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
                } else {
                    timeStr = openTime.toTimeString().split(' ')[0].substring(0, 5); // HH:MM
                }

                const open = parseFloat(k[1]);
                const high = parseFloat(k[2]);
                const low = parseFloat(k[3]);
                const close = parseFloat(k[4]);
                const mvrv = close / state.realizedPrice;

                return { time: timeStr, o: open, h: high, l: low, c: close, mvrv: mvrv, timestamp: k[0] };
            });

            // For 1M timeframe, prepend historical BTC data from 2010 to Jul 2017 via Blockchain.info
            if (interval === '1M' && klines.length > 0) {
                try {
                    const firstBinanceTs = klines[0].timestamp;
                    const histRes = await fetch('https://api.blockchain.info/charts/market-price?timespan=all&format=json&cors=true');
                    if (histRes.ok) {
                        const histJson = await histRes.json();
                        if (histJson && Array.isArray(histJson.values)) {
                            const monthlyMap = new Map();
                            for (const pt of histJson.values) {
                                const ms = pt.x * 1000;
                                const price = pt.y;
                                if (ms >= firstBinanceTs || price <= 0) continue;
                                const d = new Date(ms);
                                const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
                                if (!monthlyMap.has(key)) {
                                    monthlyMap.set(key, {
                                        time: d.toLocaleDateString('id-ID', { month: 'short', year: 'numeric' }),
                                        o: price,
                                        h: price,
                                        l: price,
                                        c: price,
                                        mvrv: price / state.realizedPrice,
                                        timestamp: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
                                    });
                                } else {
                                    const m = monthlyMap.get(key);
                                    m.h = Math.max(m.h, price);
                                    m.l = Math.min(m.l, price);
                                    m.c = price;
                                    m.mvrv = price / state.realizedPrice;
                                }
                            }
                            const preBinance = Array.from(monthlyMap.values()).sort((a, b) => a.timestamp - b.timestamp);
                            if (preBinance.length > 0) {
                                klines = preBinance.concat(klines);
                            }
                        }
                    }
                } catch (histErr) {
                    console.warn('Pre-2017 historical fetch skipped:', histErr);
                }
            }

            state.klineData = klines;

            // Update OHLC display from the latest candle
            if (state.klineData.length > 0) {
                const last = state.klineData[state.klineData.length - 1];
                updateOHLCDisplay(last.o, last.h, last.l, last.c);
            }

            // Sync charts with Klines
            renderChartsFromData(state.klineData);
        } catch (err) {
            console.warn('Failed to load klines, falling back to ticks', err);
            loadLiveTickBuffer();
        }
    }

    function loadLiveTickBuffer() {
        if (state.tickBuffer.length === 0 && state.btcPrice > 0) {
            const nowStr = new Date().toTimeString().split(' ')[0];
            state.tickBuffer.push({
                time: nowStr,
                c: state.btcPrice,
                mvrv: state.btcPrice / state.realizedPrice
            });
        }
        renderChartsFromData(state.tickBuffer);
        updateOHLCDisplay(state.btcPrice, state.high24h, state.low24h, state.btcPrice);
    }

    function updateOHLCDisplay(o, h, l, c) {
        if (el.ohlcO) el.ohlcO.textContent = formatUSD(o, 2);
        if (el.ohlcH) el.ohlcH.textContent = formatUSD(h, 2);
        if (el.ohlcL) el.ohlcL.textContent = formatUSD(l, 2);
        if (el.ohlcC) el.ohlcC.textContent = formatUSD(c, 2);
    }

    // ===================================================================
    // TradingView-Style Dual Chart.js Renderer
    // ===================================================================
    function formatChartTooltipTitle(dataIndex) {
        if (dataIndex < 0) return '';
        const tfConfig = AVAILABLE_TIMEFRAMES.find(t => t.id === state.currentTimeframe);
        const source = (tfConfig && tfConfig.isKline) ? state.klineData : state.tickBuffer;
        const point = source && source[dataIndex];
        if (!point) return '';

        const locale = state.language === 'en' ? 'en-US' : 'id-ID';
        if (point.timestamp) {
            const d = new Date(point.timestamp);
            if (state.currentTimeframe === '1M') {
                return d.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
            }
            if (state.currentTimeframe === '1d' || state.currentTimeframe === '1w') {
                return d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
            }
            return d.toLocaleString(locale, {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
        }

        const todayStr = new Date().toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
        return `${todayStr}, ${point.time}`;
    }

    // Chart.js Plugin: Vertical Green Highlight Bands when indicator enters Accumulation Zone
    function createAccumulationBandPlugin(threshold) {
        return {
            id: 'accumulationBand_' + threshold,
            beforeDatasetsDraw(chart) {
                const { ctx, chartArea, scales, data } = chart;
                if (!chartArea || !scales.x || !data.datasets || !data.datasets[0]) return;
                const values = data.datasets[0].data;
                if (!values || values.length === 0) return;

                ctx.save();
                ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
                const step = values.length > 1
                    ? Math.abs(scales.x.getPixelForValue(1) - scales.x.getPixelForValue(0))
                    : 8;
                const barW = Math.max(4, step);

                for (let i = 0; i < values.length; i++) {
                    if (values[i] !== null && values[i] !== undefined && values[i] <= threshold) {
                        const x = scales.x.getPixelForValue(i);
                        ctx.fillRect(x - barW / 2, chartArea.top, barW, chartArea.bottom - chartArea.top);
                    }
                }
                ctx.restore();
            }
        };
    }

    function initDualCharts() {
        const mvrvCanvas = document.getElementById('mvrvChart');
        if (!mvrvCanvas) return;
        const ctxMVRV = mvrvCanvas.getContext('2d');

        // 1. TradingView Lightweight Charts (BTC/USD Candlestick)
        const tvContainer = document.getElementById('tv-price-chart');
        if (tvContainer && typeof LightweightCharts !== 'undefined') {
            priceChartInstance = LightweightCharts.createChart(tvContainer, {
                autoSize: true,
                layout: {
                    background: { type: 'solid', color: 'transparent' },
                    textColor: '#94a3b8',
                    fontFamily: 'JetBrains Mono, monospace',
                    fontSize: 11
                },
                grid: {
                    vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
                    horzLines: { color: 'rgba(255, 255, 255, 0.04)' }
                },
                crosshair: {
                    mode: LightweightCharts.CrosshairMode.Normal
                },
                rightPriceScale: {
                    borderColor: 'rgba(255, 255, 255, 0.08)'
                },
                leftPriceScale: {
                    visible: state.overlayMode,
                    borderColor: 'rgba(255, 255, 255, 0.08)'
                },
                timeScale: {
                    borderColor: 'rgba(255, 255, 255, 0.08)',
                    timeVisible: true,
                    secondsVisible: false
                },
                localization: {
                    priceFormatter: p => '$' + formatUSD(p, 0)
                }
            });

            accBandSeries = priceChartInstance.addHistogramSeries({
                priceScaleId: 'acc_bg',
                color: 'rgba(16, 185, 129, 0.16)',
                priceLineVisible: false,
                lastValueVisible: false
            });
            priceChartInstance.priceScale('acc_bg').applyOptions({
                scaleMargins: { top: 0, bottom: 0 },
                visible: false
            });

            candlestickSeries = priceChartInstance.addCandlestickSeries({
                upColor: '#10B981',
                downColor: '#EF4444',
                borderUpColor: '#10B981',
                borderDownColor: '#EF4444',
                wickUpColor: '#10B981',
                wickDownColor: '#EF4444'
            });

            overlayMvrvSeries = priceChartInstance.addLineSeries({
                priceScaleId: 'left',
                color: '#3B82F6',
                lineWidth: 2,
                visible: state.overlayMode,
                title: 'Market Ratio'
            });

            overlayZscoreSeries = priceChartInstance.addLineSeries({
                priceScaleId: 'left',
                color: '#A855F7',
                lineWidth: 2,
                lineStyle: 2,
                visible: state.overlayMode,
                title: 'MVRV Z-Score'
            });

            // Show OHLC + Market Ratio + MVRV Z-Score on crosshair hover (toolbar + floating tooltip)
            const tvTooltip = document.getElementById('tv-floating-tooltip');
            priceChartInstance.subscribeCrosshairMove(param => {
                if (!param || !param.time || !param.seriesData || !param.point) {
                    if (tvTooltip) tvTooltip.style.display = 'none';
                    return;
                }
                const bar = param.seriesData.get(candlestickSeries);
                if (bar && bar.close !== undefined) {
                    updateOHLCDisplay(bar.open, bar.high, bar.low, bar.close);
                    const rp = state.realizedPrice || 53500;
                    const mr = bar.close / rp;
                    const zs = (bar.close - rp) / (rp * 0.52);
                    if (el.indicatorLiveTag) el.indicatorLiveTag.textContent = `${mr.toFixed(3)}x`;
                    const zTag = document.getElementById('zscore-live-tag');
                    if (zTag) zTag.textContent = zs.toFixed(2);

                    if (tvTooltip) {
                        const d = new Date(param.time * 1000);
                        const locale = state.language === 'en' ? 'en-US' : 'id-ID';
                        const dateStr = state.currentTimeframe === '1M'
                            ? d.toLocaleDateString(locale, { month: 'short', year: 'numeric' })
                            : (state.currentTimeframe === '1d' || state.currentTimeframe === '1w')
                                ? d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' })
                                : d.toLocaleString(locale, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

                        tvTooltip.innerHTML =
                            `<div style="color:#94a3b8;margin-bottom:4px;font-size:10px;">${dateStr}</div>` +
                            `<div style="color:#F7931A;font-weight:700;">BTC: $${formatUSD(bar.close, 2)}</div>` +
                            `<div style="color:#3B82F6;">Market Ratio: <b>${mr.toFixed(3)}x</b></div>` +
                            `<div style="color:#A78BFA;">MVRV Z-Score: <b>${zs.toFixed(2)}</b></div>` +
                            `<div style="color:#10B981;">NUPL: <b>${((bar.close - rp) / bar.close).toFixed(3)}</b></div>`;
                        tvTooltip.style.display = 'block';

                        const containerW = tvContainer.clientWidth || 600;
                        const left = Math.min(param.point.x + 16, containerW - 185);
                        const top = Math.max(8, param.point.y - 40);
                        tvTooltip.style.left = `${Math.max(8, left)}px`;
                        tvTooltip.style.top = `${top}px`;
                    }
                } else if (tvTooltip) {
                    tvTooltip.style.display = 'none';
                }
            });
        }

        // Lower Pane: MVRV Indicator Sub-Pane
        const mvrvGrad = ctxMVRV.createLinearGradient(0, 0, 0, 150);
        mvrvGrad.addColorStop(0, 'rgba(59, 130, 246, 0.2)');
        mvrvGrad.addColorStop(1, 'rgba(59, 130, 246, 0.0)');

        mvrvChartInstance = new Chart(ctxMVRV, {
            type: 'line',
            plugins: [createAccumulationBandPlugin(1.00)],
            data: {
                labels: [],
                datasets: [
                    {
                        label: 'MVRV Ratio',
                        data: [],
                        borderColor: '#3B82F6',
                        backgroundColor: mvrvGrad,
                        borderWidth: 2,
                        fill: true,
                        tension: 0.2,
                        pointRadius: 0,
                        pointHoverRadius: 4,
                        pointHoverBackgroundColor: '#FFFFFF',
                        pointHoverBorderColor: '#3B82F6'
                    },
                    // Level 3.70 (Cycle Top - Red)
                    {
                        label: 'Top 3.7x',
                        data: [],
                        borderColor: 'rgba(239, 68, 68, 0.7)',
                        borderWidth: 1.2,
                        borderDash: [4, 4],
                        pointRadius: 0,
                        fill: false
                    },
                    // Level 2.40 (Overheated - Orange)
                    {
                        label: 'Overheated 2.4x',
                        data: [],
                        borderColor: 'rgba(245, 158, 11, 0.7)',
                        borderWidth: 1.2,
                        borderDash: [4, 4],
                        pointRadius: 0,
                        fill: false
                    },
                    // Level 1.00 (Breakeven - Green)
                    {
                        label: 'Breakeven 1.0x',
                        data: [],
                        borderColor: 'rgba(16, 185, 129, 0.7)',
                        borderWidth: 1.2,
                        borderDash: [4, 4],
                        pointRadius: 0,
                        fill: false
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                interaction: {
                    mode: 'index',
                    intersect: false
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(15, 23, 42, 0.95)',
                        titleColor: '#94a3b8',
                        bodyColor: '#3B82F6',
                        borderColor: 'rgba(59, 130, 246, 0.3)',
                        borderWidth: 1,
                        padding: 8,
                        callbacks: {
                            title: (items) => formatChartTooltipTitle(items && items[0] ? items[0].dataIndex : -1),
                            label: (context) => {
                                if (context.datasetIndex === 0) {
                                    const mr = context.parsed.y; const zs = (mr - 1.0) / 0.52; return [`Market Ratio: ${mr.toFixed(3)}x`, `MVRV Z-Score: ${zs.toFixed(2)}`];
                                }
                                return null;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { color: 'rgba(255, 255, 255, 0.03)' },
                        ticks: {
                            color: '#64748b',
                            font: { family: 'JetBrains Mono', size: 10 },
                            maxTicksLimit: 10
                        }
                    },
                    y: {
                        position: 'right',
                        suggestedMin: 0.5,
                        suggestedMax: 3.8,
                        grid: { color: 'rgba(255, 255, 255, 0.04)' },
                        ticks: {
                            color: '#3B82F6',
                            font: { family: 'JetBrains Mono', size: 10 },
                            callback: v => `${v.toFixed(1)}x`
                        }
                    }
                }
            }
        });

        // 3. MVRV Z-Score Sub-Chart
        const zEl = document.getElementById('zscoreChart');
        if (zEl) {
            const ctxZ = zEl.getContext('2d');
            zscoreChartInstance = new Chart(ctxZ, {
                type: 'line',
                plugins: [createAccumulationBandPlugin(0.00)],
                data: {
                    labels: [],
                    datasets: [
                        {
                            label: 'MVRV Z-Score',
                            data: [],
                            borderColor: '#8B5CF6',
                            backgroundColor: 'rgba(139, 92, 246, 0.14)',
                            borderWidth: 2,
                            pointRadius: 0,
                            pointHoverRadius: 4,
                            fill: true,
                            tension: 0.2
                        },
                        {
                            label: 'Cycle Top (6.00)',
                            data: [],
                            borderColor: 'rgba(239, 68, 68, 0.5)',
                            borderWidth: 1,
                            borderDash: [4, 4],
                            pointRadius: 0,
                            fill: false
                        },
                        {
                            label: 'Overheated (3.00)',
                            data: [],
                            borderColor: 'rgba(245, 158, 11, 0.5)',
                            borderWidth: 1,
                            borderDash: [4, 4],
                            pointRadius: 0,
                            fill: false
                        },
                        {
                            label: 'Bottom (0.10)',
                            data: [],
                            borderColor: 'rgba(16, 185, 129, 0.5)',
                            borderWidth: 1,
                            borderDash: [4, 4],
                            pointRadius: 0,
                            fill: false
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: false,
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            backgroundColor: 'rgba(15, 23, 42, 0.95)',
                            titleColor: '#94a3b8',
                            bodyColor: '#A78BFA',
                            borderColor: 'rgba(139, 92, 246, 0.35)',
                            borderWidth: 1,
                            padding: 8,
                            callbacks: {
                                title: (items) => formatChartTooltipTitle(items && items[0] ? items[0].dataIndex : -1),
                                label: (context) => {
                                    if (context.datasetIndex === 0) {
                                        const zs = context.parsed.y;
                                        const mr = 1.0 + (zs * 0.52);
                                        return [
                                            `MVRV Z-Score: ${zs.toFixed(2)}`,
                                            `Market Ratio: ${mr.toFixed(3)}x`
                                        ];
                                    }
                                    return null;
                                }
                            }
                        }
                    },
                    scales: {
                        x: {
                            grid: { color: 'rgba(255, 255, 255, 0.03)' },
                            ticks: {
                                color: '#64748b',
                                font: { family: 'JetBrains Mono', size: 10 },
                                maxTicksLimit: 10
                            }
                        },
                        y: {
                            position: 'right',
                            suggestedMin: -0.5,
                            suggestedMax: 6.5,
                            grid: { color: 'rgba(255, 255, 255, 0.04)' },
                            ticks: {
                                color: '#A78BFA',
                                font: { family: 'JetBrains Mono', size: 10 },
                                callback: v => v.toFixed(1)
                            }
                        }
                    }
                }
            });
        }

        // 4. NUPL Sub-Chart
        const nuplEl = document.getElementById('nuplChart');
        if (nuplEl) {
            const ctxNupl = nuplEl.getContext('2d');
            nuplChartInstance = new Chart(ctxNupl, {
                type: 'line',
                data: {
                    labels: [],
                    datasets: [
                        {
                            label: 'NUPL',
                            data: [],
                            borderColor: '#10B981',
                            backgroundColor: 'rgba(16, 185, 129, 0.14)',
                            borderWidth: 2,
                            pointRadius: 0,
                            pointHoverRadius: 4,
                            fill: true,
                            tension: 0.2
                        },
                        {
                            label: 'Greed (0.50)',
                            data: [],
                            borderColor: 'rgba(239, 68, 68, 0.5)',
                            borderWidth: 1,
                            borderDash: [4, 4],
                            pointRadius: 0,
                            fill: false
                        },
                        {
                            label: 'Capitulation (0.00)',
                            data: [],
                            borderColor: 'rgba(16, 185, 129, 0.5)',
                            borderWidth: 1,
                            borderDash: [4, 4],
                            pointRadius: 0,
                            fill: false
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: false,
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                        legend: { display: false },
                        tooltip: {
                            backgroundColor: 'rgba(15, 23, 42, 0.95)',
                            titleColor: '#94a3b8',
                            bodyColor: '#10B981',
                            borderColor: 'rgba(16, 185, 129, 0.35)',
                            borderWidth: 1,
                            padding: 8,
                            callbacks: {
                                title: (items) => formatChartTooltipTitle(items && items[0] ? items[0].dataIndex : -1),
                                label: (context) => {
                                    if (context.datasetIndex === 0) {
                                        return `NUPL: ${context.parsed.y.toFixed(3)}`;
                                    }
                                    return null;
                                }
                            }
                        }
                    },
                    scales: {
                        x: {
                            grid: { color: 'rgba(255, 255, 255, 0.03)' },
                            ticks: {
                                color: '#64748b',
                                font: { family: 'JetBrains Mono', size: 10 },
                                maxTicksLimit: 10
                            }
                        },
                        y: {
                            position: 'right',
                            suggestedMin: -0.35,
                            suggestedMax: 0.80,
                            grid: { color: 'rgba(255, 255, 255, 0.04)' },
                            ticks: {
                                color: '#10B981',
                                font: { family: 'JetBrains Mono', size: 10 },
                                callback: v => v.toFixed(2)
                            }
                        }
                    }
                }
            });
        }
    }

    function getSeriesRealizedPrices(prices, currentRP) {
        const isLongTf = ['1d', '1w', '1M'].includes(state.currentTimeframe);
        if (!isLongTf || prices.length < 10) {
            return new Array(prices.length).fill(currentRP);
        }
        // Compute adaptive EMA cost-basis proxy for historical candles, anchored to currentRP at the latest bar
        const alpha = state.currentTimeframe === '1M' ? 0.08 : (state.currentTimeframe === '1w' ? 0.03 : 0.015);
        const ema = [prices[0]];
        for (let i = 1; i < prices.length; i++) {
            ema.push(alpha * prices[i] + (1 - alpha) * ema[i - 1]);
        }
        const lastEma = ema[ema.length - 1] || currentRP;
        const scale = lastEma > 0 ? (currentRP / lastEma) : 1;
        return ema.map(v => Math.max(0.01, v * scale));
    }

    function renderChartsFromData(dataArray) {
        if (!priceChartInstance || !mvrvChartInstance) return;

        const labels = dataArray.map(d => d.time);
        const prices = dataArray.map(d => d.c);
        const rpSeries = getSeriesRealizedPrices(prices, state.realizedPrice || 53500);
        const mvrvs = prices.map((p, i) => p / rpSeries[i]);

        const count = labels.length;
        const line37 = new Array(count).fill(3.70);
        const line24 = new Array(count).fill(2.40);
        const line10 = new Array(count).fill(1.00);

        // Update TradingView Candlestick Chart
        if (candlestickSeries && dataArray.length > 0) {
            const candles = [];
            let lastTs = 0;
            for (let i = 0; i < dataArray.length; i++) {
                const d = dataArray[i];
                let ts = d.timestamp ? Math.floor(d.timestamp / 1000) : (Math.floor(Date.now() / 1000) - (dataArray.length - i));
                if (ts <= lastTs) ts = lastTs + 1;
                lastTs = ts;
                candles.push({
                    time: ts,
                    open: d.o !== undefined ? d.o : d.c,
                    high: d.h !== undefined ? d.h : d.c,
                    low: d.l !== undefined ? d.l : d.c,
                    close: d.c
                });
            }
            candlestickSeries.setData(candles);
            if (accBandSeries) {
                const accData = candles.map((c, i) => ({
                    time: c.time,
                    value: mvrvs[i] <= 1.00 ? 1 : 0,
                    color: mvrvs[i] <= 1.00 ? 'rgba(16, 185, 129, 0.16)' : 'transparent'
                }));
                accBandSeries.setData(accData);
            }
            if (overlayMvrvSeries && overlayZscoreSeries) {
                const rp = state.realizedPrice || 53500;
                const mrData = candles.map((c, i) => ({ time: c.time, value: c.close / rpSeries[i] }));
                const zsData = candles.map((c, i) => ({ time: c.time, value: (c.close - rpSeries[i]) / (rpSeries[i] * 0.52) }));
                overlayMvrvSeries.setData(mrData);
                overlayZscoreSeries.setData(zsData);
            }
            priceChartInstance.timeScale().fitContent();
        }

        // Update MVRV Chart
        mvrvChartInstance.data.labels = labels;
        mvrvChartInstance.data.datasets[0].data = mvrvs;
        mvrvChartInstance.data.datasets[1].data = line37;
        mvrvChartInstance.data.datasets[2].data = line24;
        mvrvChartInstance.data.datasets[3].data = line10;
        mvrvChartInstance.update('none');

        // Update MVRV Z-Score Chart
        if (zscoreChartInstance) {
            const rp = state.realizedPrice || 53500;
            const zScores = prices.map((p, i) => ((p - rpSeries[i]) / (rpSeries[i] * 0.52)));
            zscoreChartInstance.data.labels = labels;
            zscoreChartInstance.data.datasets[0].data = zScores;
            zscoreChartInstance.data.datasets[1].data = new Array(count).fill(6.00);
            zscoreChartInstance.data.datasets[2].data = new Array(count).fill(3.00);
            zscoreChartInstance.data.datasets[3].data = new Array(count).fill(0.10);
            zscoreChartInstance.update('none');

            const zTag = document.getElementById('zscore-live-tag');
            if (zTag && zScores.length > 0) {
                const latestZ = zScores[zScores.length - 1];
                zTag.textContent = latestZ.toFixed(2);
                zTag.style.color = latestZ <= 0.1 ? '#10B981' : (latestZ >= 3.0 ? '#EF4444' : '#A78BFA');
            }
        }

        // Update NUPL Chart
        if (nuplChartInstance) {
            const rp = state.realizedPrice || 53500;
            const nupls = prices.map((p, i) => p > 0 ? (p - rpSeries[i]) / p : 0);
            nuplChartInstance.data.labels = labels;
            nuplChartInstance.data.datasets[0].data = nupls;
            nuplChartInstance.data.datasets[1].data = new Array(count).fill(0.50);
            nuplChartInstance.data.datasets[2].data = new Array(count).fill(0);
            nuplChartInstance.update('none');

            const nuplTag = document.getElementById('nupl-live-tag');
            if (nuplTag && nupls.length > 0) {
                const latestN = nupls[nupls.length - 1];
                nuplTag.textContent = latestN.toFixed(3);
                nuplTag.style.color = latestN < 0 ? '#10B981' : (latestN > 0.50 ? '#EF4444' : '#10B981');
            }
        }
    }

    function updateLiveTickInCharts(timeLabel, currentPrice, currentMvrv) {
        if (state.chartPaused) return;

        const isTickTf = state.currentTimeframe === '1s';

        if (isTickTf) {
            // Push to tickBuffer (max 60 ticks)
            state.tickBuffer.push({ time: timeLabel, c: currentPrice, mvrv: currentMvrv });
            while (state.tickBuffer.length > 60) {
                state.tickBuffer.shift();
            }
            renderChartsFromData(state.tickBuffer);
            updateOHLCDisplay(currentPrice, state.high24h, state.low24h, currentPrice);
        } else {
            // Update latest candle of active timeframe
            if (state.klineData && state.klineData.length > 0) {
                const lastCandle = state.klineData[state.klineData.length - 1];
                lastCandle.c = currentPrice;
                lastCandle.mvrv = currentMvrv;
                if (currentPrice > lastCandle.h) lastCandle.h = currentPrice;
                if (currentPrice < lastCandle.l) lastCandle.l = currentPrice;

                updateOHLCDisplay(lastCandle.o, lastCandle.h, lastCandle.l, lastCandle.c);

                // Update the last point in both chart datasets
                const lastIdx = mvrvChartInstance.data.datasets[0].data.length - 1;
                if (lastIdx >= 0) {
                    mvrvChartInstance.data.datasets[0].data[lastIdx] = currentMvrv;
                    mvrvChartInstance.update('none');
                }
                if (candlestickSeries && state.klineData.length > 0) {
                    const lastCandle = state.klineData[state.klineData.length - 1];
                    const ts = lastCandle.timestamp ? Math.floor(lastCandle.timestamp / 1000) : Math.floor(Date.now() / 1000);
                    candlestickSeries.update({
                        time: ts,
                        open: lastCandle.o,
                        high: Math.max(lastCandle.h, currentPrice),
                        low: Math.min(lastCandle.l, currentPrice),
                        close: currentPrice
                    });
                }
            }
        }
    }

    // ===================================================================
    // WebSocket & Live Feed Handlers
    // ===================================================================
    function setConnectionStatus(status, text) {
        if (!el.wsStatus) return;
        const dot = el.wsStatus.querySelector('.status-dot');
        el.wsStatusText.textContent = text;

        if (status === 'connected') {
            dot.style.background = 'var(--color-green)';
            el.wsStatus.style.borderColor = 'rgba(16, 185, 129, 0.4)';
        } else if (status === 'connecting') {
            dot.style.background = 'var(--color-orange)';
            el.wsStatus.style.borderColor = 'rgba(245, 158, 11, 0.4)';
        } else {
            dot.style.background = 'var(--color-red)';
            el.wsStatus.style.borderColor = 'rgba(239, 68, 68, 0.4)';
        }
    }

    function connectWebSocket() {
        if (state.ws) {
            try { state.ws.close(); } catch (e) {}
            state.ws = null;
        }

        clearTimeout(state.reconnectTimer);
        setConnectionStatus('connecting', 'Menghubungkan Stream...');

        if (state.wsSource === 'binance') {
            connectBinance();
        } else {
            connectCoinbase();
        }
    }

    function connectBinance() {
        const url = 'wss://stream.binance.com:9443/ws/btcusdt@ticker';
        try {
            state.ws = new WebSocket(url);
        } catch (err) {
            console.error('Binance WebSocket initialization error:', err);
            scheduleReconnect();
            return;
        }

        state.ws.onopen = () => {
            setConnectionStatus('connected', 'Binance Live Stream (Realtime)');
            clearInterval(state.restFallbackTimer);
        };

        state.ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                const currentPrice = parseFloat(data.c);
                const high = parseFloat(data.h);
                const low = parseFloat(data.l);
                const changePct = parseFloat(data.P);

                handlePriceUpdate(currentPrice, high, low, changePct);
            } catch (err) {
                console.error('Error parsing Binance ticker data:', err);
            }
        };

        state.ws.onerror = (err) => {
            console.warn('Binance WebSocket error, trying fallback...', err);
            startRestFallback();
        };

        state.ws.onclose = () => {
            setConnectionStatus('disconnected', 'Terputus. Mencoba rekoneksi...');
            scheduleReconnect();
        };
    }

    function connectCoinbase() {
        const url = 'wss://ws-feed.exchange.coinbase.com';
        try {
            state.ws = new WebSocket(url);
        } catch (err) {
            console.error('Coinbase WebSocket initialization error:', err);
            scheduleReconnect();
            return;
        }

        state.ws.onopen = () => {
            setConnectionStatus('connected', 'Coinbase Live Feed (Realtime)');
            clearInterval(state.restFallbackTimer);
            const subscribeMsg = {
                type: 'subscribe',
                product_ids: ['BTC-USD'],
                channels: ['ticker']
            };
            state.ws.send(JSON.stringify(subscribeMsg));
        };

        state.ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                if (data.type === 'ticker' && data.price) {
                    const price = parseFloat(data.price);
                    const high = data.high_24h ? parseFloat(data.high_24h) : state.high24h;
                    const low = data.low_24h ? parseFloat(data.low_24h) : state.low24h;
                    const open24h = data.open_24h ? parseFloat(data.open_24h) : price;
                    const changePct = open24h ? ((price - open24h) / open24h) * 100 : 0;

                    handlePriceUpdate(price, high, low, changePct);
                }
            } catch (err) {
                console.error('Error parsing Coinbase ticker data:', err);
            }
        };

        state.ws.onerror = (err) => {
            console.warn('Coinbase WebSocket error:', err);
            startRestFallback();
        };

        state.ws.onclose = () => {
            setConnectionStatus('disconnected', 'Terputus. Mencoba rekoneksi...');
            scheduleReconnect();
        };
    }

    function scheduleReconnect() {
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(() => {
            connectWebSocket();
        }, 3500);
    }

    function startRestFallback() {
        if (state.restFallbackTimer) return;
        const fetchRest = async () => {
            try {
                const res = await fetch('https://api.binance.com/api/v3/ticker/24hr?symbol=BTCUSDT');
                if (res.ok) {
                    const d = await res.json();
                    setConnectionStatus('connected', 'REST Fallback Feed');
                    handlePriceUpdate(parseFloat(d.lastPrice), parseFloat(d.highPrice), parseFloat(d.lowPrice), parseFloat(d.priceChangePercent));
                }
            } catch (e) {
                console.warn('REST fallback failed:', e);
            }
        };
        fetchRest();
        state.restFallbackTimer = setInterval(fetchRest, 4000);
    }

    // ===================================================================
    // Price Update Dispatcher
    // ===================================================================
    function handlePriceUpdate(price, high, low, changePercent) {
        if (!price || isNaN(price)) return;

        state.prevPrice = state.btcPrice;
        state.btcPrice = price;
        state.high24h = high || state.high24h || price;
        state.low24h = low || state.low24h || price;
        state.deltaPercent24h = changePercent !== undefined ? changePercent : state.deltaPercent24h;

        const now = new Date();
        state.lastTickTime = now.toTimeString().split(' ')[0];
        if (el.lastTickTime) {
            el.lastTickTime.textContent = state.lastTickTime;
        }

        // Price Flash Animation
        if (state.prevPrice && state.btcPrice !== state.prevPrice) {
            el.btcPrice.classList.remove('price-flash-up', 'price-flash-down');
            void el.btcPrice.offsetWidth;
            if (state.btcPrice > state.prevPrice) {
                el.btcPrice.classList.add('price-flash-up');
            } else {
                el.btcPrice.classList.add('price-flash-down');
            }
        }

        // Render Price Card
        el.btcPrice.textContent = formatUSD(state.btcPrice, 2);
        el.btcHigh.textContent = `$${formatUSD(state.high24h, 0)}`;
        el.btcLow.textContent = `$${formatUSD(state.low24h, 0)}`;

        const isPositive = state.deltaPercent24h >= 0;
        el.deltaPercent.textContent = `${isPositive ? '+' : ''}${state.deltaPercent24h.toFixed(2)}%`;
        el.deltaIcon.textContent = isPositive ? '▲' : '▼';
        el.priceDelta.className = `metric-delta ${isPositive ? 'text-positive' : 'text-negative'}`;

        // Compute MVRV
        computeMVRV();

        // Push data to Dual Charts
        updateLiveTickInCharts(state.lastTickTime, state.btcPrice, state.mvrvRatio);
    }

    // ===================================================================
    // Simulator & Interactive Features
    // ===================================================================
    function setupSimulator() {
        if (!el.simPriceInput) return;

        const updateSimulation = () => {
            const simulatedPrice = parseFloat(el.simPriceInput.value);
            if (isNaN(simulatedPrice) || simulatedPrice <= 0) {
                el.simMvrvResult.textContent = '--';
                el.simZoneResult.textContent = '--';
                el.simZoneResult.style.backgroundColor = 'rgba(255, 255, 255, 0.08)';
                el.simZoneResult.style.color = '#fff';
                return;
            }

            const simRatio = simulatedPrice / state.realizedPrice;
            el.simMvrvResult.textContent = `${simRatio.toFixed(2)}x`;

            let zoneName = '';
            let color = '';
            if (simRatio < 1.0) {
                zoneName = 'Undervalued / Bottom';
                color = 'var(--color-green)';
            } else if (simRatio < 2.4) {
                zoneName = 'Fair Value / Growth';
                color = 'var(--color-blue)';
            } else if (simRatio < 3.7) {
                zoneName = 'Overheated / High Risk';
                color = 'var(--color-orange)';
            } else {
                zoneName = 'Cycle Top / Mania';
                color = 'var(--color-red)';
            }

            el.simZoneResult.textContent = zoneName;
            el.simZoneResult.style.color = color;
            el.simZoneResult.style.backgroundColor = `${color}20`;
            el.simZoneResult.style.border = `1px solid ${color}`;
        };

        el.simPriceInput.addEventListener('input', updateSimulation);
    }

    // ===================================================================
    // Auto & Background Realized Price Sync Engine
    // ===================================================================
    async function autoSyncRealizedPrice(isManual = false) {
        if (isManual && el.btnSyncOnchain) {
            el.btnSyncOnchain.textContent = 'Menyinkronkan...';
            el.btnSyncOnchain.disabled = true;
        }

        try {
            const resp = await fetch('https://bitcoin-data.com/v1/realized-price/last');
            if (resp.ok) {
                const data = await resp.json();
                if (data && data[0] && data[0].realized_price) {
                    const syncedRP = parseFloat(data[0].realized_price);
                    if (!isNaN(syncedRP) && syncedRP > 10000) {
                        state.realizedPrice = syncedRP;
                        try {
                            localStorage.setItem('balt_realized_price', syncedRP.toString());
                        } catch (e) {}

                        if (el.inputRealizedPrice) el.inputRealizedPrice.value = syncedRP.toFixed(0);
                        if (el.rpBadge) {
                            el.rpBadge.textContent = 'AUTO-SYNCED';
                            el.rpBadge.className = 'badge badge-live';
                        }
                        computeMVRV();

                        // Refresh active kline with new RP
                        const tfConfig = AVAILABLE_TIMEFRAMES.find(t => t.id === state.currentTimeframe);
                        if (tfConfig && tfConfig.isKline) {
                            fetchBinanceKlines(tfConfig.interval, tfConfig.limit);
                        }

                        if (isManual) {
                            alert(`Berhasil sinkronisasi Cost Basis On-Chain: $${formatUSD(syncedRP, 0)}`);
                        }
                        return;
                    }
                }
            }
            throw new Error('On-chain API unavailable or blocked');
        } catch (err) {
            console.warn('Realized Price fetch note (using verified basis):', err);
            if (el.rpBadge && !localStorage.getItem('balt_realized_price')) {
                el.rpBadge.textContent = 'ON-CHAIN BASIS';
            }
            if (isManual) {
                alert('Informasi: Cost Basis On-Chain menggunakan basis terverifikasi (~$53,500). Anda juga dapat memasukkan nilai kustom secara manual.');
            }
        } finally {
            if (isManual && el.btnSyncOnchain) {
                el.btnSyncOnchain.textContent = 'Sinkron On-Chain';
                el.btnSyncOnchain.disabled = false;
            }
        }
    }



    // ===================================================================
    // Auto Balanced Price Sync Engine (Every 6 Hours)
    // ===================================================================
    async function autoSyncBalancedPrice() {
        try {
            const resp = await fetch('https://bitcoin-data.com/v1/balanced-price/last');
            if (resp.ok) {
                const data = await resp.json();
                if (data && data[0] && data[0].balanced_price) {
                    const bp = parseFloat(data[0].balanced_price);
                    if (!isNaN(bp) && bp > 5000) {
                        state.balancedPrice = bp;
                        try {
                            localStorage.setItem('balt_balanced_price', bp.toString());
                            localStorage.setItem('balt_balanced_price_ts', Date.now().toString());
                        } catch (e) {}
                        if (el.balancedPriceVal) {
                            el.balancedPriceVal.textContent = formatUSD(bp, 0);
                        }
                        return;
                    }
                }
            }
            throw new Error('Balanced price API unavailable');
        } catch (err) {
            // Fallback estimate based on Cost Basis On-Chain if API is unreachable
            if (!localStorage.getItem('balt_balanced_price')) {
                state.balancedPrice = state.realizedPrice * 0.65;
            }
            if (el.balancedPriceVal) {
                el.balancedPriceVal.textContent = formatUSD(state.balancedPrice, 0);
            }
        }
    }

    // ===================================================================
    // Internationalization (i18n) — Indonesian & English
    // ===================================================================
    const TRANSLATIONS = {
        id: {
            settings_title: 'Pengaturan Parameter On-Chain & Data Feed',
            label_theme: 'Tema Tampilan:',
            label_language: 'Bahasa / Language:',
            label_realized_price: 'Cost Basis On-Chain (USD):',
            label_supply: 'Circulating Supply (BTC):',
            label_ws_source: 'WebSocket Source:',
            label_quick_actions: 'Aksi Cepat On-Chain:',
            btn_reset: 'Reset ke Default',
            btn_apply: 'Terapkan Perubahan',
            btn_sync: 'Sinkron On-Chain',
            btn_save_tg: 'Simpan Telegram',
            btn_test_tg: '✈️ Tes Kirim',
            tg_section: 'Integrasi Notifikasi Telegram Anda (Real-Time Alert)',
            label_tg_chatid: 'Chat ID Telegram Anda:',
            label_tg_token: 'Bot Token Telegram:',
            label_tg_trigger: 'Pemicu Sinyal Alert:',
            label_tg_action: 'Aksi & Status:',
            tg_status_hint: "Masukkan Chat ID & Token lalu klik 'Tes Kirim'.",
            card_price: 'HARGA PASAR (BTC/USD)',
            card_rp: 'COST BASIS ON-CHAIN',
            card_mvrv: 'MARKET RATIO',
            card_breakeven: 'JARAK KE BREAKEVEN ON-CHAIN',
            card_bottom: 'POTENSIAL BTC BOTTOM',
            btn_pause: 'Jeda',
            btn_resume: 'Lanjutkan',
            btn_reset_zoom: 'Reset',
            status_connecting: 'Menghubungkan...',
            badge_live: 'LIVE TICK',
            label_24h: '24 Jam',
            badge_onchain: 'ON-CHAIN BASIS',
            desc_rp: 'Cost-Basis Seluruh Jaringan',
            badge_support: 'SUPPORT LEVEL',
            badge_hist_cycle: 'HISTORIS SIKLUS',
            desc_balanced: 'Harga Dasar Keseimbangan Siklus (Realized − Transfer)',
            label_dist_spot: 'Jarak dari Spot:',
            label_update: 'Update:',
            val_6h: 'Per 6 Jam',
            gauge_title: 'Market Ratio Heat Gauge & Indikator Siklus Siklikal',
            gauge_desc: 'Posisi Market Ratio saat ini dibandingkan dengan ambang batas siklus historis Bitcoin',
            sim_title: 'Kalkulator Skenario Target Market Ratio',
            sim_desc: 'Simulasikan dampak kenaikan / penurunan harga BTC terhadap Market Ratio',
            sim_input_label: 'Simulasi Harga BTC (USD):',
            sim_result_label: 'Hasil Market Ratio:',
            sim_zone_label: 'Prediksi Status Zona:',
            sim_targets_label: 'Target Harga Market Ratio Kunci:',
            hist_title: 'Rekam Jejak Historis Market Ratio Bitcoin',
            hist_desc: 'Catatan titik dasar (Bottom) dan puncak (Top) pada siklus-siklus sebelumnya',
            th_cycle: 'Siklus / Periode',
            th_type: 'Tipe Titik',
            th_price: 'Harga BTC',
            th_cond: 'Kondisi Pasar',
            td_today: 'Hari Ini (Live)',
            zone_under_desc: 'Harga pasar lebih murah dari harga beli agregat. Secara historis merupakan zona akumulasi emas siklus dasar (2015, 2018, 2020, akhir 2022).',
            zone_fair_desc: 'Pasar dalam fase pertumbuhan sehat dan akumulasi berkelanjutan. Mayoritas pemegang berada dalam posisi profit wajar.',
            zone_hot_desc: 'Tingkat euforia meningkat tajam. Resiko aksi ambil untung (profit taking) massal semakin tinggi.',
            zone_top_desc: 'Puncak siklus bull market historis (2013, 2017, early 2021). Pasar berada dalam kondisi keserakahan ekstrim.',
            model_avg: 'Rata-rata Siklus (0.70x):',
            model_2022: 'Siklus 2022 FTX (0.76x):',
            model_2015: 'Ekstrem 2015 (0.60x):',
            label_dist_bottom: 'Jarak jika ke bottom:',
            label_acc_range: 'Rentang Akumulasi:',
        },
        en: {
            settings_title: 'On-Chain Parameters & Data Feed Settings',
            label_theme: 'Display Theme:',
            label_language: 'Language / Bahasa:',
            label_realized_price: 'Cost Basis On-Chain (USD):',
            label_supply: 'Circulating Supply (BTC):',
            label_ws_source: 'WebSocket Source:',
            label_quick_actions: 'Quick On-Chain Actions:',
            btn_reset: 'Reset to Default',
            btn_apply: 'Apply Changes',
            btn_sync: 'Sync On-Chain',
            btn_save_tg: 'Save Telegram',
            btn_test_tg: '✈️ Send Test',
            tg_section: 'Your Telegram Notification Integration (Real-Time Alert)',
            label_tg_chatid: 'Your Telegram Chat ID:',
            label_tg_token: 'Telegram Bot Token:',
            label_tg_trigger: 'Alert Trigger Signal:',
            label_tg_action: 'Actions & Status:',
            tg_status_hint: "Enter Chat ID & Token then click 'Send Test'.",
            card_price: 'MARKET PRICE (BTC/USD)',
            card_rp: 'COST BASIS ON-CHAIN',
            card_mvrv: 'MARKET RATIO',
            card_breakeven: 'DISTANCE TO ON-CHAIN BREAKEVEN',
            card_bottom: 'POTENTIAL BTC BOTTOM',
            btn_pause: 'Pause',
            btn_resume: 'Resume',
            btn_reset_zoom: 'Reset',
            status_connecting: 'Connecting...',
            badge_live: 'LIVE TICK',
            label_24h: '24h',
            badge_onchain: 'ON-CHAIN BASIS',
            desc_rp: 'Network-Wide Cost Basis',
            badge_support: 'SUPPORT LEVEL',
            badge_hist_cycle: 'CYCLE HISTORY',
            desc_balanced: 'Cycle Equilibrium Base Price (Realized − Transfer)',
            label_dist_spot: 'Dist. from Spot:',
            label_update: 'Update:',
            val_6h: 'Every 6h',
            gauge_title: 'Market Ratio Heat Gauge & Cyclical Indicators',
            gauge_desc: 'Current Market Ratio position compared to historical Bitcoin cycle thresholds',
            sim_title: 'Market Ratio Target Scenario Calculator',
            sim_desc: 'Simulate the impact of BTC price changes on Market Ratio',
            sim_input_label: 'Simulated BTC Price (USD):',
            sim_result_label: 'Resulting Market Ratio:',
            sim_zone_label: 'Predicted Zone Status:',
            sim_targets_label: 'Key Market Ratio Price Targets:',
            hist_title: 'Bitcoin Market Ratio Historical Track Record',
            hist_desc: 'Record of cycle bottoms and tops from previous Bitcoin market cycles',
            th_cycle: 'Cycle / Period',
            th_type: 'Point Type',
            th_price: 'BTC Price',
            th_cond: 'Market Condition',
            td_today: 'Today (Live)',
            zone_under_desc: 'Market price is cheaper than aggregate cost basis. Historically the golden accumulation zone of cycle bottoms (2015, 2018, 2020, late 2022).',
            zone_fair_desc: 'Market is in a healthy growth and sustainable accumulation phase. Most holders are in reasonable profit.',
            zone_hot_desc: 'Euphoria is rising sharply. Risk of mass profit-taking is significantly elevated.',
            zone_top_desc: 'Historical bull market cycle peak (2013, 2017, early 2021). Market is in extreme greed.',
            model_avg: 'Cycle Average (0.70x):',
            model_2022: '2022 FTX Cycle (0.76x):',
            model_2015: '2015 Extreme (0.60x):',
            label_dist_bottom: 'Distance to bottom:',
            label_acc_range: 'Accumulation Range:',
        }
    };

    function applyLanguage(lang) {
        if (!TRANSLATIONS[lang]) lang = 'id';
        state.language = lang;
        try { localStorage.setItem('balt_language', lang); } catch(e) {}

        const t = TRANSLATIONS[lang];

        // Update all data-i18n elements
        document.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n');
            if (t[key] !== undefined) el.textContent = t[key];
        });

        // Active state on lang buttons
        document.querySelectorAll('.lang-btn').forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('data-lang') === lang);
        });

        // Update specific dynamic elements
        const wsText = document.getElementById('ws-status-text');
        if (wsText && wsText.textContent.includes('Menghubungkan') || (wsText && wsText.textContent.includes('Connecting'))) {
            wsText.textContent = t.status_connecting;
        }
        const pauseBtn = document.getElementById('btn-pause-chart');
        if (pauseBtn) {
            pauseBtn.textContent = state.chartPaused ? t.btn_resume : t.btn_pause;
        }
        const resetBtn = document.getElementById('btn-reset-zoom');
        if (resetBtn) resetBtn.textContent = t.btn_reset_zoom;

        // html lang attribute
        document.documentElement.lang = lang === 'en' ? 'en' : 'id';
        if (state.btcPrice > 0) computeMVRV();
    }

    // ===================================================================
    // Theme Switcher (Dark, Light, System)
    // ===================================================================
    function setupThemeManager() {
        applyTheme(state.theme);
        applyLanguage(state.language);

        // Theme quick-btn in header just opens settings panel
        if (el.themeQuickBtn) {
            el.themeQuickBtn.addEventListener('click', () => {
                if (el.settingsPanel) {
                    el.settingsPanel.classList.remove('hidden');
                }
            });
        }

        // Theme buttons inside Settings panel
        if (el.themeBtns && el.themeBtns.length) {
            el.themeBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    const chosen = btn.getAttribute('data-theme');
                    applyTheme(chosen);
                });
            });
        }

        // Language buttons inside Settings panel
        if (el.langBtns && el.langBtns.length) {
            el.langBtns.forEach(btn => {
                btn.addEventListener('click', () => {
                    const lang = btn.getAttribute('data-lang');
                    applyLanguage(lang);
                });
            });
        }

        // Listen for OS system theme change
        if (window.matchMedia) {
            window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
                if (state.theme === 'system') {
                    applyTheme('system');
                }
            });
        }
    }

    function applyTheme(themeName) {
        state.theme = themeName;
        try {
            localStorage.setItem('balt_theme', themeName);
        } catch (e) {}

        const root = document.documentElement;
        root.setAttribute('data-theme', themeName);

        // Update active class on theme buttons in settings panel
        if (el.themeBtns && el.themeBtns.length) {
            el.themeBtns.forEach(btn => {
                if (btn.getAttribute('data-theme') === themeName) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });
        }

        // Update header icon
        if (el.themeIconDark && el.themeIconLight && el.themeIconSystem) {
            el.themeIconDark.classList.add('hidden');
            el.themeIconLight.classList.add('hidden');
            el.themeIconSystem.classList.add('hidden');

            if (themeName === 'dark') {
                el.themeIconDark.classList.remove('hidden');
            } else if (themeName === 'light') {
                el.themeIconLight.classList.remove('hidden');
            } else {
                el.themeIconSystem.classList.remove('hidden');
            }
        }

        // Adjust chart colors
        updateChartsTheme(themeName);
    }

    function updateChartsTheme(themeName) {
        const isLight = themeName === 'light' || (themeName === 'system' && window.matchMedia && !window.matchMedia('(prefers-color-scheme: dark)').matches);
        const gridColor = isLight ? 'rgba(0, 0, 0, 0.06)' : 'rgba(255, 255, 255, 0.03)';
        const tickColor = isLight ? '#475569' : '#64748b';

        if (priceChartInstance && typeof priceChartInstance.applyOptions === 'function') {
            priceChartInstance.applyOptions({
                layout: {
                    textColor: isLight ? '#475569' : '#94a3b8'
                },
                grid: {
                    vertLines: { color: isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)' },
                    horzLines: { color: isLight ? 'rgba(0, 0, 0, 0.05)' : 'rgba(255, 255, 255, 0.04)' }
                }
            });
        }
        if (mvrvChartInstance && mvrvChartInstance.options) {
            mvrvChartInstance.options.scales.x.grid.color = gridColor;
            mvrvChartInstance.options.scales.x.ticks.color = tickColor;
            mvrvChartInstance.options.scales.y.grid.color = gridColor;
            mvrvChartInstance.update('none');
        }
        if (zscoreChartInstance && zscoreChartInstance.options) {
            zscoreChartInstance.options.scales.x.grid.color = gridColor;
            zscoreChartInstance.options.scales.x.ticks.color = tickColor;
            zscoreChartInstance.options.scales.y.grid.color = gridColor;
            zscoreChartInstance.update('none');
        }
    }

    // ===================================================================
    // Telegram User Notification Engine
    // ===================================================================
    async function sendTelegramAlert(text) {
        const token = (state.telegramBotToken || '').trim();
        const chatId = (state.telegramChatId || '').trim();

        if (!token || !chatId) {
            return { success: false, message: 'Chat ID atau Bot Token belum diisi di Pengaturan.' };
        }

        // Use simple POST (application/x-www-form-urlencoded) to avoid CORS preflight
        // while still reading Telegram's actual JSON response (ok / description).
        const url = `https://api.telegram.org/bot${token}/sendMessage`;
        const body = new URLSearchParams({
            chat_id: chatId,
            text: text,
            parse_mode: 'HTML'
        });

        try {
            const resp = await fetch(url, {
                method: 'POST',
                body: body
            });
            const data = await resp.json();
            if (data && data.ok) {
                return { success: true };
            }
            return {
                success: false,
                message: (data && data.description) ? data.description : 'Gagal mengirim pesan ke Telegram.'
            };
        } catch (err) {
            return {
                success: false,
                message: `Koneksi ke Telegram API gagal (${err.message || 'Network/CORS'}). Pastikan Bot Token & Chat ID benar dan Anda sudah klik /start di bot.`
            };
        }
    }

    function checkTelegramRealtimeTriggers() {
        if (!state.telegramChatId || !state.telegramBotToken) return;

        const mvrv = state.mvrvRatio;
        const trigger = state.telegramTrigger;
        const now = Date.now();
        // Cooldown 1 jam (3600000 ms)
        if (now - state.telegramLastSentTime < 3600000) return;

        let shouldFire = false;
        let alertTitle = '';
        let conditionKey = '';

        if (mvrv <= 0.75 && (trigger === 'under075' || trigger === 'under1' || trigger === 'both')) {
            shouldFire = true;
            conditionKey = 'bottom_075';
            alertTitle = '🚨 ALERT: BITCOIN MVRV MENYENTUH DASAR SIKLUS (≤ 0.75x)!';
        } else if (mvrv <= 1.00 && (trigger === 'under1' || trigger === 'both')) {
            shouldFire = true;
            conditionKey = 'under_100';
            alertTitle = '🚨 ALERT: BITCOIN MVRV MENEMBUS KE BAWAH 1.00x!';
        } else if (mvrv >= 2.40 && trigger === 'both') {
            shouldFire = true;
            conditionKey = 'over_240';
            alertTitle = '⚠️ ALERT: BITCOIN MVRV MEMASUKI ZONA OVERHEATED (≥ 2.40x)!';
        }

        if (shouldFire && state.telegramLastConditionFired !== conditionKey) {
            state.telegramLastConditionFired = conditionKey;
            state.telegramLastSentTime = now;

            const timeStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
            const discountPct = Math.abs((mvrv - 1.0) * 100).toFixed(2);
            const msg = `⚡ <b>BALT (Bitcoin Accumulation Loop Theory)</b>\n\n` +
                `<b>${alertTitle}</b>\n\n` +
                `📊 <b>Market Ratio:</b> <code>${mvrv.toFixed(3)}x</code>\n` +
                `💰 <b>Harga BTC:</b> <code>$${formatUSD(state.btcPrice, 2)}</code>\n` +
                `🧱 <b>Cost Basis On-Chain:</b> <code>$${formatUSD(state.realizedPrice, 0)}</code>\n` +
                `📉 <b>Deviasi dari Modal:</b> <code>${mvrv < 1 ? '-' : '+'}${discountPct}%</code>\n\n` +
                `🕒 <b>Waktu:</b> <code>${timeStr}</code>\n` +
                `🔗 <i>Pantau langsung: <a href="https://dastindimaz.github.io/btc-tracking/">BALT Web App</a></i>`;

            sendTelegramAlert(msg);
        }
    }

    function setupTelegramSettingsHandlers() {
        if (el.inputTelegramChatId) el.inputTelegramChatId.value = state.telegramChatId;
        if (el.inputTelegramBotToken) el.inputTelegramBotToken.value = state.telegramBotToken;
        if (el.selectTelegramTrigger) el.selectTelegramTrigger.value = state.telegramTrigger;

        if (el.btnSaveTelegram) {
            el.btnSaveTelegram.addEventListener('click', () => {
                state.telegramChatId = (el.inputTelegramChatId.value || '').trim();
                state.telegramBotToken = (el.inputTelegramBotToken.value || '').trim();
                state.telegramTrigger = el.selectTelegramTrigger.value;

                try {
                    localStorage.setItem('balt_tg_chat_id', state.telegramChatId);
                    localStorage.setItem('balt_tg_bot_token', state.telegramBotToken);
                    localStorage.setItem('balt_tg_trigger', state.telegramTrigger);
                } catch (e) {}

                if (el.telegramStatusMsg) {
                    el.telegramStatusMsg.textContent = '✅ Konfigurasi Telegram berhasil disimpan!';
                    el.telegramStatusMsg.className = 'text-positive';
                }
                playTone(523.25, 'triangle', 0.15, 0.1);
            });
        }

        if (el.btnTestTelegram) {
            el.btnTestTelegram.addEventListener('click', async () => {
                const chatId = (el.inputTelegramChatId.value || '').trim();
                const botToken = (el.inputTelegramBotToken.value || '').trim();

                if (!chatId || !botToken) {
                    if (el.telegramStatusMsg) {
                        el.telegramStatusMsg.textContent = '⚠️ Harap isi Chat ID dan Bot Token terlebih dahulu.';
                        el.telegramStatusMsg.className = 'text-negative';
                    }
                    return;
                }

                state.telegramChatId = chatId;
                state.telegramBotToken = botToken;

                if (el.telegramStatusMsg) {
                    el.telegramStatusMsg.textContent = '⏳ Mengirim pesan tes ke Telegram...';
                    el.telegramStatusMsg.className = 'text-neutral';
                }

                const nowWib = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB';
                const testMsg = `⚡ <b>BALT (Bitcoin Accumulation Loop Theory)</b>\n\n` +
                    `✅ <b>Tes Notifikasi Berhasil!</b>\n` +
                    `Bot Telegram Anda telah sukses terhubung ke BALT Web App.\n\n` +
                    `📊 <b>Harga Live BTC:</b> $${formatUSD(state.btcPrice, 2)}\n` +
                    `🧱 <b>Cost Basis On-Chain:</b> $${formatUSD(state.realizedPrice, 0)}\n` +
                    `📈 <b>Market Ratio Saat Ini:</b> ${state.mvrvRatio.toFixed(3)}x\n\n` +
                    `🕒 <b>Waktu:</b> ${nowWib}`;

                const res = await sendTelegramAlert(testMsg);
                if (res.success) {
                    if (el.telegramStatusMsg) {
                        el.telegramStatusMsg.textContent = '✅ Pesan tes terkirim! Cek notifikasi di aplikasi Telegram Anda.';
                        el.telegramStatusMsg.className = 'text-positive';
                    }
                    playTone(659.25, 'sine', 0.2, 0.12);
                } else {
                    if (el.telegramStatusMsg) {
                        el.telegramStatusMsg.textContent = `❌ Gagal: ${res.message}`;
                        el.telegramStatusMsg.className = 'text-negative';
                    }
                }
            });
        }
    }

    // ===================================================================
    // Settings & Parameter Management
    // ===================================================================
    function setupSettingsHandlers() {
        el.settingsToggle.addEventListener('click', () => {
            el.settingsPanel.classList.toggle('hidden');
        });

        el.closeSettings.addEventListener('click', () => {
            el.settingsPanel.classList.add('hidden');
        });

        el.btnApplyParams.addEventListener('click', () => {
            const customRP = parseFloat(el.inputRealizedPrice.value);
            const customSupply = parseFloat(el.inputSupply.value);
            const source = el.selectSource.value;

            if (!isNaN(customRP) && customRP > 0) {
                state.realizedPrice = customRP;
            }
            if (!isNaN(customSupply) && customSupply > 0) {
                state.circulatingSupply = customSupply;
            }

            if (source !== state.wsSource) {
                state.wsSource = source;
                connectWebSocket();
            }

            computeMVRV();
            // Refresh klines with new RP
            const tfConfig = AVAILABLE_TIMEFRAMES.find(t => t.id === state.currentTimeframe);
            if (tfConfig && tfConfig.isKline) {
                fetchBinanceKlines(tfConfig.interval, tfConfig.limit);
            }

            el.settingsPanel.classList.add('hidden');
            playTone(660, 'sine', 0.15, 0.1);
        });

        el.btnResetParams.addEventListener('click', () => {
            state.realizedPrice = 53500.0;
            state.circulatingSupply = 19780000;
            el.inputRealizedPrice.value = 53500;
            el.inputSupply.value = 19780000;
            computeMVRV();
            playTone(440, 'sine', 0.1, 0.1);
        });

        // Auto & Manual On-Chain Realized Price Sync
        el.btnSyncOnchain.addEventListener('click', () => {
            autoSyncRealizedPrice(true);
        });

        el.soundToggle.addEventListener('click', () => {
            state.soundEnabled = !state.soundEnabled;
            if (state.soundEnabled) {
                el.soundIconOn.classList.remove('hidden');
                el.soundIconOff.classList.add('hidden');
                playTone(587.33, 'triangle', 0.15, 0.1);
            } else {
                el.soundIconOn.classList.add('hidden');
                el.soundIconOff.classList.remove('hidden');
            }
        });

        // Timeframe Dropdown toggle
        if (el.btnTfDropdown) {
            el.btnTfDropdown.addEventListener('click', (e) => {
                e.stopPropagation();
                el.tfDropdownMenu.classList.toggle('hidden');
            });

            document.addEventListener('click', () => {
                if (el.tfDropdownMenu) el.tfDropdownMenu.classList.add('hidden');
            });
        }

        // Overlay Mode Toggle Button
        const btnToggleOverlay = document.getElementById('btn-toggle-overlay');
        function applyChartLayoutMode(isOverlay) {
            state.overlayMode = isOverlay;
            try { localStorage.setItem('balt_overlay_mode', String(isOverlay)); } catch (e) {}
            const wrapper = document.getElementById('subpanels-wrapper');
            if (wrapper) wrapper.classList.toggle('hidden', isOverlay);
            if (priceChartInstance) {
                priceChartInstance.applyOptions({ leftPriceScale: { visible: isOverlay } });
            }
            if (overlayMvrvSeries) overlayMvrvSeries.applyOptions({ visible: isOverlay });
            if (overlayZscoreSeries) overlayZscoreSeries.applyOptions({ visible: isOverlay });
            if (btnToggleOverlay) {
                btnToggleOverlay.textContent = isOverlay ? 'Overlay: ON' : 'Overlay';
                btnToggleOverlay.style.background = isOverlay ? 'rgba(59, 130, 246, 0.22)' : '';
                btnToggleOverlay.style.color = isOverlay ? '#60A5FA' : '';
            }
        }
        applyChartLayoutMode(state.overlayMode);
        if (btnToggleOverlay) {
            btnToggleOverlay.addEventListener('click', () => {
                applyChartLayoutMode(!state.overlayMode);
            });
        }

        // Pause Chart Button
        if (el.btnPauseChart) {
            el.btnPauseChart.addEventListener('click', () => {
                state.chartPaused = !state.chartPaused;
                el.btnPauseChart.textContent = state.chartPaused ? 'Lanjutkan' : 'Jeda';
                if (state.chartPaused) {
                    el.btnPauseChart.style.background = 'rgba(239, 68, 68, 0.2)';
                    el.btnPauseChart.style.color = '#ef4444';
                } else {
                    el.btnPauseChart.style.background = '';
                    el.btnPauseChart.style.color = '';
                }
            });
        }

        // Reset Zoom Button
        if (el.btnResetZoom) {
            el.btnResetZoom.addEventListener('click', () => {
                const tfConfig = AVAILABLE_TIMEFRAMES.find(t => t.id === state.currentTimeframe);
                if (tfConfig && tfConfig.isKline) {
                    fetchBinanceKlines(tfConfig.interval, tfConfig.limit);
                } else {
                    state.tickBuffer = [];
                    loadLiveTickBuffer();
                }
            });
        }
    }

    // ===================================================================
    // Initialization
    // ===================================================================
    function init() {
        initDualCharts();
        setupThemeManager();
        renderTimeframeToolbar();
        setupSimulator();
        setupSettingsHandlers();
        setupTelegramSettingsHandlers();
        computeMVRV();
        connectWebSocket();

        // Auto-fetch latest on-chain Cost Basis & Balanced Price (6h)
        autoSyncRealizedPrice(false);
        setInterval(() => autoSyncRealizedPrice(false), 30 * 60 * 1000);
        if (el.balancedPriceVal) el.balancedPriceVal.textContent = formatUSD(state.balancedPrice, 0);
        autoSyncBalancedPrice();
        setInterval(() => autoSyncBalancedPrice(), 6 * 60 * 60 * 1000);

        // Initial load for active timeframe
        const initialTf = AVAILABLE_TIMEFRAMES.find(t => t.id === state.currentTimeframe) || AVAILABLE_TIMEFRAMES[1];
        if (initialTf.isKline) {
            fetchBinanceKlines(initialTf.interval, initialTf.limit);
        } else {
            loadLiveTickBuffer();
        }

        // Preset initial simulator price
        if (el.simPriceInput) {
            el.simPriceInput.value = 100000;
            el.simPriceInput.dispatchEvent(new Event('input'));
        }
    }

    // Run when DOM is ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
