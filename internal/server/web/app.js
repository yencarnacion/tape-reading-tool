import { installPlan, drawSignalLevels } from './signal-plan.js';
import { ExpectedMoveSource, drawOpening, openingText } from './expected-move.js';
import { drawReversals, reversalDescription, loadImbalancePhone, ringTradeAlerts } from './reversal-alerts.js';
import { rememberWick, drawImbalanceWicks } from './imbalance-wicks.js';
import { drawFiveMinuteBoxes, drawFiveMinuteMarks, fiveMinuteBoxAt } from './five-minute-boxes.js';
import { absorptionZonesAt, drawAbsorptionZones, absorptionTimeX, absorptionHit, absorptionDescription } from './absorption-overlay.js';
import { providerDayVolume } from './day-volume.js';
import { createChartCrosshair } from './chart-crosshair.js';
import { createChartTools } from './chart-tools.js';
import { dailyExtension, dailyExtensionLabels } from './daily-extension.js';
import { formatTradeSize, tradeSizeLabel } from './trade-size.js';
import {
  aggregateTickBars, appendMinuteBar, mergeJoinedMinute, appendTickBar, priceEligible, rangeEligible, volumeEligible, lastPriceEligible, selectLastPrice,
  calculateCandleRVOL, computeHorizon, computeTapeRate, lowerBound, rewindWindowStart, updatePriceScale
} from './tape-model.js';
import { createStreamSource, prefixFromTrade } from './tape-source.js';
import { RewindBuffer, createRewindSource } from './tape-rewind.js';
import { PanelHost } from './panel-host.js';
import { applyOptionsDefaults } from './options-defaults.js';
import { mergePanelSettings } from './panel-api.js';
import { tapePressureManifest, createTapePressureInstance } from './tape-pressure-panel.js';
import { blankPanelManifest } from './blank-panel.js';
import { adrRTHManifest } from './adr-rth-extension-panel.js';
import { calculateADR, marketParts } from './adr-rth-extension-model.js';
import { AutoTrendlinesController } from './auto-trendlines-controller.js';
import { ChartHistoryLoader, JoinedMinuteLoader, mergeChartHistory } from './chart-history.js';
import { createLowerPanelHost, lowerPanelSettings, DEFAULT_LOWER_PANEL } from './lower-panel-slot.js';
import { DailyMapHistory, dailyMapModel, DAILY_MAP_SESSIONS } from './day-map.js';
import { minutePaneLayout, drawBarRVOL } from './bar-rvol.js';
import { MomentumContextModel } from './momentum-context-model.js';
import { MomentumContextView } from './momentum-context-view.js';
import { GEXOverlayController } from './gex-overlay-controller.js';
import { GEXHistoryDialog } from './gex-history.js';
import { drawGEXOverlay, drawGEXOverlayLabels, gexOverlayHit, gexOverlayDescription } from './gex-overlay.js';

(() => {
  'use strict';

  const STORAGE_KEY = 'tape-reading-tool.settings.v1';
  const SOUND_PROFILE_VERSION = 2;
  const LEGACY_SOUND_DEFAULTS = { buyPitchHz: 920, sellPitchHz: 330, durationMS: 42 };
  const MAX_LOCAL_TRADES = 120000;
  const LOCAL_TRADE_PRUNE_CHUNK = 8192;
  const companyNames = new Map();
  let companyLookup;
  const ET_MINUTE_PARTS = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const $ = (id) => document.getElementById(id);
  const elements = {
    app: $('app'), workspace: $('workspace'), visualStack: $('visualStack'), chartPanel: $('chartPanel'), chart: $('chartCanvas'), chartEmpty: $('chartEmpty'),
    analyticsSlot: $('rollingPanel'), analyticsPanelRoot: $('analyticsPanelRoot'), analyticsPanelPicker: $('analyticsPanelPicker'),
    dayContext: $('dayContext'), dayContextCanvas: $('dayContextCanvas'), dayContextSession: $('dayContextSession'), dayContextChange: $('dayContextChange'), dayContextHigh: $('dayContextHigh'), dayContextLow: $('dayContextLow'), dayContextPosition: $('dayContextPosition'),
    dayContextTitle: $('dayContextTitle'), dayContextDaily: $('dayContextDaily'), dayContextIntraday: $('dayContextIntraday'),
    replayMarketPanel: $('replayMarketPanel'), replayChart: $('replayChartCanvas'), replayChartEmpty: $('replayChartEmpty'),
    dailyChart: $('dailyChartCanvas'), dailyChartEmpty: $('dailyChartEmpty'), minuteChartTab: $('minuteChartTab'), dailyChartTab: $('dailyChartTab'),
    absorptionButton: $('absorptionButton'), showAbsorption: $('showAbsorption'), volumeButton: $('volumeButton'), barRVOLButton: $('barRVOLButton'),
    fiveMinuteBoxesButton: $('fiveMinuteBoxesButton'), showFiveMinuteBoxes: $('showFiveMinuteBoxes'),
    fiveMinuteReadout: $('fiveMinuteReadout'),
    gexOverlayButton: $('gexOverlayButton'), gexOverlayScope: $('gexOverlayScope'),
    gexOverlayControls: $('gexOverlayControls'), gexOverlayStatus: $('gexOverlayStatus'),
    showMinuteVolume: $('showMinuteVolume'), showBarRVOL: $('showBarRVOL'), barRVOLStatus: $('barRVOLStatus'),
    tapePanel: $('tapePanel'), tapeRows: $('tapeRows'), sizeHeading: $('sizeHeading'),
    tickerForm: $('tickerForm'), tickerInput: $('tickerInput'), historySelect: $('historySelect'), companyName: $('companyName'), externalReplayBadge: $('externalReplayBadge'),
    historyBack: $('historyBack'), historyForward: $('historyForward'), tickSelect: $('tickSelect'),
    soundButton: $('soundButton'), replayButton: $('replayButton'), replayPlayButton: $('replayPlayButton'), replayPauseButton: $('replayPauseButton'), controlsButton: $('controlsButton'), connectionState: $('connectionState'),
    nbbo: $('nbbo'), bestBid: $('bestBid'), bestBidSize: $('bestBidSize'), nbboSpread: $('nbboSpread'), nbboSpreadDollars: $('nbboSpreadDollars'), bestAsk: $('bestAsk'), bestAskSize: $('bestAskSize'),
    dailyExtensionReadout: $('dailyExtensionReadout'), dailyRunValue: $('dailyRunValue'), dailyBBValue: $('dailyBBValue'), showDailyExtension: $('showDailyExtension'),
    lastPrice: $('lastPrice'), priceChange: $('priceChange'), maxDelta: $('maxDelta'), minDelta: $('minDelta'),
    maxDeltaDollars: $('maxDeltaDollars'), minDeltaDollars: $('minDeltaDollars'), tapeRate: $('tapeRate'),
    marketClock: $('marketClock'), marketClockLabel: $('marketClockLabel'), marketClockTime: $('marketClockTime'),
    relativeVolume: $('relativeVolume'), relativeVolumeValue: $('relativeVolumeValue'), relativeVolumeState: $('relativeVolumeState'),
    quoteText: $('quoteText'), streamText: $('streamText'),
    dialog: $('controlsDialog'), resetControls: $('resetControls'),
    customTicks: $('customTicks'), visibleBars: $('visibleBars'), tapeRowCount: $('tapeRowCount'),
    showChart: $('showChart'), showTape: $('showTape'), showSize: $('showSize'),
    masterVolume: $('masterVolume'), masterValue: $('masterValue'), minimumGain: $('minimumGain'), minimumGainValue: $('minimumGainValue'),
    tapeRateEnabled: $('tapeRateEnabled'), tapeRateVolume: $('tapeRateVolume'), tapeRateVolumeValue: $('tapeRateVolumeValue'),
    buyPitch: $('buyPitch'), buyPitchValue: $('buyPitchValue'),
    sellPitch: $('sellPitch'), sellPitchValue: $('sellPitchValue'), soundDuration: $('soundDuration'), durationValue: $('durationValue'),
    largeSize: $('largeSize'), largeBoost: $('largeBoost'), largeBoostValue: $('largeBoostValue'), maxVoices: $('maxVoices'),
    rewindPanel: $('rewindPanel'), rewindCanvas: $('rewindCanvas'), rewindBadge: $('rewindBadge'),
    rewindTicks: $('rewindTicks'), rewindSpeed: $('rewindSpeed'), rewindPlay: $('rewindPlay'),
    rewindStepBack: $('rewindStepBack'), rewindStepForward: $('rewindStepForward'), rewindExit: $('rewindExit'),
    rewindLast: $('rewindLast'), rewindMaxDelta: $('rewindMaxDelta'), rewindMinDelta: $('rewindMinDelta'),
    rewindMaxDeltaDollars: $('rewindMaxDeltaDollars'), rewindMinDeltaDollars: $('rewindMinDeltaDollars'),
    rewindRate: $('rewindRate'), rewindBid: $('rewindBid'), rewindAsk: $('rewindAsk'),
    rewindNotice: $('rewindNotice'), rewindClockTime: $('rewindClockTime'),
    replayDialog: $('replayDialog'), replayProvider: $('replayProvider'), replaySource: $('replaySource'),
    replayStart: $('replayStart'), replayEnd: $('replayEnd'), replaySpeed: $('replaySpeed'), replaySeek: $('replaySeek'),
    replaySeekButton: $('replaySeekButton'), replayStatus: $('replayStatus'), replayStop: $('replayStop'),
    replayPause: $('replayPause'), replayStartButton: $('replayStartButton')
  };

  const indicatorsButton = $('indicatorsButton');
  const indicatorPanel = $('indicatorPanel');
  const indicatorSwitches = indicatorPanel.querySelectorAll('input[data-indicator]');
  const minuteStudyButtons = [
    [elements.fiveMinuteBoxesButton, 'showFiveMinuteBoxes', '5m BOXES'],
    [elements.absorptionButton, 'showAbsorption', 'ABS'],
    [elements.volumeButton, 'showMinuteVolume', 'VOL'],
    [elements.barRVOLButton, 'showBarRVOL', '1m RVOL'],
    [elements.gexOverlayButton, 'showGEXOverlay', 'GEX']
  ];

  const state = {
    imbalanceWicks: new Map(), reversals: [], reversalGeometry: [], absorption: null, absorptionGeometry: [], symbol: 'AAPL', trades: [], bars: [], lastPriceTrade: null, quote: {}, history: [], status: {},
    defaults: null, settings: null, ws: null, reconnectTimer: null, reconnectDelay: 500,
    tapePool: [], dropped: 0, dirtyChart: true, dirtyDayContext: true, dirtyTape: true, dayMapCorner: 0,
    dayMapView: 'daily', dailyMap: { status: 'loading', bars: [], message: '' },
    navSymbols: [], navIndex: -1, lastMetricUpdate: 0,
    prefixBase: { volume: 0, buyer: 0, seller: 0, prints: 0 }, midpoints: [],
    serverClockUS: 0, serverClockAt: 0, replay: null, replayConfig: null, pendingReplayReset: false,
    externalTargetUS: 0, reportedAudioReady: null, reportedAudioAt: 0,
    minuteBars: [], dailyBars: [], marketChartView: 'minute', dailyHistorySymbol: '', dailyHistoryPending: false, dailyHistoryRequest: null, dailyHistoryRetryAt: 0, dirtyDailyChart: true,
    replayChartEndUS: 0, replayChartKey: '', dirtyReplayChart: true, marketChartEnabled: false, xtraEnabled: false,
    rvolWarmup: { symbol: '', ready: false, pending: false, attempt: 0, token: 0, timer: null, controller: null },
    tickScale: null, minuteScale: null, renderNowMS: null, renderInitialized: false, tradingPosition: null,
    rewindConfig: null, rewindPaneAvailable: false,
    rewind: {
      active: false, playing: false, buffer: null, source: null, targetSeq: 0, targetUS: 0,
      playbackEndUS: 0, holdForLiveClick: false, completed: false,
      speed: 0.25, tickSize: 1, bars: [], scale: null, dirty: false, notice: '',
      lastInteractionMS: 0, lastFrameMS: 0, token: 0, pressurePanel: null, pressureSource: null
    }
  };
  // The live and replay panes read every panel through this source. Live Rewind
  // adds a second source over the same aggregation code, never a second copy.
  const liveSource = createStreamSource(state);
  const expectedMove = new ExpectedMoveSource(() => {state.dirtyReplayChart=true;});
  let showOpening = true;
  try {showOpening = localStorage.getItem('tape.showOpeningMove') !== 'false';} catch {}
  const moveDayET = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'});
  let moveMinute, moveDate = '';
  const openingButton = $('expectedMoveButton');
  function syncOpeningButton() {
    openingButton.setAttribute('aria-pressed', String(showOpening));
    openingButton.classList.toggle('active', showOpening);
    $('openingMoveLegend').hidden = !showOpening;
  }
  syncOpeningButton();
  openingButton.addEventListener('click', () => {
    showOpening = !showOpening; try { localStorage.setItem('tape.showOpeningMove',String(showOpening)); } catch {}
    syncOpeningButton();state.dirtyReplayChart = true;
  });
  const momentumModel = new MomentumContextModel();
  const momentumView = new MomentumContextView($('momentumContext'), $('momentumDialog'));
  state.alertContext = null;
  const autoTrendlines = new AutoTrendlinesController({
    button: $('trendlinesButton'),
    redraw: () => { state.dirtyReplayChart = true; }
  });
  window.__tapeReadingAutoTrendlines = () => autoTrendlines.debug();
  const gexHistory = new GEXHistoryDialog({context:()=>({
    symbol:state.symbol,generation:state.streamGeneration||0,mode:state.status.mode,status:state.status,
    clockUS:serverNowUS(performance.now()),enabled:!state.pendingReplayReset&&!state.rewind.active,
    identity:`${state.replay?.generation||0}|${state.status.epoch||0}`
  })});
  $('gexOverlayHistory').addEventListener('click',()=>gexHistory.open(state.settings?.gexOverlayMaxDTE||120));
  const gexOverlay = new GEXOverlayController({ changed: () => {
    state.dirtyReplayChart = true;
    if (!gexOverlay.view?.usable || gexOverlay.result !== gexDrawnResult) {
      elements.replayChart.title = '';
      gexOverlayGeometry = null;
    }
  } });
  const gexbot = new GexbotContext.Controller('/api/panel-data/gexbot',()=>{state.dirtyReplayChart=true;});
  let gexbotView=GexbotContext.model(null),gexbotGeometry=[];
  $('gexbotButton').onclick=()=>{state.settings.showGexbotContext=!state.settings.showGexbotContext;saveSettings();state.dirtyReplayChart=true;};
  $('gexbotScope').onchange=()=>{state.settings.gexbotScope=$('gexbotScope').value;saveSettings();state.dirtyReplayChart=true;};
  window.__tapeReadingGexbot=()=>({view:gexbotView,geometry:gexbotGeometry,reply:gexbot.reply});
  window.addEventListener('pagehide',()=>gexbot.reset());
  let gexOverlayGeometry = null, minuteHoverPoint = null, gexDrawnResult = null;
  let fiveMinuteBoxes = [], highlightedBox = null;
  window.addEventListener('pagehide', () => { gexOverlay.reset(); gexOverlayGeometry = null; });
  window.__tapeReadingGEXOverlay = () => ({ ...gexOverlay.debug(),
    enabled: state.settings?.showGEXOverlay === true, status: gexOverlay.view?.status,
    result: gexOverlay.result, geometry: gexOverlayGeometry });
  const chartHistory = new ChartHistoryLoader({ apply: (payload) => {
    const boundary = Math.min(Number(payload.through_us), serverNowUS(performance.now()));
    state.minuteBars = mergeChartHistory(state.minuteBars, payload.bars, boundary);
    autoTrendlines.invalidate();
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
  } });
  // The strip reads cached history even when the market chart is hidden. GET
  // never starts a provider download; POST remains owned by chart hydration.
  const momentumHistory = new ChartHistoryLoader({
    fetcher: (url, options) => fetch(url, { ...options, method: 'GET' }),
    apply: payload => {
      const boundary = Math.min(Number(payload.through_us), Math.floor(serverNowUS(performance.now()) / 6e7) * 6e7);
      state.minuteBars = mergeChartHistory(state.minuteBars, payload.bars, boundary);
      state.dirtyReplayChart = true; state.dirtyDayContext = true;
    }
  });
  const joinedMinute = new JoinedMinuteLoader((bar, throughMS) => {
    if (!mergeJoinedMinute(state.minuteBars, state.trades, bar, throughMS)) return false;
    autoTrendlines.invalidate();
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
    return true;
  });
  window.addEventListener('pagehide', () => { chartHistory.reset(); momentumHistory.reset(); joinedMinute.reset(); });
  const dailyMapHistory = new DailyMapHistory({ apply: (result) => {
    state.dailyMap = result;
    state.dirtyDayContext = true;
  } });
  window.addEventListener('pagehide', () => dailyMapHistory.reset());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { chartHistory.reset(); momentumHistory.reset(); gexOverlay.reset(); gexOverlayGeometry = null; }
    else state.dirtyReplayChart = true;
  });
  const DAY_MAP_CORNERS = ['', 'day-map-lower-left', 'day-map-lower-right', 'day-map-upper-right'];
  const DAY_MAP_CORNER_NAMES = ['upper-left', 'lower-left', 'lower-right', 'upper-right'];

  // Rewind owns an explicit Tape Pressure instance. It never clones or follows
  // the replaceable live analytics slot.
  const rewindRollingPanel = document.createElement('section');
  rewindRollingPanel.id = 'rewindRollingPanel';
  rewindRollingPanel.setAttribute('aria-label', 'Rewound tape pressure by horizon');
  elements.rewindPanel.append(rewindRollingPanel);
  let panelHost = null, lowerPanelHost = null, lowerTickVisible = false;
  function panelEvent(event) { panelHost?.event(event); lowerPanelHost?.event(event); }

  class TapeAudio {
    constructor() {
      this.context = null;
      this.node = null;
      this.gain = null;
      this.tapeRateGain = null;
      this.reversalOutput = null;
      this.imbalanceOutput = null;
      this.ready = false;
      this.enabled = true;
      this.starting = false;
      this.currentTapeRate = 0;
    }

    async start() {
      if (this.ready || this.starting) return;
      this.starting = true;
      try {
        this.context = new AudioContext({ latencyHint: 'interactive' });
        const [phoneBuffer] = await Promise.all([
          loadImbalancePhone(this.context).catch(error => { console.warn('Telephone ring:', error); return null; }),
          this.context.audioWorklet.addModule('/audio-worklet.js')
        ]);
        this.phoneBuffer = phoneBuffer;
        this.node = new AudioWorkletNode(this.context, 'tape-mixer', {
          numberOfInputs: 0,
          numberOfOutputs: 2,
          outputChannelCount: [2, 2]
        });
        this.gain = this.context.createGain();
        this.tapeRateGain = this.context.createGain();
        this.node.connect(this.gain, 0, 0).connect(this.context.destination);
        this.node.connect(this.tapeRateGain, 1, 0).connect(this.context.destination);
        await this.context.resume();
        this.ready = true;
        this.sync();
      } catch (error) {
        console.error('audio mixer:', error);
        this.enabled = false;
      } finally {
        this.starting = false;
        updateSoundButton();
      }
    }

    setEnabled(value) {
      this.enabled = Boolean(value);
      if (state.settings) state.settings.audio.enabled = this.enabled;
      this.sync();
      saveSettings();
      updateSoundButton();
    }

    // Disconnect an old branch so scheduled or decaying alerts cannot return
    // when the trader quickly switches the indicator back on.
    indicatorOutput(current, enabled) {
      if (!enabled) {
        current?.disconnect();
        return null;
      }
      if (current) return current;
      const output = this.context.createGain();
      output.connect(this.gain);
      return output;
    }

    sync() {
      if (!state.settings || !this.ready) return;
      this.reversalOutput = this.indicatorOutput(this.reversalOutput, state.settings.showReversals);
      this.imbalanceOutput = this.indicatorOutput(this.imbalanceOutput, state.settings.showImbalanceWicks);
      const config = state.settings.audio;
      this.node.port.postMessage({ type: 'config', config: {
        buyPitchHz: config.buyPitchHz,
        sellPitchHz: config.sellPitchHz,
        durationMS: config.durationMS,
        minimumGain: config.minimumGain,
        largeSize: config.largeSize,
        largeBoost: config.largeBoost,
        maxVoices: config.maxVoices
      }});
      const value = this.enabled ? config.masterVolume : 0;
      this.gain.gain.setTargetAtTime(value, this.context.currentTime, 0.012);
      const tapeRateValue = this.enabled && config.tapeRateEnabled ? config.tapeRateVolume : 0;
      this.tapeRateGain.gain.setTargetAtTime(tapeRateValue, this.context.currentTime, 0.025);
      this.node.port.postMessage({ type: 'tape-rate-active', active: tapeRateValue > 0 });
      this.node.port.postMessage({ type: 'tape-rate', rate: this.currentTapeRate });
    }

    setTapeRate(rate) {
      this.currentTapeRate = Math.max(0, Number(rate) || 0);
      if (this.ready) this.node.port.postMessage({ type: 'tape-rate', rate: this.currentTapeRate });
    }

    push(trades) {
      if (!this.ready || !this.enabled || !trades.length) return;
      const base = trades[0].r || 0;
      const events = trades.map((trade) => ({
        side: trade.d,
        size: trade.z,
        delayMS: base ? Math.max(0, Math.min(80, (trade.r - base) / 1000)) : 0
      }));
      this.node.port.postMessage({ type: 'ticks', events });
      trades.forEach((trade, index) => { if (trade.reversal || trade.imbalance) ringTradeAlerts(this, trade, events[index].delayMS); });
    }
  }

  const audio = new TapeAudio();
  const plan=installPlan(state,audio,lastPriceEligible);
  const context = elements.chart.getContext('2d', { alpha: false, desynchronized: true });
  const replayContext = elements.replayChart.getContext('2d', { alpha: false, desynchronized: true });
  const dayContext = elements.dayContextCanvas.getContext('2d', { alpha: false, desynchronized: true });
  const dailyContext = elements.dailyChart.getContext('2d', { alpha: false, desynchronized: true });
  const drawingCanvases = [elements.chart, elements.replayChart, elements.dailyChart, elements.rewindCanvas];
  const chartCrosshairs = new Map(drawingCanvases.map(canvas => [canvas, createChartCrosshair(canvas, formatPrice)]));
  const chartTools = createChartTools(elements.workspace, drawingCanvases, loadDrawingADR20);
  let drawingADRKey = '', drawingADRRequest = null;

  async function getCompletedDailyBars({ symbol, beforeSessionDateET, limit, signal }) {
    const query = new URLSearchParams({ symbol, before: beforeSessionDateET, limit: String(limit) });
    const response = await fetch(`/api/panel-data/daily-bars?${query}`, { signal });
    if (!response.ok) throw new Error((await response.text()).trim() || 'daily history unavailable');
    return response.json();
  }

  function loadDrawingADR20() {
    const symbol = state.symbol;
    const before = marketParts(serverNowUS(performance.now()))?.sessionDateET;
    if (!before) return Promise.resolve({ status: 'unavailable' });
    const key = [symbol, before, state.status.mode, state.replayConfig?.source, state.replayConfig?.provider].join('|');
    if (drawingADRRequest && key === drawingADRKey) return drawingADRRequest;
    drawingADRKey = key;
    const request = getCompletedDailyBars({ symbol, beforeSessionDateET: before, limit: 20 })
      .then(history => history.symbol === symbol && history.status !== 'unavailable'
        ? calculateADR(history.bars, 20, before) : { status: 'unavailable' })
      .catch(() => ({ status: 'unavailable' }))
      .then(result => {
        // A later drawing can retry incomplete history. An older request must
        // never evict a newer symbol's baseline.
        if (result.status !== 'ready' && drawingADRRequest === request) drawingADRRequest = null;
        return result;
      });
    drawingADRRequest = request;
    return request;
  }

  function updateChartGeometry(canvas, geometry) {
    chartCrosshairs.get(canvas).update(geometry);
    const identity = [state.symbol, state.status.mode];
    if (geometry?.period === 'tick') identity.push(state.streamGeneration, geometry.tickSize);
    chartTools.update(canvas, geometry, identity.join('|'));
  }
  function clearCrosshairs() {
    for (const [canvas, crosshair] of chartCrosshairs) {
      crosshair.clear();
      chartTools.update(canvas, null, '');
    }
  }

  function serverDefaults(display, audioConfig) {
    return {
      tickSize: Number(display.tick_size) || 1,
      customTicks: Number(display.tick_size) || 1,
      visibleBars: Number(display.visible_bars) || 360,
      tapeRows: Number(display.tape_rows) || 90,
      showSize: display.show_size !== false,
      showChart: display.show_chart !== false,
      showTape: display.show_tape !== false,
      showAbsorption: true,
      showFiveMinuteBoxes: true,
      showReversals: true,
      showImbalanceWicks: true,
      showMinuteVolume: true,
      showBarRVOL: false,
      showGEXOverlay: false,
      showGexbotContext: true,
      gexbotScope: "both",
      gexOverlayMaxDTE: 120,
      showDailyExtension: true,
      audio: {
        profileVersion: SOUND_PROFILE_VERSION,
        enabled: audioConfig.enabled !== false,
        masterVolume: Number(audioConfig.master_volume) || 0.45,
        tapeRateEnabled: audioConfig.tape_rate_enabled !== false,
        tapeRateVolume: Number.isFinite(Number(audioConfig.tape_rate_volume)) ? Number(audioConfig.tape_rate_volume) : 0.35,
        minimumGain: Number(audioConfig.minimum_gain) || 0.65,
        buyPitchHz: Number(audioConfig.buy_pitch_hz) || 660,
        sellPitchHz: Number(audioConfig.sell_pitch_hz) || 490,
        durationMS: Number(audioConfig.duration_ms) || 110,
        largeSize: Number(audioConfig.large_size) || 1000,
        largeBoost: Number(audioConfig.large_boost) || 1.8,
        maxVoices: Number(audioConfig.max_voices) || 192
      },
      panels: { lowerDefaultId: DEFAULT_LOWER_PANEL, slots: { primaryAnalytics: { activePanelId: 'adr-rth-extension' }, lowerAnalytics: { activePanelId: DEFAULT_LOWER_PANEL } }, settings: { 'adr-rth-extension': { lookbackSessions: 20, directionMode: 'low' } } }
    };
  }

  function mergeSettings(defaults, saved) {
    if (!saved || typeof saved !== 'object') return structuredClone(defaults);
    const result = {
      ...defaults, ...saved, audio: { ...defaults.audio, ...(saved.audio || {}) },
      panels: {
        slots: { primaryAnalytics: { ...defaults.panels.slots.primaryAnalytics, ...(saved.panels?.slots?.primaryAnalytics || {}) } },
        settings: { ...defaults.panels.settings, ...(saved.panels?.settings || {}) }
      }
    };
    lowerPanelSettings(result.panels, saved.panels);
    if ((Number(result.audio.profileVersion) || 1) < SOUND_PROFILE_VERSION) {
      for (const [key, legacyValue] of Object.entries(LEGACY_SOUND_DEFAULTS)) {
        if (Number(result.audio[key]) === legacyValue) result.audio[key] = defaults.audio[key];
      }
    }
    result.audio.profileVersion = SOUND_PROFILE_VERSION;
    result.showAbsorption = result.showAbsorption !== false;
    result.showFiveMinuteBoxes = result.showFiveMinuteBoxes !== false;
    result.showReversals = result.showReversals !== false;
    result.showImbalanceWicks = result.showImbalanceWicks !== false;
    result.showMinuteVolume = result.showMinuteVolume !== false;
    result.showBarRVOL = (saved.showBarRVOL ?? saved.showCumulativeRVOL) === true;
    delete result.showCumulativeRVOL;
    result.showGEXOverlay = result.showGEXOverlay === true;
    result.showGexbotContext = result.showGexbotContext !== false;
    result.gexbotScope = Object.hasOwn(GexbotContext.scopes,result.gexbotScope) ? result.gexbotScope : "both";
    result.gexOverlayMaxDTE = [30, 60, 120].includes(result.gexOverlayMaxDTE) ? result.gexOverlayMaxDTE : 120;
    result.showDailyExtension = result.showDailyExtension !== false;
    result.tickSize = clampInt(result.tickSize, 1, 100000, defaults.tickSize);
    result.customTicks = clampInt(result.customTicks, 1, 100000, result.tickSize);
    result.visibleBars = clampInt(result.visibleBars, 20, 4000, defaults.visibleBars);
    result.tapeRows = clampInt(result.tapeRows, 10, 300, defaults.tapeRows);
    result.audio.masterVolume = clampNumber(result.audio.masterVolume, 0, 2, defaults.audio.masterVolume);
    result.audio.tapeRateEnabled = result.audio.tapeRateEnabled !== false;
    result.audio.tapeRateVolume = clampNumber(result.audio.tapeRateVolume, 0, 1, defaults.audio.tapeRateVolume);
    result.audio.minimumGain = clampNumber(result.audio.minimumGain, 0.1, 1.5, defaults.audio.minimumGain);
    result.audio.buyPitchHz = clampNumber(result.audio.buyPitchHz, 300, 1800, defaults.audio.buyPitchHz);
    result.audio.sellPitchHz = clampNumber(result.audio.sellPitchHz, 100, 900, defaults.audio.sellPitchHz);
    result.audio.durationMS = clampNumber(result.audio.durationMS, 10, 140, defaults.audio.durationMS);
    result.audio.largeSize = clampNumber(result.audio.largeSize, 1, 100000, defaults.audio.largeSize);
    result.audio.largeBoost = clampNumber(result.audio.largeBoost, 1, 4, defaults.audio.largeBoost);
    result.audio.maxVoices = clampInt(result.audio.maxVoices, 8, 512, defaults.audio.maxVoices);
    if (!['tape-pressure', 'adr-rth-extension', 'blank'].includes(result.panels.slots.primaryAnalytics.activePanelId)) result.panels.slots.primaryAnalytics.activePanelId = 'adr-rth-extension';
    const adrMode = String(result.panels.settings['adr-rth-extension']?.directionMode || 'low').toLowerCase();
    // AUTO was the former default. Migrate that inherited value to the new,
    // deterministic FROM LOW default on the next settings load.
    result.panels.settings['adr-rth-extension'] = { lookbackSessions: clampInt(result.panels.settings['adr-rth-extension']?.lookbackSessions, 5, 60, 20), directionMode: adrMode === 'high' ? 'high' : 'low', showOptionsContext: result.panels.settings['adr-rth-extension']?.showOptionsContext !== false };
    return result;
  }

  function readSavedSettings() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (_) { return null; }
  }

  function saveSettings() {
    if (!state.settings) return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
    state.dirtyChart = true;
  }

  function clampInt(value, minimum, maximum, fallback) {
    const number = Math.round(Number(value));
    return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
  }

  function clampNumber(value, minimum, maximum, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? Math.max(minimum, Math.min(maximum, number)) : fallback;
  }

  function connect() {
    clearTimeout(state.reconnectTimer);
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(`${scheme}://${location.host}/ws`);
    state.ws = socket;
    setConnection({ state: 'connecting', connected: false });
    socket.onopen = () => {
      state.reconnectDelay = 500;
      setConnection({ state: 'stream', connected: true });
    };
    socket.onmessage = (event) => {
      let message;
      try { message = JSON.parse(event.data); } catch (_) { return; }
      handleMessage(message);
    };
    socket.onclose = () => {
      plan.hide();
      if (state.ws !== socket) return;
      setConnection({ state: 'reconnecting', connected: false });
      state.reconnectTimer = setTimeout(connect, state.reconnectDelay);
      state.reconnectDelay = Math.min(8000, state.reconnectDelay * 1.7);
    };
    socket.onerror = () => socket.close();
  }

  function handleMessage(message) {
    if (message.type === 'snapshot' && message.snapshot) {
      syncServerClock(message.server_time_ms);
      if (!state.defaults) {
        state.massiveOptionsEnabled = message.options_enabled === true;
        state.defaults = applyOptionsDefaults(serverDefaults(message.display || {}, message.audio || {}), state.massiveOptionsEnabled);
        state.settings = applyOptionsDefaults(mergeSettings(state.defaults, readSavedSettings()), state.massiveOptionsEnabled);
        audio.enabled = state.settings.audio.enabled;
        syncControlValues();
        applyLayout();
        panelHost = new PanelHost({
          root: elements.analyticsPanelRoot, picker: elements.analyticsPanelPicker,
          registry: [tapePressureManifest, {...adrRTHManifest, name:state.massiveOptionsEnabled?'ADR + OPTIONS VOL':'ADR + TAPE'}, blankPanelManifest], settings: state.settings.panels, saveSettings,
          capabilities: {
            streamSource: () => liveSource,
            formatters: () => ({ size: formatSize, signedPercent: formatSignedPercent, signed: formatSigned, rate: formatRate, tickChange: formatTickChange, relativePace: formatRelativePace, price: formatPrice }),
            getExpectedMove: () => expectedMove.value?.symbol === state.symbol ? expectedMove.value : null,
            currentSnapshot: () => ({ massiveOptionsEnabled:state.massiveOptionsEnabled, generation: state.streamGeneration || 0, symbol: state.symbol, mode: state.status?.mode || '', status: { ...state.status }, clockUS: serverNowUS(performance.now()), quote: { ...state.quote }, trades: state.trades.slice() }),
            getOptionsSnapshot: async ({ symbol, signal, afterMS }) => {
              const query = new URLSearchParams({symbol});
              if (Number.isSafeInteger(afterMS) && afterMS >= 0) query.set('afterMS', String(afterMS));
              const response = await fetch(`/api/panel-data/options?${query}`, {signal});
              if (!response.ok) throw new Error('Options gateway unavailable');
              return response.json();
            },
            getCompletedDailyBars,
            getRTHSessionContext: async ({ symbol, sessionDateET, throughUS, signal }) => {
              const query = new URLSearchParams({ symbol, session: sessionDateET, through_us: String(Math.round(throughUS)) });
              const response = await fetch(`/api/panel-data/rth-context?${query}`, { signal });
              if (!response.ok) throw new Error((await response.text()).trim() || 'RTH context unavailable');
              return response.json();
            },
            // The host supplies the mounted panel's id and its declared defaults,
            // which shape what is written at every depth. Undeclared fields are
            // dropped and each panel's bounds are applied here, so a panel cannot
            // widen its own limits or write another panel's settings.
            savePanelSettings: (panelId, next, defaults) => {
              const merged = mergePanelSettings(defaults, next);
              if (panelId === 'estimated-gex') merged.maxDTE = [30,60,120].includes(merged.maxDTE) ? merged.maxDTE : 120;
              if (panelId === 'kronos-forecast') merged.horizon = [1, 3, 5, 10].includes(merged.horizon) ? merged.horizon : 5;
              if (panelId === 'adr-rth-extension') {
                merged.showOptionsContext = merged.showOptionsContext === true;
                merged.lookbackSessions = clampInt(merged.lookbackSessions, 5, 60, 20);
                merged.directionMode = ['auto', 'low', 'high'].includes(String(merged.directionMode || '').toLowerCase()) ? String(merged.directionMode).toLowerCase() : 'low';
              }
              state.settings.panels.settings[panelId] = merged;
              saveSettings();
            }
          }
        });
        panelHost.swap(state.settings.panels.slots.primaryAnalytics.activePanelId, false);
        lowerPanelHost = createLowerPanelHost({
          root: $('lowerPanelRoot'), picker: $('lowerPanelPicker'), settings: state.settings.panels,
          capabilities: { ...panelHost.capabilities, openGEXHistory: ({maxDTE}) => gexHistory.open(maxDTE), currentSnapshot: () => ({ symbol: state.symbol, generation: state.streamGeneration || 0, mode: state.status?.mode || '', status: { ...state.status }, clockUS: serverNowUS(performance.now()), spot: selectLastPrice(state.lastPriceTrade, state.quote)?.p }) }, saveSettings,
          tickVisible: (visible) => { lowerTickVisible = visible; $('lowerPanelSlot').classList.toggle('show-tick-chart', visible); state.dirtyChart = true; }
        });
        window.__tapeReadingPanels = {
          active: () => panelHost?.active?.id || null,
          socket: () => state.ws,
          symbol: () => state.symbol,
          debug: () => ({ ...(window.__tapePanelDebug || {}) }),
          swap: (id) => panelHost?.swap(id),
          event: (event) => panelHost?.event(event),
          injectError: () => panelHost?.active && panelHost.fail(panelHost.active.manifest, new Error('deliberate panel test error'), panelHost.active.generation)
        };
      }
      const snapshot = message.snapshot;
      state.imbalanceWicks.clear();
      for (const wick of snapshot.imbalances || []) rememberWick(state.imbalanceWicks, wick);
      state.reversals = snapshot.reversals || [];
      state.reversalGeometry = [];
      $('reversalStatus').textContent = snapshot.reversal_status || '';
      state.absorption = snapshot.absorption || null;
      state.absorptionGeometry = [];
      const generationChanged = state.streamGeneration !== (snapshot.generation || 0);
      state.streamGeneration = snapshot.generation || 0;
      const nextSymbol = snapshot.symbol || message.symbol;
      const symbolChanged = nextSymbol !== state.symbol;
      if (symbolChanged || generationChanged) clearCrosshairs();
      plan.hide();state.stopDrafts=null;state.symbol = nextSymbol;
      void updateCompanyName(nextSymbol);
      state.alertContext = message.alert_context || null;
      // A scale from the previous ticker makes the new chart appear to ease or
      // animate into place. Start the new ticker from its own range so its
      // first rendered frame is already final.
      if (symbolChanged) {
        state.tickScale = null;
        state.minuteScale = null;
        dailyMapHistory.reset();
        state.dailyMap = { status: 'loading', bars: [], message: '' };
        state.dayMapView = 'daily';
      }
      if (state.dailyHistorySymbol !== state.symbol) {
        state.dailyBars = [];
        state.dailyHistorySymbol = '';
        state.dailyHistoryRetryAt = 0;
        state.dailyHistoryRequest?.controller.abort(); state.dailyHistoryRequest = null;
        state.dirtyDailyChart = true;
        if (state.marketChartView === 'daily') void loadDailyHistory();
      }
      const snapshotTrades = Array.isArray(snapshot.trades) ? snapshot.trades : [];
      // A seek increments the store generation and publishes an empty replay
      // snapshot. Keep the last complete frame visible until the first batch
      // from the new position arrives, then swap atomically in the trades
      // handler. Painting this transient snapshot blanks every tape metric.
      const deferReplayReset = String(snapshot.status?.mode || '').toLowerCase() === 'replay'
        && !symbolChanged && snapshotTrades.length === 0 && state.trades.length > 0;
      if (deferReplayReset) {
        state.pendingReplayReset = true;
      } else {
        state.pendingReplayReset = false;
        state.trades = snapshotTrades;
        prepareTradeHistory();
      }
      // A replay seek clears the server store and emits an empty same-symbol
      // snapshot before delivery resumes. The replay API rebuilds the minute
      // chart through the seek position; do not let that snapshot race arrive
      // afterward and erase the loaded history.
      const preserveReplayChart = String(snapshot.status?.mode || '').toLowerCase() === 'replay'
        && !symbolChanged && state.minuteBars.length > 0;
      if (String(snapshot.status?.mode || '').toLowerCase() === 'replay' && generationChanged) {
        // A cue can replace a populated tape while paused. Discard the previous
        // chart immediately; its candles may belong to a later replay instant.
        rebuildMinuteBars(deferReplayReset ? [] : state.trades);
        state.replayChartEndUS = Number(message.server_time_ms) * 1000 || 0;
      } else if (!preserveReplayChart) rebuildMinuteBars(state.trades);
      if (!deferReplayReset) {
        observeReceiptClock(state.trades);
        state.quote = snapshot.quote || {};
      }
      state.history = snapshot.history || [];
      plan.reset();state.status = snapshot.status || {};
      if (state.status.mode === 'replay') syncServerClock(message.server_time_ms);
      state.marketChartEnabled = state.status.mode === 'replay' || message.market_chart === true;
      state.xtraEnabled = message.xtra === true;
      state.rewindConfig = message.rewind || state.rewindConfig;
      // Live Rewind is also useful while practicing a historical replay. The
      // pane slot is reserved from startup so entering a rewind never reflows.
      const feedMode = String(state.status.mode || '').toLowerCase();
      state.rewindPaneAvailable = Boolean(state.rewindConfig?.enabled)
        && (feedMode === 'live' || feedMode === 'demo' || feedMode === 'replay')
        && (feedMode === 'replay' || message.rewind_pane === true || message.market_chart === true);
      // A snapshot means the delivered sequence is starting over: on a symbol
      // switch, a reconnect, or a server restart. Rewind history cannot be
      // assumed to continue across any of those.
      returnToLive();
      if (rewindEnabled()) {
        discardRewindBuffer();
        feedRewindBuffer(state.trades);
      } else {
        releaseRewindBuffer();
      }
      state.replayConfig = message.replay_config || state.replayConfig;
      if (state.replayConfig) {
        elements.replayProvider.value = state.replayConfig.provider || 'all';
        elements.replaySource.value = state.replayConfig.source || 'live';
        elements.replaySpeed.value = String(state.replayConfig.speed || 1);
      }
      state.dropped = 0;
      elements.tickerInput.value = state.symbol;
      pushNavigation(state.symbol, state.navIndex < 0);
      updateHistory(state.history);
      rebuildBars();
      ensureTapePool();
      state.dirtyTape = true;
      setConnection(state.status);
      resetRVOLWarmup(message.server_time_ms);
      if (symbolChanged) selectDayMap('daily');
      ensureDailyMapHistory();
      chartHistory.reset(); momentumHistory.reset();
      const chartKey = `${state.symbol}|${state.replayConfig?.source || 'live'}|${state.replayConfig?.provider || 'all'}`;
      if (state.status.mode === 'replay' && (generationChanged || state.replayChartKey !== chartKey)) {
        state.replayChartKey = chartKey;
        queueMicrotask(() => refreshReplayRange(false));
      }
      updateQuoteText();
      panelEvent({ type: 'snapshot', snapshot: { symbol: state.symbol, mode: state.status?.mode || '', generation: snapshot.generation, clockUS: serverNowUS(performance.now()), quote: { ...state.quote }, trades: state.trades.slice() } });
      return;
    }
    if (message.type === 'trades' && message.symbol === state.symbol) {
      if (message.generation != null && message.generation !== state.streamGeneration) return;
      if (message.imbalance_warmup?.length) {
        for (const wick of message.imbalance_warmup) rememberWick(state.imbalanceWicks, wick);
        state.dirtyReplayChart = true;
      }
      if (message.reversal_warmup?.length) {
        // The first snapshot can arrive while a seek is still warming.
        // Historical markers are delivered separately from audible prints.
        const end = message.reversal_warmup.at(-1).time_us;
        state.reversals = message.reversal_warmup.concat(state.reversals.filter(a => a.time_us > end));
        state.dirtyReplayChart = true;
      }
      if (message.absorption && message.generation === state.streamGeneration) {
        state.absorption = message.absorption; state.dirtyReplayChart = true; state.dirtyChart = true;
      }
      const trades = Array.isArray(message.trades) ? message.trades : [];
      if (state.pendingReplayReset && trades.length) {
        state.pendingReplayReset = false;
        state.trades = [];
        state.bars = [];
        prepareTradeHistory();
        state.tickScale = null;
        state.dirtyChart = true;
        state.dirtyTape = true;
      }
      if (message.quote) {
        if (state.quote.day_volume !== message.quote.day_volume || state.quote.day_volume_ms !== message.quote.day_volume_ms) state.dirtyReplayChart = true;
        state.quote = message.quote;
        state.dirtyDayContext = true;
      }
      if (message.dropped) state.dropped += message.dropped;
      if (trades.length) {
        if(message.dropped)plan.reset();else plan.prints(trades);
        observeReceiptClock(trades);
        ingestTrades(trades);
      }
      updateQuoteText();
      panelEvent({ type: 'tradeBatch', symbol: state.symbol, trades, quote: message.quote || null, clockUS: serverNowUS(performance.now()) });
      return;
    }
    if (message.type === 'status') {
      if(!message.status?.connected)plan.reset();
      if (message.symbol === state.symbol && message.generation === state.streamGeneration && message.reversal_status) {
        $('reversalStatus').textContent = message.reversal_status;
      }
      if (message.symbol === state.symbol && message.generation === state.streamGeneration && message.absorption) {
        state.absorption = message.absorption; state.dirtyReplayChart = true; state.dirtyChart = true;
      }
      if (message.symbol === state.symbol) state.alertContext = message.alert_context || null;
      if (message.status) {
        const previousMode = state.status?.mode;
        const previousState = state.status?.state;
        const recovered = message.status.connected && (!state.status?.connected || message.status.epoch !== state.status?.epoch);
        // Paused replay heartbeats carry the exact position, which may lie
        // between prints. Freezing an extrapolated/last-print clock here would
        // leave options one sample behind after an exact cue.
        syncServerClock(message.server_time_ms);
        state.status = message.status;
        if (message.status.mode === 'replay' && state.replay) {
          state.replay = {
            ...state.replay,
            state: message.status.state,
            message: message.status.message || state.replay.message
          };
          updateReplayControls(state.replay);
        }
        setConnection(message.status);
        if (!message.status.connected || message.status.mode !== previousMode) joinedMinute.reset();
        if (recovered) { resetRVOLWarmup(message.server_time_ms); state.dailyHistoryRetryAt = 0; dailyMapHistory.reset(); }
        ensureRVOLWarmup();
        // Status heartbeats repeat an unchanged mode several times a minute.
        // The panel lifecycle already receives the authoritative clock through
        // the animation frame, which knows to freeze a paused replay, so a
        // heartbeat must not be reported to panels as a mode change.
        if(recovered)plan.reset();
        if (recovered || message.status.mode !== previousMode || message.status.state !== previousState) {
          panelEvent({ type: 'modeChanged', mode: message.status.mode, status: { ...message.status }, clockUS: serverNowUS(performance.now()) });
        }
      }
      if (message.history) {
        state.history = message.history;
        updateHistory(message.history);
      }
    }
  }

  function ingestTrades(trades) {
    for (const trade of trades) {
      if (trade.reversal) state.reversals.push(trade.reversal);
      if (trade.imbalance) rememberWick(state.imbalanceWicks, trade.imbalance);
      observePriceTrade(trade);
      appendTradePrefix(trade);
      state.trades.push(trade);
      addTradeToBars(trade);
      addTradeToMinuteBars(trade);
    }
    if (state.trades.length > MAX_LOCAL_TRADES + LOCAL_TRADE_PRUNE_CHUNK) {
      const removeCount = state.trades.length - MAX_LOCAL_TRADES;
      const lastRemoved = state.trades[removeCount - 1];
      state.prefixBase = prefixFromTrade(lastRemoved);
      state.trades.splice(0, removeCount);
      const firstSequence = state.trades[0]?.s || Infinity;
      const firstRetainedMidpoint = lowerBound(state.midpoints, firstSequence, (trade) => Number(trade.s) || 0);
      if (firstRetainedMidpoint > 0) state.midpoints.splice(0, firstRetainedMidpoint);
    }
    audio.push(trades);
    // Read-only mirror of events that have already been delivered. The rewind
    // pane never feeds the audio worklet.
    feedRewindBuffer(trades);
    state.dirtyChart = true;
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
    state.dirtyTape = true;
  }

  function observePriceTrade(trade) {
    if (lastPriceEligible(trade) && (!state.lastPriceTrade || Number(trade.t) >= Number(state.lastPriceTrade.t))) state.lastPriceTrade = trade;
  }
  function prepareTradeHistory() {
    state.lastPriceTrade = null;
    state.prefixBase = { volume: 0, buyer: 0, seller: 0, prints: 0 };
    state.midpoints = [];
    let volumeTotal = 0;
    let buyerTotal = 0;
    let sellerTotal = 0;
    let printTotal = 0;
    for (const trade of state.trades) {
      observePriceTrade(trade);
      const volume = volumeEligible(trade) ? Math.max(0, Number(trade.z) || 0) : 0;
      volumeTotal += volume;
      if (trade.d > 0) buyerTotal += volume;
      if (trade.d < 0) sellerTotal += volume;
      printTotal++;
      trade._volume = volumeTotal;
      trade._buyer = buyerTotal;
      trade._seller = sellerTotal;
      trade._prints = printTotal;
      addMidpoint(trade);
    }
  }

  function appendTradePrefix(trade) {
    const previousTrade = state.trades[state.trades.length - 1];
    const volume = volumeEligible(trade) ? Math.max(0, Number(trade.z) || 0) : 0;
    trade._volume = (previousTrade ? Number(previousTrade._volume) || 0 : state.prefixBase.volume) + volume;
    trade._buyer = (previousTrade ? Number(previousTrade._buyer) || 0 : state.prefixBase.buyer) + (trade.d > 0 ? volume : 0);
    trade._seller = (previousTrade ? Number(previousTrade._seller) || 0 : state.prefixBase.seller) + (trade.d < 0 ? volume : 0);
    trade._prints = (previousTrade ? Number(previousTrade._prints) || 0 : state.prefixBase.prints) + 1;
    addMidpoint(trade);
  }

  function addMidpoint(trade) {
    const bid = Number(trade.b);
    const ask = Number(trade.a);
    if (bid > 0 && ask >= bid) {
      state.midpoints.push(trade);
    }
  }

  function syncServerClock(serverTimeMS) {
    const milliseconds = Number(serverTimeMS);
    if (!Number.isFinite(milliseconds) || milliseconds <= 0) return;
    state.serverClockUS = milliseconds * 1000;
    state.serverClockAt = performance.now();
  }

  function observeReceiptClock(trades) {
    let latest = 0;
    for (const trade of trades) latest = Math.max(latest, Number(trade.r) || 0);
    if (!latest) return;
    if (String(state.status?.mode || '').toLowerCase() === 'replay') {
      state.serverClockUS = latest;
      state.serverClockAt = performance.now();
      return;
    }
    const estimated = serverNowUS(performance.now());
    if (!estimated || latest > estimated) {
      state.serverClockUS = latest;
      state.serverClockAt = performance.now();
    }
  }

  function serverNowUS(now) {
    if (Number.isFinite(state.renderNowMS)) return state.serverClockUS;
    if (state.status?.mode === 'replay' && state.status?.state === 'paused') return state.serverClockUS;
    if (state.serverClockUS > 0) return state.serverClockUS + Math.max(0, now - state.serverClockAt) * 1000;
    return Number(state.trades[state.trades.length - 1]?.r) || 0;
  }

  function visualNowMS() {
    return Number.isFinite(state.renderNowMS) ? state.renderNowMS : performance.now();
  }

  function rebuildBars() {
    state.bars = [];
    if (!state.settings) return;
    for (const trade of state.trades) addTradeToBars(trade);
    state.dirtyChart = true;
    state.dirtyTape = true;
  }

  function addTradeToBars(trade) {
    const tickSize = state.settings ? state.settings.tickSize : 1;
    const before = state.bars.length;
    appendTickBar(state.bars, trade, tickSize);
    if (state.bars.length !== before) {
      const maxBars = Math.max(10000, (state.settings?.visibleBars || 360) * 3);
      if (state.bars.length > maxBars) state.bars.splice(0, state.bars.length - maxBars);
    }
  }

  function rebuildMinuteBars(trades) {
    state.minuteBars = [];
    for (const trade of trades) addTradeToMinuteBars(trade);
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
  }

  function addTradeToMinuteBars(trade) {
    const updated = appendMinuteBar(state.minuteBars, trade, 5001);
    if (updated && updated !== state.minuteBars[state.minuteBars.length - 1]) autoTrendlines.invalidate();
  }

  function replaceReplayMinuteBars(rawBars, chartEndUS) {
    const loaded = (Array.isArray(rawBars) ? rawBars : []).map((bar) => ({
      timeUS: Number(bar.time_us), open: Number(bar.open), high: Number(bar.high), low: Number(bar.low),
      close: Number(bar.close), volume: Number(bar.volume) || 0, dollarVolume: Number(bar.dollar_volume) || 0
    })).filter((bar) => bar.timeUS > 0 && bar.close > 0);
    state.minuteBars = loaded.slice(-5001);
    chartHistory.reset();
    state.replayChartEndUS = Number(chartEndUS) || 0;
    // Preserve prints that arrived while an ordinary chart-history request was
    // in flight. During a replay rewind these are prints from the old future
    // position, so merging them would leave candles visible past the new clock.
    if (!state.pendingReplayReset) {
      for (const trade of state.trades) {
        if ((Number(trade.t) * 1000 || 0) > state.replayChartEndUS) addTradeToMinuteBars(trade);
      }
    }
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
  }

  function resetRVOLWarmup(atMS) {
    joinedMinute.reset();
    const status = state.status;
    if (status?.mode === 'live' && status.provider === 'massive' && status.connected &&
        status.state === 'realtime' && Number.isSafeInteger(atMS) && atMS > 0) {
      const session = EquitySession.marketSessionAt(atMS);
      if (session.open && atMS >= session.regularStartMS && atMS < session.regularEndMS) {
        joinedMinute.start(state.symbol, atMS);
      }
    }
    const warmup = state.rvolWarmup;
    clearTimeout(warmup.timer);
    warmup.timer = null;
    warmup.controller?.abort();
    warmup.symbol = state.symbol;
    warmup.ready = false;
    warmup.pending = false;
    warmup.attempt = 0;
    warmup.token++;
    ensureRVOLWarmup();
  }

  function ensureRVOLWarmup() {
    const warmup = state.rvolWarmup;
    if (String(state.status?.mode || '').toLowerCase() !== 'live' || warmup.ready || warmup.pending || warmup.timer || warmup.symbol !== state.symbol) return;
    void loadRVOLWarmup(warmup.token, state.symbol);
  }

  async function loadRVOLWarmup(token, symbol) {
    const warmup = state.rvolWarmup;
    if (token !== warmup.token || symbol !== state.symbol) return;
    warmup.pending = true;
    const controller = new AbortController();
    warmup.controller = controller;
    try {
      const response = await fetch(`/api/rvol-history?symbol=${encodeURIComponent(symbol)}`, { signal: controller.signal });
      if (!response.ok) throw new Error(await response.text());
      const payload = await response.json();
      if (token !== warmup.token || symbol !== state.symbol) return;
      mergeRVOLWarmupBars(payload.bars, payload.through_us);
      warmup.ready = true;
      warmup.attempt = 0;
      clearTimeout(warmup.timer);
      warmup.timer = null;
    } catch (error) {
      if (error?.name === 'AbortError' || token !== warmup.token || symbol !== state.symbol) return;
      warmup.attempt++;
      const delay = Math.min(15000, 1000 * (2 ** Math.min(4, warmup.attempt)));
      clearTimeout(warmup.timer);
      warmup.timer = setTimeout(() => {
        warmup.timer = null;
        ensureRVOLWarmup();
      }, delay);
    } finally {
      if (token === warmup.token) {
        warmup.pending = false;
        warmup.controller = null;
      }
    }
  }

  function mergeRVOLWarmupBars(rawBars, throughUS) {
    const boundary = Number(throughUS) || 0;
    if (boundary <= 0) return;
    const merged = new Map();
    for (const raw of Array.isArray(rawBars) ? rawBars : []) {
      const bar = {
        timeUS: Number(raw.time_us), open: Number(raw.open), high: Number(raw.high), low: Number(raw.low),
        close: Number(raw.close), volume: Number(raw.volume) || 0, dollarVolume: Number(raw.dollar_volume) || 0
      };
      if (bar.timeUS > 0 && bar.timeUS < boundary && bar.close > 0) merged.set(bar.timeUS, bar);
    }
    // The IBKR bars are authoritative for completed minutes. Keep only local
    // receipt-time candles at and after the request boundary, including the
    // forming candle and anything that arrived while the request was in flight.
    for (const bar of state.minuteBars) {
      if (Number(bar.timeUS) >= boundary) merged.set(Number(bar.timeUS), bar);
    }
    // Keep previously loaded older background context across RVOL refreshes.
    const firstWarmup = Math.min(...merged.keys());
    for (const bar of state.minuteBars) {
      if (bar.timeUS < firstWarmup) merged.set(bar.timeUS, bar);
    }
    const historyLimit = 5001;
    state.minuteBars = [...merged.values()].sort((left, right) => left.timeUS - right.timeUS).slice(-historyLimit);
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
  }

  async function loadDailyHistory() {
    const symbol = state.symbol;
    if (state.dailyHistoryRequest?.symbol === symbol || state.dailyHistorySymbol === symbol || performance.now() < state.dailyHistoryRetryAt) return;
    state.dailyHistoryRequest?.controller.abort();
    const request = { symbol, controller: new AbortController() };
    state.dailyHistoryRequest = request;
    state.dailyHistoryPending = true;
    elements.dailyChartEmpty.hidden = false;
    elements.dailyChartEmpty.textContent = 'LOADING 90 DAILY BARS…';
    try {
      const response = await fetch(`/api/daily-history?symbol=${encodeURIComponent(symbol)}`, { signal: request.controller.signal });
      if (!response.ok) throw new Error((await response.text()).trim());
      const payload = await response.json();
      if (state.dailyHistoryRequest !== request || symbol !== state.symbol) return;
      if (payload.symbol !== symbol) throw new Error('Daily history symbol mismatch');
      state.dailyBars = (Array.isArray(payload.bars) ? payload.bars : []).map((bar) => ({
        timeUS: Number(bar.time_us), open: Number(bar.open), high: Number(bar.high), low: Number(bar.low),
        close: Number(bar.close), volume: Number(bar.volume) || 0
      })).filter((bar) => bar.timeUS > 0 && bar.close > 0).slice(-90);
      state.dailyHistorySymbol = state.dailyBars.length ? symbol : '';
      state.dailyHistoryRetryAt = performance.now() + 5000;
      elements.dailyChartEmpty.textContent = state.dailyBars.length ? '' : 'DAILY HISTORY PENDING · RETRYING';
      elements.dailyChartEmpty.hidden = state.dailyBars.length > 0;
      state.dirtyDailyChart = true;
    } catch (error) {
      if (state.dailyHistoryRequest !== request || symbol !== state.symbol || error.name === 'AbortError') return;
      state.dailyHistoryRetryAt = performance.now() + 5000;
      elements.dailyChartEmpty.textContent = 'DAILY HISTORY UNAVAILABLE · RETRYING';
      elements.dailyChartEmpty.hidden = false;
    } finally {
      if (state.dailyHistoryRequest === request) { state.dailyHistoryPending = false; state.dailyHistoryRequest = null; }
    }
  }

  function selectMarketChart(view) {
    for (const canvas of [elements.replayChart, elements.dailyChart]) updateChartGeometry(canvas, null);
    state.marketChartView = view === 'daily' ? 'daily' : 'minute';
    const daily = state.marketChartView === 'daily';
    $('trendlinesButton').hidden = daily;
    elements.replayChart.hidden = daily;
    elements.dailyChart.hidden = !daily;
    elements.dayContext.hidden = daily;
    elements.replayChartEmpty.hidden = daily || state.minuteBars.length > 0;
    elements.dailyChartEmpty.hidden = !daily || state.dailyBars.length > 0;
    elements.minuteChartTab.classList.toggle('active', !daily);
    elements.dailyChartTab.classList.toggle('active', daily);
    elements.minuteChartTab.setAttribute('aria-pressed', String(!daily));
    elements.dailyChartTab.setAttribute('aria-pressed', String(daily));
    document.querySelector('.legend-vwap').hidden = daily;
    document.querySelector('.legend-volume').hidden = !daily;
    syncStudyControls();
    if (daily) {
      state.dirtyDailyChart = true;
      void loadDailyHistory();
    } else {
      state.dirtyReplayChart = true;
      state.dirtyDayContext = true;
    }
  }

  function ensureTapePool() {
    if (!state.settings) return;
    const count = state.settings.tapeRows;
    if (state.tapePool.length === count) return;
    elements.tapeRows.replaceChildren();
    state.tapePool = [];
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i++) {
      const row = document.createElement('div');
      row.className = 'tape-row mid';
      const price = document.createElement('span');
      const size = document.createElement('span');
      row.append(price, size);
      row.hidden = true;
      state.tapePool.push({ row, price, size });
      fragment.append(row);
    }
    elements.tapeRows.append(fragment);
    state.dirtyTape = true;
  }

  function renderTape() {
    const newest = state.trades.length - 1;
    for (let i = 0; i < state.tapePool.length; i++) {
      const cell = state.tapePool[i];
      const trade = state.trades[newest - i];
      if (!trade) {
        cell.row.hidden = true;
        continue;
      }
      cell.row.hidden = false;
      cell.row.className = `tape-row ${trade.c || 'mid'}${priceEligible(trade) ? '' : ' price-excluded'}`;
      cell.row.title = priceEligible(trade) ? 'Candle price eligible' : `Special report · ${rangeEligible(trade) ? 'range and volume only' : volumeEligible(trade) ? 'volume only' : 'excluded from candles'}${trade.conditions ? ' · conditions ' + trade.conditions : ''}`;
      cell.price.textContent = formatPrice(trade.p);
      cell.size.textContent = formatTradeSize(trade.z);
      cell.size.title = tradeSizeLabel(trade.z);
      cell.size.setAttribute('aria-label', cell.size.title);
    }
    state.dirtyTape = false;
  }

  function resizeCanvas(target) {
    const rect = target.canvas.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (target.canvas.width !== width || target.canvas.height !== height) {
      target.canvas.width = width;
      target.canvas.height = height;
      target.setDirty(true);
    }
  }

  // Exposed solely for deterministic browser validation.
  window.__tapeReadingScale = updatePriceScale;

  function drawTradingPositionLevels(chartContext, priceY, minimum, maximum, left, right, priceTop, priceBottom, background) {
    const replay=state.status?.mode==='replay';
    const signal=state.signalView;
    const v=!state.rewind.active && signal?.symbol===state.symbol && replay===(signal.phase==='Historical') ? signal : null;
    const positionHere=state.tradingPosition?.symbol===state.symbol?state.tradingPosition:null;
    const drafts=!state.rewind.active && !state.pendingReplayReset && state.status?.connected &&
      (['live','massive'].includes(state.status?.mode) || (state.status?.mode==='demo' && state.stopDrafts?.prices.mode==='demo')) &&
      state.stopDrafts?.symbol===state.symbol &&
      state.stopDrafts.generation===state.streamGeneration && performance.now()-state.stopDrafts.received<1500
      ? state.stopDrafts.prices : null;
    if((v || drafts) && drawSignalLevels(chartContext,v,priceY,minimum,maximum,left,right,priceTop,priceBottom,
      replay?null:positionHere,chartContext===replayContext?elements.dayContext:null,drafts)) return;
    if (state.status?.mode==='replay'||state.rewind.active||state.tradingPosition?.symbol !== state.symbol) return;
    const position = state.tradingPosition;
    const levels = [
      { price: Number(position.average_cost), color: '#58c8e8', dash: [], label: `AVG ${formatPrice(position.average_cost)} · ${Math.abs(Number(position.shares))} SH` },
      { price: Number(position.stop), color: '#ff6b76', dash: [5, 4], label: `STOP ${formatPrice(position.stop)}` },
    ].filter((level) => level.price > 0 && !(v?.phase?.startsWith('Open')&&v.symbol===state.symbol&&level.price===v.effective&&level.label.startsWith('STOP')));
    const edgeCounts = { above: 0, below: 0 };
    for (const level of levels) {
      const edge = level.price > maximum ? 'above' : level.price < minimum ? 'below' : '';
      const edgeOffset = edge ? edgeCounts[edge]++ * 18 : 0;
      const y = edge === 'above' ? priceTop + 10 + edgeOffset : edge === 'below' ? priceBottom - 10 - edgeOffset : priceY(level.price);
      const mode = ({demo:'DEMO ',shadow:'SHADOW ',simulation:'SIM '})[position.source_mode] || '';
      const label = (edge ? `${edge === 'above' ? '↑' : '↓'} ` : '') + mode + level.label;
      chartContext.save();
      chartContext.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      chartContext.setLineDash(level.dash); chartContext.strokeStyle = level.color; chartContext.globalAlpha = 0.72; chartContext.lineWidth = 1;
      chartContext.beginPath(); chartContext.moveTo(left, y); chartContext.lineTo(edge ? Math.min(right, left + 22) : right, y); chartContext.stroke();
      chartContext.setLineDash([]); chartContext.globalAlpha = 0.94; chartContext.fillStyle = background;
      const labelWidth = chartContext.measureText(label).width + 8;
      chartContext.fillRect(left + 3, y - 8, labelWidth, 16);
      chartContext.fillStyle = level.color; chartContext.textAlign = 'left'; chartContext.textBaseline = 'middle';
      chartContext.fillText(label, left + 7, y);
      chartContext.restore();
    }
  }

  // One tick-chart renderer, two render targets. The live pane and the Live
  // Rewind pane pass different bars, tick sizes, scales, and panels; nothing
  // about the drawing itself is duplicated or forked.
  function drawTickChart(target) {
    resizeCanvas(target);
    const context = target.context;
    const bars = target.bars();
    const rect = target.canvas.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.fillStyle = target.background;
    context.fillRect(0, 0, width, height);
    const rightAxis = width < 250 ? 46 : 52;
    const left = 6;
    const right = width - rightAxis;
    const top = 7;
    const bottom = 20;
    const clockHeight = 54;
    const plotBottom = height - clockHeight;
    const usable = height - top - bottom;
    const paneGap = 8;
    const minimumRollingHeight = width <= 430 ? 224 : 184;
    const originalRollingHeight = Math.min(Math.max(minimumRollingHeight, usable * 0.25), usable * 0.5);
    const expanded = target.layoutLower && panelHost?.active?.id === 'adr-rth-extension' && state.settings.panels.settings['adr-rth-extension']?.showOptionsContext !== false;
    let rollingPaneHeight = originalRollingHeight;
    let deltaPaneHeight;
    if (expanded) {
      const total = Math.max(0, plotBottom - top - paneGap * 2 - 2);
      const previousDelta = Math.max(32, Math.min(64, usable - 620));
      const available = Math.max(0, total - previousDelta);
      // Preserve the expanded ADR/options allocation. Give space recovered
      // from the compact forecast to delta so its bars have a usable scale.
      rollingPaneHeight = Math.min(originalRollingHeight * 3, Math.max(300, available * .64), Math.max(0, available - 164));
      const lowerHeight = lowerTickVisible ? 164 : 128;
      deltaPaneHeight = Math.max(32, total - rollingPaneHeight - lowerHeight);
    } else {
      const remaining = Math.max(0, usable - rollingPaneHeight - paneGap * 2);
      deltaPaneHeight = target.layoutLower
        ? Math.max(32, Math.min(remaining * .30, plotBottom - top - paneGap * 2 - rollingPaneHeight - 240))
        : remaining * .30;
    }
    const deltaTop = top;
    const deltaBottom = deltaTop + deltaPaneHeight;
    const rollingTop = deltaBottom + paneGap;
    const rollingBottom = rollingTop + rollingPaneHeight;
    const priceTop = rollingBottom + paneGap;
    const priceBottom = plotBottom - bottom;
    target.layoutRolling(rollingTop, rollingBottom);
    target.layoutLower?.(priceTop, plotBottom - 2);
    if (width < 80 || height < 120 || !bars.length) {
      updateChartGeometry(target.canvas, null);
      target.empty?.classList.toggle('hidden', bars.length > 0);
      target.setDirty(false);
      return;
    }
    target.empty?.classList.add('hidden');
    const visible = bars.slice(-target.visibleBars());
    const step = (right - left) / visible.length;
    const priceBars = visible.map((bar, index) => ({ bar, index }))
      .filter(({ bar }) => Number.isFinite(bar.close));
    const showPrices = target.priceVisible?.() !== false && priceBars.length > 0;

    let minimum = Infinity;
    let maximum = -Infinity;
    let maxAbsDelta = 0;
    let maxDelta = 0;
    let minDelta = 0;
    let maxDeltaDollars = 0;
    let minDeltaDollars = 0;
    for (const bar of visible) {
      if (Number.isFinite(bar.close)) {
        minimum = Math.min(minimum, bar.low ?? bar.close, bar.open, bar.close);
        maximum = Math.max(maximum, bar.high ?? bar.close, bar.open, bar.close);
      }
      maxAbsDelta = Math.max(maxAbsDelta, Math.abs(bar.delta));
      if (bar.delta > maxDelta) {
        maxDelta = bar.delta;
        maxDeltaDollars = bar.dollarDelta;
      }
      if (bar.delta < minDelta) {
        minDelta = bar.delta;
        minDeltaDollars = bar.dollarDelta;
      }
    }
    const pricePadding = Math.max((maximum - minimum) * 0.08, maximum * 0.00008, 0.005);
    minimum -= pricePadding;
    maximum += pricePadding;
    const scale = priceBars.length
      ? updatePriceScale(target.getScale(), minimum, maximum, visualNowMS())
      : { minimum: 0, maximum: 1, contracting: false };
    if (priceBars.length) target.setScale(scale);
    minimum = scale.minimum; maximum = scale.maximum;
    const priceY = (value) => priceBottom - (value - minimum) / (maximum - minimum) * (priceBottom - priceTop);
    const xAt = (index) => left + (index + 0.5) * step;

    updateChartGeometry(target.canvas, showPrices ? {
      width, height, left, right, top: priceTop, bottom: plotBottom - 20,
      priceBottom, minimum, maximum, step, count: visible.length,
      timeAt: index => visible[index].time, keyAt: index => visible[index].firstSeq,
      period: 'tick', tickSize: target.tickSize(), historyBars: state.minuteBars
    } : null);

    context.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    context.textBaseline = 'middle';
    context.lineWidth = 1;
    if (showPrices) {
    for (let i = 0; i <= 4; i++) {
      const y = priceTop + (priceBottom - priceTop) * i / 4;
      const price = maximum - (maximum - minimum) * i / 4;
      context.strokeStyle = '#252b33';
      context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke();
      context.fillStyle = '#8d96a2';
      context.textAlign = 'left';
      context.fillText(formatAxisPrice(price), right + 5, y);
    }

    if (state.settings.showAbsorption && !state.pendingReplayReset) {
      drawAbsorptionZones(context, state.absorption, {
        nowUS: target === rewindChartTarget ? state.rewind.targetUS : serverNowUS(performance.now()),
        left, right, top: priceTop, bottom: priceBottom, priceY,
        timeX: absorptionTimeX(visible, xAt, b => b.time*1000)
      });
    }
    context.strokeStyle = '#66717e';
    context.globalAlpha = 0.45;
    context.beginPath();
    priceBars.forEach(({ bar, index }, priceIndex) => {
      const x = xAt(index);
      const y = priceY(bar.close);
      if (priceIndex === 0) context.moveTo(x, y); else context.lineTo(x, y);
    });
    context.stroke();
    context.globalAlpha = 1;

    const tickWidth = Math.max(0.6, Math.min(2.2, step * 0.3));
    priceBars.forEach(({ bar, index }) => {
      const x = xAt(index);
      const up = bar.close >= bar.open;
      context.strokeStyle = up ? '#34c7d9' : '#ff4d5e';
      context.lineWidth = step < 1 ? 0.7 : 1;
      context.beginPath();
      context.moveTo(x, priceY(bar.high ?? bar.close));
      context.lineTo(x, priceY(bar.low ?? bar.close));
      context.moveTo(x - tickWidth, priceY(bar.open));
      context.lineTo(x, priceY(bar.open));
      context.moveTo(x, priceY(bar.close));
      context.lineTo(x + tickWidth, priceY(bar.close));
      context.stroke();
    });



    }
    drawPaneBorder(deltaTop, deltaBottom, 'VOLUME DELTA', formatSigned(visible[visible.length - 1].delta));
    const zero = deltaTop + (deltaBottom - deltaTop) / 2;
    context.setLineDash([4, 4]);
    context.strokeStyle = '#68717c';
    context.beginPath(); context.moveTo(left, zero); context.lineTo(right, zero); context.stroke();
    context.setLineDash([]);
    const deltaHeight = (deltaBottom - deltaTop) / 2 - 13;
    visible.forEach((bar, index) => {
      const value = maxAbsDelta ? bar.delta / maxAbsDelta * deltaHeight : 0;
      context.fillStyle = value >= 0 ? '#22d49a' : '#ff4d5e';
      const barWidth = Math.max(0.7, Math.min(5, step * 0.72));
      context.fillRect(xAt(index) - barWidth / 2, value >= 0 ? zero - value : zero, barWidth, Math.abs(value));
    });
    context.fillStyle = '#8d96a2';
    context.textAlign = 'left';
    context.fillText('0', right + 5, zero);
    if (deltaPaneHeight >= 64 && maxAbsDelta > 0) {
      context.fillText(formatSigned(maxAbsDelta), right + 5, zero - deltaHeight);
      context.fillText(formatSigned(-maxAbsDelta), right + 5, zero + deltaHeight);
    }

    if (showPrices) {
    const labelIndexes = visible.length < 3 ? [0] : [0, Math.floor((visible.length - 1) / 2), visible.length - 1];
    context.fillStyle = '#78818c';
    context.textBaseline = 'bottom';
    labelIndexes.forEach((index, labelIndex) => {
      context.textAlign = labelIndex === 0 ? 'left' : labelIndex === labelIndexes.length - 1 ? 'right' : 'center';
      context.fillText(formatTime(visible[index].time), xAt(index), plotBottom - 2);
    });

    const last = priceBars[priceBars.length - 1].bar;
    const currentY = priceY(last.close);
    context.setLineDash([2, 3]);
    context.strokeStyle = '#d4d9df';
    context.globalAlpha = 0.65;
    context.beginPath(); context.moveTo(left, currentY); context.lineTo(right, currentY); context.stroke();
    context.setLineDash([]);
    context.globalAlpha = 1;
    context.fillStyle = '#d8dde2';
    context.fillRect(right, currentY - 9, rightAxis, 18);
    context.fillStyle = '#090b0e';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    context.fillText(formatPrice(last.close), right + 4, currentY);
    if (target.showTradingPosition) drawTradingPositionLevels(context, priceY, minimum, maximum, left, right, priceTop, priceBottom, target.background);

    }
    target.setDeltaMetrics(maxDelta, minDelta, maxDeltaDollars, minDeltaDollars);
    target.onDrawn?.(visible[visible.length - 1]);
    target.setDirty(Boolean(scale.contracting));

    function drawPaneBorder(paneTop, paneBottom, label, value) {
      context.strokeStyle = '#2a3038';
      context.beginPath(); context.moveTo(left, paneTop); context.lineTo(width, paneTop); context.stroke();
      context.fillStyle = '#8d96a2';
      context.textAlign = 'left';
      context.textBaseline = 'top';
      context.font = '700 10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      context.fillText(label, left + 2, paneTop + 3);
      const labelWidth = context.measureText(label).width;
      context.fillStyle = label === 'VOLUME DELTA' ? (String(value).startsWith('-') ? '#ff4d5e' : '#22d49a') : '#34c7d9';
      context.fillText(value, left + labelWidth + 8, paneTop + 3);
      context.textBaseline = 'middle';
    }
  }

  const liveChartTarget = {
    canvas: elements.chart, context, empty: elements.chartEmpty, background: '#0c0f13',
    bars: () => state.bars,
    tickSize: () => state.settings?.tickSize, showTradingPosition: true,
    priceVisible: () => lowerTickVisible,
    layoutLower: (top, bottom) => positionRollingPanel($('lowerPanelSlot'), top, bottom),
    visibleBars: () => state.settings.visibleBars,
    getScale: () => state.tickScale,
    setScale: (value) => { state.tickScale = value; },
    setDirty: (value) => { state.dirtyChart = value; },
    layoutRolling: (top, bottom) => positionRollingPanel(elements.analyticsSlot, top, bottom),
    setDeltaMetrics: (maximum, minimum, maximumDollars, minimumDollars) => {
      elements.maxDelta.textContent = formatSigned(maximum);
      elements.minDelta.textContent = formatSigned(minimum);
      elements.maxDeltaDollars.textContent = formatSignedDollars(maximumDollars);
      elements.minDeltaDollars.textContent = formatSignedDollars(minimumDollars);
    }
  };

  function drawChart() {
    drawTickChart(liveChartTarget);
  }

  const rewindChartTarget = {
    canvas: elements.rewindCanvas,
    context: elements.rewindCanvas.getContext('2d', { alpha: false, desynchronized: true }),
    empty: null, background: '#080a0d',
    bars: () => state.rewind.bars,
    tickSize: () => state.rewind.tickSize,
    visibleBars: () => state.settings?.visibleBars || 360,
    getScale: () => state.rewind.scale,
    setScale: (value) => { state.rewind.scale = value; },
    setDirty: (value) => { state.rewind.dirty = value; },
    layoutRolling: (top, bottom) => positionRollingPanel(rewindRollingPanel, top, bottom),
    setDeltaMetrics: (maximum, minimum, maximumDollars, minimumDollars) => {
      elements.rewindMaxDelta.textContent = formatSigned(maximum);
      elements.rewindMinDelta.textContent = formatSigned(minimum);
      elements.rewindMaxDeltaDollars.textContent = formatSignedDollars(maximumDollars);
      elements.rewindMinDeltaDollars.textContent = formatSignedDollars(minimumDollars);
    }
  };

  function resizeReplayCanvas() {
    const rect = elements.replayChart.getBoundingClientRect();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(rect.width * ratio));
    const height = Math.max(1, Math.round(rect.height * ratio));
    if (elements.replayChart.width !== width || elements.replayChart.height !== height) {
      elements.replayChart.width = width;
      elements.replayChart.height = height;
    }
  }

  function drawDayContext() {
    ensureDailyMapHistory();
    const canvas = elements.dayContextCanvas;
    const rect = canvas.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    dayContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    dayContext.fillStyle = '#090d12';
    dayContext.fillRect(0, 0, width, height);

    if (state.dayMapView === 'daily') {
      drawDailyMap(width, height);
      state.dirtyDayContext = false;
      return;
    }
    elements.dayContextTitle.textContent = 'DAY MAP';
    elements.dayContextSession.textContent = '09:30–16:00 ET';
    elements.dayContextPosition.title = '';
    elements.dayContextChange.title = '';

    const latestBar = state.minuteBars[state.minuteBars.length - 1];
    if (!latestBar || width < 80 || height < 40) {
      elements.dayContext.classList.remove('above', 'below');
      elements.dayContextChange.textContent = '--';
      elements.dayContextHigh.textContent = '--';
      elements.dayContextLow.textContent = '--';
      elements.dayContextPosition.textContent = 'RANGE --';
      state.dirtyDayContext = false;
      return;
    }

    const partsFor = (bar) => Object.fromEntries(ET_MINUTE_PARTS.formatToParts(new Date(bar.timeUS / 1000)).map((part) => [part.type, part.value]));
    const session = EquitySession.marketSessionAt(latestBar.timeUS / 1000);
    const sessionDate = session.day;
    const bars = state.minuteBars.filter((bar) => {
      const point = EquitySession.marketSessionAt(bar.timeUS / 1000);
      bar._dayMapMinute = point.sessionMinute;
      return point.open && point.day === sessionDate;
    });
    if (!bars.length) {
      state.dirtyDayContext = false;
      return;
    }

    const regular = bars.filter((bar) => bar._dayMapMinute >= 570 && bar._dayMapMinute < 960);
    const priorRegularBars = state.minuteBars.filter((bar) => {
      const parts = partsFor(bar);
      const date = `${parts.year}-${parts.month}-${parts.day}`;
      const minute = Number(parts.hour) * 60 + Number(parts.minute);
      return date < sessionDate && minute >= 570 && minute < 960;
    });
    const usingRegularOpen = regular.length > 0;
    const reference = usingRegularOpen ? Number(regular[0].open) : Number(priorRegularBars[priorRegularBars.length - 1]?.close);
    const referenceLabel = usingRegularOpen ? '09:30 OPEN' : 'PREV CLOSE';
    const last = Number(bars[bars.length - 1].close);
    const hasReference = Number.isFinite(reference) && reference > 0;
    const high = Math.max(...bars.map((bar) => Number(bar.high)));
    const low = Math.min(...bars.map((bar) => Number(bar.low)));
    const hasExtended = bars.some((bar) => bar._dayMapMinute < 570 || bar._dayMapMinute >= 960);
    const startMinute = hasExtended ? session.startMinute : 570;
    const endMinute = hasExtended ? session.closeMinute : 960;
    const scaleLow = hasReference ? Math.min(low, reference) : low;
    const scaleHigh = hasReference ? Math.max(high, reference) : high;
    const pad = Math.max((scaleHigh - scaleLow) * .08, scaleHigh * .00008, .005);
    const minimum = scaleLow - pad;
    const maximum = scaleHigh + pad;
    const left = 5;
    const right = width - 5;
    const top = 5;
    const bottom = height - 13;
    const xAt = (bar) => left + (bar._dayMapMinute - startMinute) / (endMinute - startMinute) * (right - left);
    const yAt = (price) => bottom - (price - minimum) / (maximum - minimum) * (bottom - top);
    const direction = !hasReference ? 'neutral' : last > reference ? 'above' : last < reference ? 'below' : 'neutral';
    const color = direction === 'above' ? '#00bfc4' : direction === 'below' ? '#e69f00' : '#aab2bc';
    const change = hasReference ? (last - reference) / reference * 100 : null;
    const rangePosition = high > low ? (last - low) / (high - low) * 100 : 50;

    elements.dayContext.classList.toggle('above', direction === 'above');
    elements.dayContext.classList.toggle('below', direction === 'below');
    elements.dayContextSession.textContent = hasExtended ? ((startMinute < 0 ? '21:00' : '04:00') + '–' + endMinute / 60 + ':00 ET') : '09:30–16:00 ET';
    elements.dayContextChange.textContent = hasReference ? `${change > 0 ? '+' : ''}${change.toFixed(2)}% ${referenceLabel}` : '--';
    elements.dayContextHigh.textContent = formatPrice(high);
    elements.dayContextLow.textContent = formatPrice(low);
    elements.dayContextPosition.textContent = `${Math.round(rangePosition)}% OF RANGE`;
    elements.dayContext.setAttribute('aria-label', hasReference
      ? `Day map: last ${formatPrice(last)}, ${change >= 0 ? 'above' : 'below'} ${referenceLabel.toLowerCase()} by ${Math.abs(change).toFixed(2)} percent; high ${formatPrice(high)}, low ${formatPrice(low)}, at ${Math.round(rangePosition)} percent of the day range.`
      : `Day map: last ${formatPrice(last)}; previous regular-session close is unavailable; high ${formatPrice(high)}, low ${formatPrice(low)}, at ${Math.round(rangePosition)} percent of the day range.`);

    dayContext.lineWidth = 1;
    dayContext.strokeStyle = '#202832';
    for (let index = 0; index < 3; index++) {
      const y = top + (bottom - top) * index / 2;
      dayContext.beginPath(); dayContext.moveTo(left, y); dayContext.lineTo(right, y); dayContext.stroke();
    }
    if (hasExtended) {
      dayContext.fillStyle = 'rgba(141,150,162,.055)';
      dayContext.fillRect(left, top, xAt({ _dayMapMinute: 570 }) - left, bottom - top);
      dayContext.fillRect(xAt({ _dayMapMinute: 960 }), top, right - xAt({ _dayMapMinute: 960 }), bottom - top);
      dayContext.strokeStyle = '#343d48';
      for (const minute of [570, 960]) {
        const x = left + (minute - startMinute) / (endMinute - startMinute) * (right - left);
        dayContext.beginPath(); dayContext.moveTo(x, top); dayContext.lineTo(x, bottom); dayContext.stroke();
      }
    }
    dayContext.setLineDash([3, 3]);
    dayContext.strokeStyle = '#7d8792';
    dayContext.globalAlpha = .7;
    if (hasReference) {
      dayContext.beginPath(); dayContext.moveTo(left, yAt(reference)); dayContext.lineTo(right, yAt(reference)); dayContext.stroke();
    }
    dayContext.setLineDash([]);
    dayContext.globalAlpha = 1;

    dayContext.beginPath();
    bars.forEach((bar, index) => {
      const x = xAt(bar);
      const y = yAt(bar.close);
      if (index === 0) dayContext.moveTo(x, y); else dayContext.lineTo(x, y);
    });
    dayContext.strokeStyle = color;
    dayContext.lineWidth = 1.7;
    dayContext.stroke();
    const lastX = xAt(bars[bars.length - 1]);
    const lastY = yAt(last);
    dayContext.fillStyle = color;
    dayContext.beginPath(); dayContext.arc(lastX, lastY, 2.7, 0, Math.PI * 2); dayContext.fill();

    dayContext.font = '8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    dayContext.textBaseline = 'bottom';
    dayContext.fillStyle = '#77818d';
    dayContext.textAlign = 'left'; dayContext.fillText(hasExtended ? (startMinute < 0 ? '21' : '04') : '09:30', left, height - 1);
    dayContext.textAlign = 'center'; dayContext.fillText('12', left + (720 - startMinute) / (endMinute - startMinute) * (right - left), height - 1);
    dayContext.textAlign = 'right'; dayContext.fillText(hasExtended ? String(endMinute / 60) : '16', right, height - 1);
    state.dirtyDayContext = false;
  }

  function selectDayMap(view) {
    state.dayMapView = view === 'intraday' ? 'intraday' : 'daily';
    const daily = state.dayMapView === 'daily';
    elements.dayContextDaily.classList.toggle('active', daily);
    elements.dayContextIntraday.classList.toggle('active', !daily);
    elements.dayContextDaily.setAttribute('aria-pressed', String(daily));
    elements.dayContextIntraday.setAttribute('aria-pressed', String(!daily));
    state.dirtyDayContext = true;
    if (daily) ensureDailyMapHistory();
  }

  function dailyMapSessionDate() {
    return EquitySession.marketSessionAt(serverNowUS(performance.now()) / 1000).day;
  }

  function ensureDailyMapHistory() {
    const mapVisible = state.dayMapView === 'daily' && state.marketChartView === 'minute' && state.marketChartEnabled && state.settings?.showChart;
    if ((!mapVisible && !state.settings?.showDailyExtension && !state.settings?.showTape) || document.hidden || state.pendingReplayReset) return;
    const sessionDateET = dailyMapSessionDate();
    if (!sessionDateET) return;
    const key = `${state.symbol}|${state.status.mode}|${state.replayConfig?.source || 'live'}|${state.replayConfig?.provider || 'all'}|${sessionDateET}`;
    dailyMapHistory.ensure(key, state.symbol, sessionDateET);
  }

  function drawDailyMap(width, height) {
    elements.dayContextTitle.textContent = 'DAILY MAP';
    const latestMinute = state.minuteBars.at(-1);
    const clockParts = EquitySession.marketSessionAt(serverNowUS(performance.now()) / 1000);
    const latestParts = latestMinute ? EquitySession.marketSessionAt(latestMinute.timeUS / 1000) : null;
    let currentPrice = latestParts?.day === clockParts?.day ? Number(latestMinute.close) : NaN;
    const phaseLabel = ({minute, overnight}) => overnight ? 'NIGHT' : minute >= 240 && minute < 570 ? 'PRE' : minute >= 960 ? 'POST' : 'LAST';
    let priceLabel = Number.isFinite(currentPrice) ? phaseLabel(latestParts) : 'CLOSE';
    // On opening a quiet ticker there may be a quote before the first print.
    // Identify that estimate explicitly; a prior close is never labelled PRE.
    if (!(currentPrice > 0) && ['live', 'massive', 'demo'].includes(state.status.mode) &&
        state.quote.bid > 0 && state.quote.ask >= state.quote.bid) {
      currentPrice = (Number(state.quote.bid) + Number(state.quote.ask)) / 2;
      priceLabel = `${phaseLabel(clockParts)} MID`;
    }
    const model = dailyMapModel(state.dailyMap.bars, currentPrice);
    elements.dayContextSession.textContent = model
      ? `${model.bars.length} SESSIONS` : `${DAILY_MAP_SESSIONS} SESSIONS`;
    if (!model) {
      elements.dayContext.classList.remove('above', 'below');
      elements.dayContextChange.textContent = '--';
      elements.dayContextHigh.textContent = '--';
      elements.dayContextLow.textContent = '--';
      elements.dayContextPosition.textContent = '20D SMA --';
      elements.dayContextPosition.title = '';
      const label = state.dailyMap.status === 'loading' ? 'LOADING DAILY HISTORY…'
        : state.dailyMap.status === 'unavailable' ? 'DAILY HISTORY UNAVAILABLE' : 'NO DAILY HISTORY';
      elements.dayContext.setAttribute('aria-label', `Daily map: ${label.toLowerCase()}`);
      dayContext.fillStyle = '#8d96a2'; dayContext.textAlign = 'center'; dayContext.textBaseline = 'middle';
      dayContext.font = '9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      dayContext.fillText(label, width / 2, height / 2);
      return;
    }
    const { bars, price, high, low, change, direction, sma20 } = model;
    const priceDescription = priceLabel === 'PRE' ? 'Premarket price' : priceLabel === 'POST' ? 'After-hours price'
      : priceLabel.endsWith('MID') ? `${priceLabel.startsWith('PRE') ? 'Premarket' : priceLabel.startsWith('POST') ? 'After-hours' : 'Current'} bid/ask midpoint`
      : model.live ? 'Current price' : 'Last daily close';
    elements.dayContext.classList.toggle('above', direction === 'above');
    elements.dayContext.classList.toggle('below', direction === 'below');
    elements.dayContextChange.textContent = `${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
    elements.dayContextChange.title = 'Price change from the first visible daily close';
    elements.dayContextHigh.textContent = formatPrice(high);
    elements.dayContextLow.textContent = formatPrice(low);
    const relation = direction === 'above' ? 'ABOVE 20D' : direction === 'below' ? 'BELOW 20D' : 'AT 20D';
    elements.dayContextPosition.textContent = Number.isFinite(sma20) ? relation : '20D SMA --';
    elements.dayContextPosition.title = Number.isFinite(sma20)
      ? `${priceDescription} ${formatPrice(price)}; 20-day average ${formatPrice(sma20)} (blue line), using completed sessions` : '20 completed sessions are needed for the average';
    elements.dayContext.setAttribute('aria-label', `Daily map: ${bars.length} completed sessions; ${priceDescription.toLowerCase()} ${formatPrice(price)}; ${Number.isFinite(sma20) ? `${relation.toLowerCase()} average ${formatPrice(sma20)}` : '20-day average unavailable'}; change ${change.toFixed(1)} percent.`);
    if (width < 80 || height < 40) return;
    const left = 5, right = width - 6, top = 9, bottom = height - 15;
    const scaleValues = bars.map((bar) => bar.sma20).filter(Number.isFinite);
    const scaleLow = Math.min(low, ...scaleValues), scaleHigh = Math.max(high, ...scaleValues);
    const padding = Math.max((scaleHigh - scaleLow) * .1, scaleHigh * .0001, .005);
    const minimum = scaleLow - padding, maximum = scaleHigh + padding;
    const step = (right - left) / (bars.length + 2);
    const xAt = (index) => left + (index + .5) * step;
    const yAt = (value) => bottom - (value - minimum) / (maximum - minimum) * (bottom - top);
    dayContext.strokeStyle = '#202832'; dayContext.lineWidth = 1;
    for (let index = 0; index < 3; index++) {
      const y = top + (bottom - top) * index / 2;
      dayContext.beginPath(); dayContext.moveTo(left, y); dayContext.lineTo(right, y); dayContext.stroke();
    }
    const bodyWidth = Math.max(1, Math.min(4, step * .65));
    bars.forEach((bar, index) => {
      const x = xAt(index);
      dayContext.fillStyle = dayContext.strokeStyle = bar.close >= bar.open ? '#34c7d9' : '#ff4d5e';
      dayContext.beginPath(); dayContext.moveTo(x, yAt(bar.high)); dayContext.lineTo(x, yAt(bar.low)); dayContext.stroke();
      dayContext.fillRect(x - bodyWidth / 2, Math.min(yAt(bar.open), yAt(bar.close)), bodyWidth, Math.max(1, Math.abs(yAt(bar.open) - yAt(bar.close))));
    });
    dayContext.beginPath(); let drawing = false;
    bars.forEach((bar, index) => {
      if (!Number.isFinite(bar.sma20)) { drawing = false; return; }
      if (drawing) dayContext.lineTo(xAt(index), yAt(bar.sma20)); else dayContext.moveTo(xAt(index), yAt(bar.sma20));
      drawing = true;
    });
    dayContext.strokeStyle = '#56c7ff'; dayContext.lineWidth = 1.5; dayContext.stroke();
    const priceY = yAt(price);
    dayContext.setLineDash([2, 3]); dayContext.strokeStyle = '#d8dde2'; dayContext.lineWidth = 1;
    dayContext.beginPath(); dayContext.moveTo(left, priceY); dayContext.lineTo(right, priceY); dayContext.stroke();
    dayContext.setLineDash([]);
    dayContext.fillStyle = '#d8dde2'; dayContext.beginPath(); dayContext.arc(right - 1, priceY, 2, 0, Math.PI * 2); dayContext.fill();
    dayContext.font = '8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    const label = `${priceLabel} ${formatPrice(price)}`;
    const labelY = Math.max(top, Math.min(bottom - 10, priceY - 12));
    const labelWidth = dayContext.measureText(label).width;
    dayContext.fillStyle = 'rgba(9,13,18,.9)'; dayContext.fillRect(left, labelY - 1, labelWidth + 5, 11);
    dayContext.fillStyle = '#d8dde2'; dayContext.textAlign = 'left'; dayContext.textBaseline = 'top';
    dayContext.fillText(label, left + 2, labelY);
    dayContext.textBaseline = 'bottom'; dayContext.fillStyle = '#78818c';
    const dateLabel = (bar) => `${bar.sessionDateET.slice(5, 7)}/${bar.sessionDateET.slice(8, 10)}`;
    dayContext.textAlign = 'left'; dayContext.fillText(dateLabel(bars[0]), left, height - 1);
    dayContext.textAlign = 'center'; dayContext.fillStyle = '#56c7ff'; dayContext.fillText('20D SMA', (left + right) / 2, height - 1);
    dayContext.textAlign = 'right'; dayContext.fillStyle = '#78818c'; dayContext.fillText(dateLabel(bars.at(-1)), right, height - 1);
  }

  function syncTrendlineVisibility() {
    autoTrendlines.setActive(Boolean(state.settings?.showChart && state.marketChartView === 'minute' &&
      !state.rewind.active && (state.status?.mode === 'replay' || state.marketChartEnabled)));
  }

  function drawReplayChart() {
    state.reversalGeometry = [];
    syncTrendlineVisibility();
    gexOverlayGeometry = null;
    if (!document.hidden && state.settings?.showChart && state.marketChartView === 'minute' && !state.rewind.active &&
        ((state.status.mode === 'live' && state.rvolWarmup.ready) ||
         state.status.mode === 'massive' ||
         (state.status.mode === 'replay' && state.replayChartEndUS > 0 && !state.pendingReplayReset))) {
      chartHistory.ensure(`${state.symbol}|${state.status.mode}|${state.replay?.generation || 0}`, state.symbol);
    }
    autoTrendlines.update(state.minuteBars, state.symbol, state.status?.mode || '');
    resizeReplayCanvas();
    const rect = elements.replayChart.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    replayContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    replayContext.fillStyle = '#0c0f13';
    replayContext.fillRect(0, 0, width, height);
    if (width < 160 || height < 150 || !state.minuteBars.length) {
      fiveMinuteBoxes = [];
      highlightedBox = null;
      elements.fiveMinuteReadout.hidden = true;
      updateBarRVOLStatus('');
      updateChartGeometry(elements.replayChart, null);
      elements.replayChartEmpty.classList.toggle('hidden', state.minuteBars.length > 0);
      state.dirtyReplayChart = false;
      return;
    }
    elements.replayChartEmpty.classList.add('hidden');

    const indicators = calculateReplayIndicators(state.minuteBars);
    const standardRightAxis = width < 360 ? 48 : 56;
    const rightAxis = state.xtraEnabled ? (width < 500 ? 142 : 154) : standardRightAxis;
    const left = 7;
    const right = width - rightAxis;
    const { top:baseTop, volumeHeight, volumeBottom, volumeTop, priceBottom, rvolTop, rvolBottom } =
      minutePaneLayout(height, state.settings.showMinuteVolume, state.settings.showBarRVOL);
    const top=baseTop+(state.settings.showGexbotContext?18:0);
    // Keep history controls beside the strike profile, including narrow windows.
    // The status can ellipsize; the history button and expiry selector stay usable.
    const gexProfileWidth = Math.min(210, (right - left) * .38);
    const gexControlsLeft = state.dayMapCorner >= 2 ? left + gexProfileWidth + 24 : 8;
    const gexControlsEnd = state.dayMapCorner >= 2 ? right - 8 : right - gexProfileWidth - 16;
    elements.gexOverlayControls.style.left = `${gexControlsLeft}px`;
    elements.gexOverlayControls.style.maxWidth = `${Math.max(154, gexControlsEnd - gexControlsLeft)}px`;
    // The fixed-height inset must not spill out of a short price pane onto
    // either volume study. Normal/default-off layouts retain the existing map.
    elements.replayMarketPanel.classList.toggle('rvol-compact-price',
      state.settings.showBarRVOL && priceBottom < 260);
    // Keep the inset above the study panes when the GEX controls add a row.
    const gexbotRowHeight = elements.replayMarketPanel.classList.contains('gexbot-visible') ? 18 : 0;
    const gexInsetTop = (width <= 460 ? 104 : 87) + gexbotRowHeight;
    elements.replayMarketPanel.classList.toggle('gex-compact-price',
      priceBottom - gexInsetTop < 120 || right - left < 430);
    elements.dayContext.style.setProperty('--gex-map-max-height', `${Math.max(120, priceBottom - gexInsetTop - 8)}px`);
    elements.dayContext.style.setProperty('--day-map-bottom', `${height - priceBottom + 8}px`);
    elements.dayContext.style.setProperty('--day-map-right', `${rightAxis + 8}px`);
    const rightGapBars = Math.max(5, Math.min(100, Math.round(Number(state.replayConfig?.chart_right_gap_bars) || 5)));
    // Keep the same candle count with or without xtra. The wider xtra axis
    // compresses candle spacing but must not silently remove market context.
    const capacityRight = width - standardRightAxis;
    const capacity = Math.max(24, Math.min(180, Math.floor((capacityRight - left) / (width < 500 ? 5 : 7)) - rightGapBars));
    const start = Math.max(0, state.minuteBars.length - capacity);
    const visible = state.minuteBars.slice(start);
    const visibleIndicators = indicators.slice(start);
    const step = (right - left) / (visible.length + rightGapBars);
    const xAt = (index) => left + (index + 0.5) * step;

    let minimum = Infinity;
    let maximum = -Infinity;
    let maxVolume = 0;
    for (let index = 0; index < visible.length; index++) {
      const bar = visible[index];
      const values = visibleIndicators[index];
      minimum = Math.min(minimum, bar.low);
      maximum = Math.max(maximum, bar.high);
      // Fit the visible candles. A distant session VWAP or moving-average band
      // must not compress the candles or make the whole pane jump vertically.
      maxVolume = Math.max(maxVolume, bar.volume);
    }
    const pricePadding = Math.max((maximum - minimum) * 0.07, maximum * 0.00008, 0.005);
    minimum -= pricePadding;
    maximum += pricePadding;
    state.minuteScale = updatePriceScale(state.minuteScale, minimum, maximum, visualNowMS());
    minimum = state.minuteScale.minimum; maximum = state.minuteScale.maximum;
    const priceY = (value) => priceBottom - (value - minimum) / (maximum - minimum) * (priceBottom - top);
    updateChartGeometry(elements.replayChart, {
      width, height, left, right, top, bottom: height - 20, priceBottom,
      minimum, maximum, step, count: visible.length,
      timeAt: index => visible[index].timeUS / 1000, period: 'minute', historyBars: state.minuteBars
    });

    replayContext.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    replayContext.lineWidth = 1;
    replayContext.textBaseline = 'middle';
    for (let index = 0; index <= 4; index++) {
      const y = top + (priceBottom - top) * index / 4;
      const price = maximum - (maximum - minimum) * index / 4;
      replayContext.strokeStyle = '#252b33';
      replayContext.beginPath(); replayContext.moveTo(left, y); replayContext.lineTo(right, y); replayContext.stroke();
      replayContext.fillStyle = '#8d96a2';
      replayContext.textAlign = 'left';
      replayContext.fillText(formatAxisPrice(price), right + 5, y);
    }

    const boxPlot = { start, xAt, step, priceY, left, right, top, bottom: priceBottom };
    fiveMinuteBoxes = state.settings.showFiveMinuteBoxes && !state.pendingReplayReset
      ? drawFiveMinuteBoxes(replayContext, state.minuteBars, boxPlot) : [];
    highlightedBox = fiveMinuteBoxAt(fiveMinuteBoxes, minuteHoverPoint);
    elements.fiveMinuteReadout.hidden = !highlightedBox;
    if (highlightedBox) {
      const { open, close } = highlightedBox.range;
      const text = `5m  ○ Open ${formatPrice(open)}  ● Close ${formatPrice(close)}`;
      if (elements.fiveMinuteReadout.textContent !== text) elements.fiveMinuteReadout.textContent = text;
    }

    state.absorptionGeometry = state.settings.showAbsorption && !state.pendingReplayReset
      ? drawAbsorptionZones(replayContext, state.absorption, {
        nowUS: serverNowUS(performance.now()), left, right, top, bottom: priceBottom, priceY,
        timeX: absorptionTimeX(visible, xAt, b => b.timeUS, 6e7)
      }) : [];
    updateAbsorptionStatus();

    autoTrendlines.draw(replayContext, {
      bars: state.minuteBars, start, xAt, priceY, left, right, top, bottom: priceBottom
    });

    if (gexOverlay.active && gexOverlay.view?.usable) {
      gexOverlayGeometry = drawGEXOverlay(replayContext, gexOverlay.result.strikes, {
        priceY, left, right, top, bottom: priceBottom,
        side: state.dayMapCorner >= 2 ? 'left' : 'right', comparisons:gexOverlay.comparisons
      });
    }

    const bodyWidth = Math.max(1, Math.min(8, step * 0.62));
    visible.forEach((bar, index) => {
      const x = xAt(index);
      const up = bar.close >= bar.open;
      const color = up ? '#34c7d9' : '#ff4d5e';
      replayContext.strokeStyle = color;
      replayContext.fillStyle = color;
      replayContext.beginPath(); replayContext.moveTo(x, priceY(bar.high)); replayContext.lineTo(x, priceY(bar.low)); replayContext.stroke();
      const openY = priceY(bar.open);
      const closeY = priceY(bar.close);
      const bodyTop = Math.min(openY, closeY);
      const bodyHeight = Math.max(1, Math.abs(closeY - openY));
      if (up) {
        replayContext.globalAlpha = 0.34;
        replayContext.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
        replayContext.globalAlpha = 1;
        replayContext.strokeRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
      } else {
        replayContext.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
      }
    });

    replayContext.save();
    replayContext.beginPath(); replayContext.rect(left, top, right-left, priceBottom-top); replayContext.clip();
    drawReplayIndicator('lower', '#f2f5f7', 1, 0.72);
    drawReplayIndicator('upper', '#f2f5f7', 1, 0.72);
    drawReplayIndicator('sma20', '#56c7ff', 1.4, 1);
    drawReplayIndicator('sma9', '#ff4d5e', 2.2, 1);
    drawReplayIndicator('vwap', '#ffd447', 2.6, 1);
    replayContext.restore();
    if (showOpening && !state.rewind.active) {
      drawOpening(replayContext, expectedMove.value?.opening, visible, xAt, priceY, left, right, top, priceBottom);
    }
    const currentVWAP = visibleIndicators.at(-1)?.vwap;
    const vwapLegend = document.querySelector('.legend-vwap');
    if (vwapLegend) {
      vwapLegend.textContent = Number.isFinite(currentVWAP) ? `VWAP ${formatPrice(currentVWAP)}${currentVWAP < minimum ? ' ↓' : currentVWAP > maximum ? ' ↑' : ''}` : 'VWAP';
      vwapLegend.title = 'Session VWAP; the axis fits visible candle prices. The arrow means VWAP is outside this price range.';
    }

    let xtraLevels = [];
    if (state.xtraEnabled) {
      const candleMinimum = Math.min(...visible.map((bar) => bar.low));
      const candleMaximum = Math.max(...visible.map((bar) => bar.high));
      xtraLevels = calculateXtraLevels(state.minuteBars).filter((level) => level.price >= candleMinimum && level.price <= candleMaximum);
      drawXtraLevels(xtraLevels, priceY, left, right, rightAxis, top, priceBottom);
    }


    drawGEXOverlayLabels(replayContext, gexOverlayGeometry);
    gexbotGeometry=GexbotContext.draw(replayContext,gexbotView,{left,right,top,bottom:priceBottom,priceY});
    gexDrawnResult = gexOverlay.result;
    if (gexOverlay.active) updateGEXStatusText(true);

    const last = visible[visible.length - 1];
    if (state.settings.showMinuteVolume) {
      replayContext.strokeStyle = '#3a424c';
      replayContext.beginPath(); replayContext.moveTo(left, volumeTop); replayContext.lineTo(width, volumeTop); replayContext.stroke();
      const volumeUsable = volumeHeight - 15;
      visible.forEach((bar, index) => {
        const heightValue = maxVolume ? bar.volume / maxVolume * volumeUsable : 0;
        replayContext.fillStyle = bar.close >= bar.open ? 'rgba(52,199,217,.68)' : 'rgba(255,77,94,.68)';
        replayContext.fillRect(xAt(index) - bodyWidth / 2, volumeBottom - heightValue, bodyWidth, heightValue);
      });

      const currentVolume = formatCandleVolume(last.volume);
      const feedDayVolume = providerDayVolume(state.quote, state.status.mode, serverNowUS(performance.now()));
      const dayVolume = formatCandleVolume(feedDayVolume ?? volumeSinceFourAM(state.minuteBars));
      replayContext.textAlign = 'left';
      replayContext.textBaseline = 'top';
      replayContext.font = '800 24px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      const currentVolumeWidth = replayContext.measureText(currentVolume).width;
      const dayVolumeWidth = replayContext.measureText(dayVolume).width;
      const dayVolumeLeft = left + currentVolumeWidth + 20;
      // A narrow pane with a wide current candle leaves no room beside it. Drop
      // the day total rather than run it under the price axis.
      const showDayVolume = dayVolumeLeft + dayVolumeWidth <= right;
      replayContext.fillStyle = 'rgba(12,15,19,.88)';
      replayContext.fillRect(left, volumeTop + 14,
        showDayVolume ? currentVolumeWidth + dayVolumeWidth + 30 : currentVolumeWidth + 8, 29);
      replayContext.fillStyle = '#f2f5f7';
      replayContext.fillText(currentVolume, left + 2, volumeTop + 13);
      if (showDayVolume) {
        replayContext.fillStyle = '#34c7d9';
        replayContext.fillText(dayVolume, dayVolumeLeft, volumeTop + 13);
      }
      replayContext.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
      replayContext.fillStyle = '#8d96a2';
      replayContext.fillText('VOLUME', left + 2, volumeTop + 3);
      replayContext.fillText(formatSize(maxVolume), right + 5, volumeTop + 7);
      if (showDayVolume) {
        const dayVolumeLabel = (feedDayVolume !== null ? ['DAY VOL · FEED', 'DAY VOL'] : ['BAR VOL · 04:00 ET', 'BAR VOL 04:00', 'BAR VOL'])
          .find((text) => dayVolumeLeft + replayContext.measureText(text).width <= right);
        replayContext.fillStyle = '#34c7d9';
        replayContext.fillText(dayVolumeLabel || '', dayVolumeLeft, volumeTop + 3);
      }
    }
    if (state.settings.showBarRVOL && state.marketChartView === 'minute') {
      const description = drawBarRVOL(replayContext, state.minuteBars, {
        start, xAt, bodyWidth, left, right, width, top: rvolTop, bottom: rvolBottom
      });
      updateBarRVOLStatus(description);
    } else {
      updateBarRVOLStatus('');
    }

    const labelIndexes = visible.length < 3 ? [0] : [0, Math.floor((visible.length - 1) / 2), visible.length - 1];
    replayContext.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    replayContext.fillStyle = '#78818c';
    replayContext.textBaseline = 'bottom';
    labelIndexes.forEach((index, labelIndex) => {
      replayContext.textAlign = labelIndex === 0 ? 'left' : labelIndex === labelIndexes.length - 1 ? 'right' : 'center';
      replayContext.fillText(formatTime(visible[index].timeUS / 1000).slice(0, 5), xAt(index), height - 2);
    });

    const currentY = priceY(last.close);
    replayContext.setLineDash([2, 3]);
    replayContext.strokeStyle = '#d8dde2';
    replayContext.globalAlpha = 0.62;
    replayContext.beginPath(); replayContext.moveTo(left, currentY); replayContext.lineTo(right, currentY); replayContext.stroke();
    replayContext.setLineDash([]);
    replayContext.globalAlpha = 1;
    replayContext.fillStyle = '#d8dde2';
    replayContext.fillRect(right, currentY - 9, rightAxis, 18);
    replayContext.fillStyle = '#090b0e';
    replayContext.textAlign = 'left';
    replayContext.textBaseline = 'middle';
    replayContext.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    replayContext.fillText(formatPrice(last.close), right + 4, currentY);
    drawCurrentXtraBadges(xtraLevels, priceY, last.close, right, rightAxis, currentY);
    if (fiveMinuteBoxes.length) drawFiveMinuteMarks(replayContext, fiveMinuteBoxes, highlightedBox, boxPlot);
    if (!state.pendingReplayReset) {
      if (state.settings.showReversals) {
        state.reversalGeometry = drawReversals(replayContext, state.reversals, visible, xAt, priceY, top, priceBottom);
      }
      if (state.settings.showImbalanceWicks) {
        drawImbalanceWicks(replayContext, state.imbalanceWicks, visible, xAt, priceY, boxPlot, state.reversalGeometry);
      }
    }
    drawTradingPositionLevels(replayContext, priceY, minimum, maximum, left, right, top, priceBottom, '#0c0f13');
    updateGEXHover();
    state.dirtyReplayChart = Boolean(state.minuteScale.contracting);

    function drawReplayIndicator(key, color, lineWidth, alpha) {
      replayContext.strokeStyle = color;
      replayContext.lineWidth = lineWidth;
      replayContext.globalAlpha = alpha;
      replayContext.beginPath();
      let drawing = false;
      visibleIndicators.forEach((values, index) => {
        const value = values[key];
        if (!Number.isFinite(value)) {
          drawing = false;
          return;
        }
        if (!drawing) replayContext.moveTo(xAt(index), priceY(value));
        else replayContext.lineTo(xAt(index), priceY(value));
        drawing = true;
      });
      replayContext.stroke();
      replayContext.globalAlpha = 1;
    }
  }

  function calculateXtraLevels(bars, quotedPreviousClose = Number(state.quote.previous_close), useDemo = String(state.status?.mode || '').toLowerCase() === 'demo') {
    if (!Array.isArray(bars) || !bars.length) return [];
    if (useDemo) return calculateDemoXtraLevels(bars);
    const sessions = new Map();
    for (const bar of bars) {
      const parts = easternMinuteParts(bar.timeUS);
      if (!parts || !Number.isFinite(bar.open) || !Number.isFinite(bar.high) || !Number.isFinite(bar.low) || !Number.isFinite(bar.close)) continue;
      const session = sessions.get(parts.day) || { premarket: [], regular: [] };
      if (parts.minute >= 240 && parts.minute < 570) session.premarket.push(bar);
      if (parts.minute >= 570 && parts.minute < 960) session.regular.push(bar);
      sessions.set(parts.day, session);
    }
    const days = [...sessions.keys()].sort();
    if (!days.length) return [];
    const currentDay = easternMinuteParts(bars[bars.length - 1].timeUS)?.day;
    const current = sessions.get(currentDay);
    const priorDay = days.filter((day) => day < currentDay && sessions.get(day).regular.length).at(-1);
    const prior = priorDay ? sessions.get(priorDay).regular : [];
    const previousClose = Number(quotedPreviousClose) > 0 ? Number(quotedPreviousClose) : prior.at(-1)?.close;
    const definitions = [
      { key: 'PDC', price: previousClose, color: '#E69F00', dash: [7, 3] },
      { key: 'PDH', price: prior.length ? Math.max(...prior.map((bar) => bar.high)) : NaN, color: '#56B4E9', dash: [2, 3] },
      { key: 'PMH', price: current?.premarket.length ? Math.max(...current.premarket.map((bar) => bar.high)) : NaN, color: '#009E73', dash: [9, 3, 2, 3] },
      { key: 'OPEN', price: current?.regular[0]?.open, color: '#F0E442', dash: [1, 3] },
      { key: 'RTHH', price: current?.regular.length ? Math.max(...current.regular.map((bar) => bar.high)) : NaN, color: '#00E5FF', dash: [12, 3, 3, 3] },
      { key: 'PDL', price: prior.length ? Math.min(...prior.map((bar) => bar.low)) : NaN, color: '#D55E00', dash: [4, 3] },
      { key: 'RTHL', price: current?.regular.length ? Math.min(...current.regular.map((bar) => bar.low)) : NaN, color: '#FF6B6B', dash: [6, 2, 1, 2] },
      { key: 'PML', price: current?.premarket.length ? Math.min(...current.premarket.map((bar) => bar.low)) : NaN, color: '#CC79A7', dash: [10, 3] }
    ];
    return definitions.filter((level) => Number.isFinite(level.price) && level.price > 0);
  }

  function calculateDemoXtraLevels(bars) {
    const minimum = Math.min(...bars.map((bar) => Number(bar.low)).filter(Number.isFinite));
    const maximum = Math.max(...bars.map((bar) => Number(bar.high)).filter(Number.isFinite));
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || maximum <= minimum) return [];
    const at = (fraction) => minimum + (maximum - minimum) * fraction;
    return [
      { key: 'PDC', price: at(0.48), color: '#E69F00', dash: [7, 3] },
      { key: 'PDH', price: at(0.92), color: '#56B4E9', dash: [2, 3] },
      { key: 'PMH', price: at(0.68), color: '#009E73', dash: [9, 3, 2, 3] },
      { key: 'OPEN', price: at(0.56), color: '#F0E442', dash: [1, 3] },
      { key: 'RTHH', price: at(0.80), color: '#00E5FF', dash: [12, 3, 3, 3] },
      { key: 'PDL', price: at(0.08), color: '#D55E00', dash: [4, 3] },
      { key: 'RTHL', price: at(0.20), color: '#FF6B6B', dash: [6, 2, 1, 2] },
      { key: 'PML', price: at(0.32), color: '#CC79A7', dash: [10, 3] }
    ];
  }

  function easternMinuteParts(timeUS) {
    const values = {};
    for (const part of ET_MINUTE_PARTS.formatToParts(new Date(Number(timeUS) / 1000))) {
      if (part.type !== 'literal') values[part.type] = part.value;
    }
    const hour = Number(values.hour);
    const minute = Number(values.minute);
    if (!values.year || !values.month || !values.day || !Number.isFinite(hour) || !Number.isFinite(minute)) return null;
    return { day: `${values.year}-${values.month}-${values.day}`, minute: hour * 60 + minute };
  }

  function drawXtraLevels(levels, priceY, left, right, rightAxis, top, bottom) {
    if (!levels.length) return;
    const placed = levels.map((level) => ({ ...level, lineY: priceY(level.price), labelY: priceY(level.price) })).sort((a, b) => a.labelY - b.labelY);
    const gap = 23;
    for (let index = 1; index < placed.length; index++) placed[index].labelY = Math.max(placed[index].labelY, placed[index - 1].labelY + gap);
    const overflow = placed.at(-1).labelY - (bottom - 11);
    if (overflow > 0) for (const level of placed) level.labelY -= overflow;
    for (let index = placed.length - 2; index >= 0; index--) placed[index].labelY = Math.min(placed[index].labelY, placed[index + 1].labelY - gap);
    const underflow = top + 11 - placed[0].labelY;
    if (underflow > 0) for (const level of placed) level.labelY += underflow;

    replayContext.save();
    replayContext.font = '700 18px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    replayContext.textAlign = 'left';
    replayContext.textBaseline = 'middle';
    for (const level of placed) {
      replayContext.strokeStyle = level.color;
      replayContext.lineWidth = 1;
      replayContext.globalAlpha = 0.58;
      replayContext.setLineDash(level.dash);
      replayContext.beginPath();
      replayContext.moveTo(left, level.lineY);
      replayContext.lineTo(right, level.lineY);
      replayContext.stroke();
      replayContext.setLineDash([]);
      replayContext.globalAlpha = 0.9;
      replayContext.beginPath();
      replayContext.moveTo(right, level.lineY);
      replayContext.lineTo(right + 4, level.labelY);
      replayContext.stroke();
      replayContext.fillStyle = 'rgba(12,15,19,.92)';
      replayContext.fillRect(right + 4, level.labelY - 11, rightAxis - 4, 22);
      replayContext.fillStyle = level.color;
      replayContext.globalAlpha = 1;
      replayContext.fillText(`${level.key} ${formatPrice(level.price)}`, right + 6, level.labelY);
    }
    replayContext.restore();
  }

  function drawCurrentXtraBadges(levels, priceY, currentPrice, right, rightAxis, currentY) {
    // A current-price marker covers labels within its 18px height. Repeat the
    // level key beside the price so recognition does not depend on remembering
    // which colored/dashed line was there before the collision.
    const active = levels.filter((level) => Math.abs(priceY(level.price) - currentY) <= 10);
    if (!active.length) return;

    replayContext.save();
    replayContext.font = '800 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    replayContext.textAlign = 'left';
    replayContext.textBaseline = 'middle';
    let x = right + 8 + replayContext.measureText(formatPrice(currentPrice)).width;
    const limit = right + rightAxis - 3;
    for (const level of active) {
      const width = replayContext.measureText(level.key).width + 8;
      if (x + width > limit) break;
      replayContext.fillStyle = level.color;
      replayContext.fillRect(x, currentY - 7, width, 14);
      replayContext.fillStyle = '#090b0e';
      replayContext.fillText(level.key, x + 4, currentY);
      x += width + 3;
    }
    replayContext.restore();
  }

  // Exposed solely for deterministic browser validation.
  window.__tapeReadingXtraLevels = calculateXtraLevels;
  window.__tapeReadingExternalBadge = externalBadge;

  function drawDailyChart() {
    const canvas = elements.dailyChart;
    const rect = canvas.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const pixelWidth = Math.max(1, Math.round(width * ratio));
    const pixelHeight = Math.max(1, Math.round(height * ratio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    dailyContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    dailyContext.fillStyle = '#0c0f13';
    dailyContext.fillRect(0, 0, width, height);
    const bars = state.dailyBars.slice(-90);
    if (width < 160 || height < 150 || !bars.length) {
      updateChartGeometry(elements.dailyChart, null);
      state.dirtyDailyChart = false;
      return;
    }
    elements.dailyChartEmpty.hidden = true;
    const indicators = calculateDailyIndicators(bars);
    const axisWidth = width < 360 ? 48 : 56;
    const left = 7;
    const right = width - axisWidth;
    const top = 55;
    const volumeHeight = Math.max(42, Math.min(78, height * .24));
    const volumeTop = height - 22 - volumeHeight;
    const bottom = volumeTop - 8;
    const step = (right - left) / bars.length;
    const xAt = (index) => left + (index + .5) * step;
    let minimum = Infinity;
    let maximum = -Infinity;
    bars.forEach((bar, index) => {
      minimum = Math.min(minimum, bar.low);
      maximum = Math.max(maximum, bar.high);
      for (const value of [indicators[index].sma9, indicators[index].sma20, indicators[index].upper, indicators[index].lower]) {
        if (Number.isFinite(value)) { minimum = Math.min(minimum, value); maximum = Math.max(maximum, value); }
      }
    });
    const padding = Math.max((maximum - minimum) * .06, maximum * .0001, .01);
    minimum -= padding; maximum += padding;
    const yAt = (value) => bottom - (value - minimum) / (maximum - minimum) * (bottom - top);
    updateChartGeometry(elements.dailyChart, {
      width, height, left, right, top, bottom: height - 22, priceBottom: bottom,
      minimum, maximum, step, count: bars.length,
      timeAt: index => bars[index].timeUS / 1000, period: 'daily'
    });
    dailyContext.font = '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    dailyContext.textBaseline = 'middle';
    for (let index = 0; index <= 4; index++) {
      const y = top + (bottom - top) * index / 4;
      dailyContext.strokeStyle = '#252b33';
      dailyContext.lineWidth = 1;
      dailyContext.beginPath(); dailyContext.moveTo(left, y); dailyContext.lineTo(right, y); dailyContext.stroke();
      dailyContext.fillStyle = '#8d96a2'; dailyContext.textAlign = 'left';
      dailyContext.fillText(formatAxisPrice(maximum - (maximum - minimum) * index / 4), right + 5, y);
    }
    const bodyWidth = Math.max(1, Math.min(6, step * .62));
    bars.forEach((bar, index) => {
      const x = xAt(index);
      const up = bar.close >= bar.open;
      const color = up ? '#34c7d9' : '#ff4d5e';
      dailyContext.strokeStyle = color; dailyContext.fillStyle = color;
      dailyContext.beginPath(); dailyContext.moveTo(x, yAt(bar.high)); dailyContext.lineTo(x, yAt(bar.low)); dailyContext.stroke();
      const bodyTop = Math.min(yAt(bar.open), yAt(bar.close));
      const bodyHeight = Math.max(1, Math.abs(yAt(bar.open) - yAt(bar.close)));
      if (up) {
        dailyContext.globalAlpha = .3; dailyContext.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight); dailyContext.globalAlpha = 1;
        dailyContext.strokeRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
      } else dailyContext.fillRect(x - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
    });
    const maximumVolume = Math.max(1, ...bars.map((bar) => Math.max(0, Number(bar.volume) || 0)));
    dailyContext.strokeStyle = '#343c46'; dailyContext.lineWidth = 1;
    dailyContext.beginPath(); dailyContext.moveTo(left, volumeTop); dailyContext.lineTo(right, volumeTop); dailyContext.stroke();
    bars.forEach((bar, index) => {
      const volume = Math.max(0, Number(bar.volume) || 0);
      const barHeight = volume / maximumVolume * (volumeHeight - 4);
      dailyContext.fillStyle = bar.close >= bar.open ? 'rgba(52,199,217,.58)' : 'rgba(255,77,94,.58)';
      dailyContext.fillRect(xAt(index) - bodyWidth / 2, volumeTop + volumeHeight - barHeight, bodyWidth, barHeight);
    });
    dailyContext.fillStyle = '#8d96a2'; dailyContext.textAlign = 'left'; dailyContext.textBaseline = 'top';
    dailyContext.fillText(`VOL ${formatSize(bars[bars.length - 1].volume)}`, left, volumeTop + 4);
    drawLine('lower', '#f2f5f7', 1, .72);
    drawLine('upper', '#f2f5f7', 1, .72);
    drawLine('sma20', '#56c7ff', 1.6, 1);
    drawLine('sma9', '#ff4d5e', 2.1, 1);
    const labelIndexes = [0, Math.floor((bars.length - 1) / 2), bars.length - 1];
    dailyContext.fillStyle = '#78818c'; dailyContext.textBaseline = 'bottom';
    labelIndexes.forEach((index, position) => {
      dailyContext.textAlign = position === 0 ? 'left' : position === 2 ? 'right' : 'center';
      dailyContext.fillText(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date(bars[index].timeUS / 1000)), xAt(index), height - 3);
    });
    const last = bars[bars.length - 1];
    const lastY = yAt(last.close);
    dailyContext.setLineDash([2, 3]); dailyContext.strokeStyle = '#d8dde2'; dailyContext.globalAlpha = .65;
    dailyContext.beginPath(); dailyContext.moveTo(left, lastY); dailyContext.lineTo(right, lastY); dailyContext.stroke();
    dailyContext.setLineDash([]); dailyContext.globalAlpha = 1;
    dailyContext.fillStyle = '#d8dde2'; dailyContext.fillRect(right, lastY - 9, axisWidth, 18);
    dailyContext.fillStyle = '#090b0e'; dailyContext.textAlign = 'left'; dailyContext.textBaseline = 'middle';
    dailyContext.fillText(formatPrice(last.close), right + 4, lastY);
    state.dirtyDailyChart = false;

    function drawLine(key, color, lineWidth, alpha) {
      dailyContext.beginPath(); let drawing = false;
      indicators.forEach((values, index) => {
        const value = values[key];
        if (!Number.isFinite(value)) { drawing = false; return; }
        if (drawing) dailyContext.lineTo(xAt(index), yAt(value)); else dailyContext.moveTo(xAt(index), yAt(value));
        drawing = true;
      });
      dailyContext.strokeStyle = color; dailyContext.lineWidth = lineWidth; dailyContext.globalAlpha = alpha; dailyContext.stroke(); dailyContext.globalAlpha = 1;
    }
  }

  function calculateDailyIndicators(bars) {
    let sum9 = 0; let sum20 = 0; let squares20 = 0;
    return bars.map((bar, index) => {
      sum9 += bar.close; sum20 += bar.close; squares20 += bar.close * bar.close;
      if (index >= 9) sum9 -= bars[index - 9].close;
      if (index >= 20) { sum20 -= bars[index - 20].close; squares20 -= bars[index - 20].close ** 2; }
      const sma9 = index >= 8 ? sum9 / 9 : null;
      const sma20 = index >= 19 ? sum20 / 20 : null;
      const deviation = sma20 === null ? 0 : Math.sqrt(Math.max(0, squares20 / 20 - sma20 * sma20));
      return { sma9, sma20, upper: sma20 === null ? null : sma20 + deviation * 2, lower: sma20 === null ? null : sma20 - deviation * 2 };
    });
  }

  function calculateReplayIndicators(bars) {
    const result = [];
    let sum9 = 0;
    let sum20 = 0;
    let squares20 = 0;
    let sessionDate = '';
    let vwapDollars = 0;
    let vwapVolume = 0;
    for (let index = 0; index < bars.length; index++) {
      const bar = bars[index];
      sum9 += bar.close;
      sum20 += bar.close;
      squares20 += bar.close * bar.close;
      if (index >= 9) sum9 -= bars[index - 9].close;
      if (index >= 20) {
        sum20 -= bars[index - 20].close;
        squares20 -= bars[index - 20].close * bars[index - 20].close;
      }
      if (!bar._sessionDate) {
        const parts = Object.fromEntries(ET_MINUTE_PARTS.formatToParts(new Date(bar.timeUS / 1000)).map((part) => [part.type, part.value]));
        bar._sessionDate = `${parts.year}-${parts.month}-${parts.day}`;
        bar._minuteOfDay = Number(parts.hour) * 60 + Number(parts.minute);
      }
      const date = bar._sessionDate;
      const minuteOfDay = bar._minuteOfDay;
      if (date !== sessionDate) {
        sessionDate = date;
        vwapDollars = 0;
        vwapVolume = 0;
      }
      if (minuteOfDay >= 9 * 60 + 30) {
        vwapDollars += bar.dollarVolume;
        vwapVolume += bar.volume;
      }
      const sma9 = index >= 8 ? sum9 / 9 : null;
      const sma20 = index >= 19 ? sum20 / 20 : null;
      const variance = index >= 19 ? Math.max(0, squares20 / 20 - sma20 * sma20) : 0;
      const deviation = Math.sqrt(variance);
      result.push({
        sma9, sma20,
        upper: sma20 === null ? null : sma20 + deviation * 2,
        lower: sma20 === null ? null : sma20 - deviation * 2,
        vwap: minuteOfDay >= 9 * 60 + 30 && vwapVolume > 0 ? vwapDollars / vwapVolume : null
      });
    }
    return result;
  }

  function positionRollingPanel(panel, top, bottom) {
    panel.style.top = `${Math.max(0, top)}px`;
    panel.style.height = `${Math.max(0, bottom - top)}px`;
  }

  function setConnection(status) {
    const connected = Boolean(status && status.connected);
    const stateName = String(status?.state || 'waiting').toUpperCase();
    const className = connected ? 'connection-state live' : /ERROR|DEGRADED/.test(stateName) ? 'connection-state error' : 'connection-state';
    elements.connectionState.className = className;
    elements.connectionState.querySelector('span').textContent = stateName;
    elements.connectionState.title = status?.message || stateName;
    const replayMode = status?.mode === 'replay';
    const relativeVolumeMode = ['live', 'massive', 'demo', 'replay'].includes(String(status?.mode || '').toLowerCase());
    elements.replayButton.hidden = !replayMode;
    elements.replayPlayButton.hidden = !replayMode;
    elements.replayPauseButton.hidden = !replayMode;
    elements.relativeVolume.hidden = !relativeVolumeMode;
    // The rewind pane lives in this slot, so the slot is present for the whole
    // session rather than appearing when a rewind starts.
    elements.replayMarketPanel.hidden = !paneSlotReserved();
    elements.replayMarketPanel.setAttribute('aria-label', `${replayMode ? 'Replay' : 'Live'} one-minute price and volume chart`);
    elements.replayChartEmpty.textContent = replayMode ? 'START REPLAY TO BUILD THE CHART' : 'WAITING FOR LIVE MINUTE BARS';
    // After the chart's own empty state, so a rewind-only slot keeps its hint.
    applyRewindSlot();
    applyWorkspaceClasses();
    state.dirtyReplayChart = true;
    if (replayMode) updateReplayControls({ ...(state.replay || {}), state: String(status?.state || '').toLowerCase(), message: status?.message });
  }

  function updateHistory(history) {
    const current = elements.historySelect.value;
    elements.historySelect.replaceChildren();
    for (const symbol of history) {
      const option = document.createElement('option');
      option.value = symbol;
      option.textContent = symbol;
      elements.historySelect.append(option);
    }
    elements.historySelect.value = history.includes(current) ? current : state.symbol;
  }

  async function updateCompanyName(symbol) {
    const label = elements.companyName;
    if (!label || !symbol || companyLookup?.symbol === symbol) return;
    companyLookup?.controller.abort();
    companyLookup = null;
    const cached = companyNames.get(symbol) || '';
    label.textContent = label.title = cached;
    if (companyNames.has(symbol)) return;

    const lookup = {symbol, controller: new AbortController()};
    companyLookup = lookup;
    try {
      const response = await fetch('/api/company-name?symbol=' + encodeURIComponent(symbol), {signal: lookup.controller.signal});
      if (!response.ok) return;
      const {name} = await response.json();
      if (companyLookup !== lookup) return;
      const text = String(name || '').trim();
      companyNames.set(symbol, text);
      label.textContent = label.title = text;
    } catch {
      // Ticker changes and reference-data failures should leave the tape usable.
    } finally {
      if (companyLookup === lookup) companyLookup = null;
    }
  }

  async function switchSymbol(rawSymbol, record = true) {
    const symbol = String(rawSymbol || '').trim().toUpperCase();
    if (!/^[A-Z0-9.-]{1,16}$/.test(symbol)) {
      elements.tickerInput.focus();
      elements.tickerInput.select();
      return;
    }
    elements.tickerInput.value = symbol;
    // Never leave the trader looking at another symbol's past.
    returnToLive('symbol change');
    if (record) pushNavigation(symbol, true);
    try {
      const response = await fetch('/api/ticker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol })
      });
      if (!response.ok) throw new Error(await response.text());
    } catch (error) {
      setConnection({ state: 'error', connected: false, message: error.message });
    }
  }

  function pushNavigation(symbol, force) {
    if (!force && state.navIndex >= 0 && state.navSymbols[state.navIndex] === symbol) return;
    if (state.navIndex >= 0 && state.navSymbols[state.navIndex] === symbol) return;
    state.navSymbols = state.navSymbols.slice(0, state.navIndex + 1);
    state.navSymbols.push(symbol);
    if (state.navSymbols.length > 50) state.navSymbols.shift();
    state.navIndex = state.navSymbols.length - 1;
    updateNavButtons();
  }

  function updateNavButtons() {
    elements.historyBack.disabled = state.navIndex <= 0;
    elements.historyForward.disabled = state.navIndex < 0 || state.navIndex >= state.navSymbols.length - 1;
  }

  // True whenever the pane beside the tape tool is present: for replay, for the
  // live market chart, or because Live Rewind reserved it at startup.
  function paneSlotReserved() {
    return state.status?.mode === 'replay' || state.marketChartEnabled || state.rewindPaneAvailable;
  }

  // Every workspace class is toggled here rather than rebuilt from scratch, so no
  // caller can silently drop one. Rebuilding the list is what previously
  // collapsed the reserved rewind pane on any settings change.
  function applyWorkspaceClasses() {
    const replayMode = state.status?.mode === 'replay';
    const showChart = state.settings ? state.settings.showChart : true;
    const showTape = state.settings ? state.settings.showTape : true;
    const workspace = elements.workspace;
    workspace.classList.toggle('replay-mode', replayMode);
    workspace.classList.toggle('market-chart-mode', paneSlotReserved());
    workspace.classList.toggle('both-hidden', !showChart && !showTape);
    workspace.classList.toggle('chart-hidden', !showChart && showTape);
    workspace.classList.toggle('tape-hidden', showChart && !showTape);
    chartTools.setLayout(showChart, showTape);
  }

  function applyLayout() {
    if (!state.settings) return;
    const { showSize } = state.settings;
    applyWorkspaceClasses();
    syncStudyControls();
    elements.replayMarketPanel.hidden = !paneSlotReserved();
    applyRewindSlot();
    elements.tapePanel.classList.toggle('hide-size', !showSize);
    ensureTapePool();
    state.dirtyChart = true;
    state.dirtyReplayChart = true;
    state.dirtyDayContext = true;
    state.dirtyTape = true;
  }

  function syncControlValues() {
    const settings = state.settings;
    const preset = ['1', '10', '100', '1000'].includes(String(settings.tickSize)) ? String(settings.tickSize) : 'custom';
    elements.tickSelect.value = preset;
    elements.customTicks.value = settings.customTicks;
    elements.visibleBars.value = settings.visibleBars;
    elements.tapeRowCount.value = settings.tapeRows;
    elements.showChart.checked = settings.showChart;
    elements.showTape.checked = settings.showTape;
    elements.showSize.checked = settings.showSize;
    elements.showAbsorption.checked = settings.showAbsorption;
    elements.showFiveMinuteBoxes.checked = settings.showFiveMinuteBoxes;
    elements.showMinuteVolume.checked = settings.showMinuteVolume;
    elements.showBarRVOL.checked = settings.showBarRVOL;
    elements.showDailyExtension.checked = settings.showDailyExtension;
    syncStudyControls();
    elements.masterVolume.value = settings.audio.masterVolume;
    elements.tapeRateEnabled.checked = settings.audio.tapeRateEnabled;
    elements.tapeRateVolume.value = settings.audio.tapeRateVolume;
    elements.minimumGain.value = settings.audio.minimumGain;
    elements.buyPitch.value = settings.audio.buyPitchHz;
    elements.sellPitch.value = settings.audio.sellPitchHz;
    elements.soundDuration.value = settings.audio.durationMS;
    elements.largeSize.value = settings.audio.largeSize;
    elements.largeBoost.value = settings.audio.largeBoost;
    elements.maxVoices.value = settings.audio.maxVoices;
    updateControlOutputs();
    updateSoundButton();
  }

  function updateControlOutputs() {
    if (!state.settings) return;
    elements.masterValue.textContent = `${Math.round(state.settings.audio.masterVolume * 100)}%`;
    elements.tapeRateVolumeValue.textContent = `${Math.round(state.settings.audio.tapeRateVolume * 100)}%`;
    elements.minimumGainValue.textContent = `${Math.round(state.settings.audio.minimumGain * 100)}%`;
    elements.buyPitchValue.textContent = `${state.settings.audio.buyPitchHz} Hz`;
    elements.sellPitchValue.textContent = `${state.settings.audio.sellPitchHz} Hz`;
    elements.durationValue.textContent = `${state.settings.audio.durationMS} ms`;
    elements.largeBoostValue.textContent = `${Number(state.settings.audio.largeBoost).toFixed(1)}x`;
  }

  function updateSoundButton() {
    elements.soundButton.className = 'sound-button';
    if (!audio.ready) {
      elements.soundButton.textContent = audio.starting ? 'SOUND ...' : audio.enabled ? 'SOUND START' : 'SOUND OFF';
      if (!audio.enabled) elements.soundButton.classList.add('muted');
      return;
    }
    elements.soundButton.textContent = audio.enabled ? 'SOUND ON' : 'SOUND OFF';
    elements.soundButton.classList.add(audio.enabled ? 'active' : 'muted');
  }

  function commitSettings(rebuild = false) {
    saveSettings();
    applyLayout();
    audio.sync();
    updateControlOutputs();
    if (rebuild) rebuildBars();
  }

  function bindControls() {
    for (const input of indicatorSwitches) {
      input.addEventListener('change', () => {
        if (!state.settings) return;
        state.settings[input.dataset.indicator] = input.checked;
        commitSettings();
        if (input.checked && audio.enabled && !audio.ready) void audio.start();
      });
    }
    indicatorPanel.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open' || CSS.supports('left: anchor(left)')) return;
      const rect = indicatorsButton.getBoundingClientRect();
      indicatorPanel.style.top = (rect.bottom + 4) + 'px';
      indicatorPanel.style.left = Math.max(6, Math.min(rect.left, window.innerWidth - 273)) + 'px';
    });
    for (const [button, key] of minuteStudyButtons) {
      button.addEventListener('click', () => {
        if (!state.settings) return;
        state.settings[key] = !state.settings[key];
        syncControlValues();
        commitSettings(false);
      });
    }
    elements.gexOverlayScope.addEventListener('change', () => {
      const dte = Number(elements.gexOverlayScope.value);
      if (!state.settings || ![30, 60, 120].includes(dte)) return;
      state.settings.gexOverlayMaxDTE = dte;
      commitSettings(false);
    });
    elements.replayChart.addEventListener('pointermove', event => {
      const rect = elements.replayChart.getBoundingClientRect();
      minuteHoverPoint = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      // Motion within one box only moves the crosshair. Repaint the candles
      // when the highlight changes, even when the replay is paused.
      if (fiveMinuteBoxAt(fiveMinuteBoxes, minuteHoverPoint) !== highlightedBox) state.dirtyReplayChart = true;
      updateGEXHover();
    });
    function clearMinuteHover() {
      minuteHoverPoint = null;
      elements.replayChart.title = '';
      if (highlightedBox) state.dirtyReplayChart = true;
    }
    elements.replayChart.addEventListener('pointerleave', clearMinuteHover);
    elements.replayChart.addEventListener('pointercancel', clearMinuteHover);
    window.addEventListener('blur', clearMinuteHover);
    const moveDayMap = (event) => {
      if (event.target.closest('.day-context-modes')) return;
      elements.dayContext.classList.remove(...DAY_MAP_CORNERS.filter(Boolean));
      state.dayMapCorner = (state.dayMapCorner + 1) % DAY_MAP_CORNERS.length;
      const cornerClass = DAY_MAP_CORNERS[state.dayMapCorner];
      if (cornerClass) elements.dayContext.classList.add(cornerClass);
      elements.dayContext.dataset.corner = DAY_MAP_CORNER_NAMES[state.dayMapCorner];
      state.dirtyReplayChart = true;
    };
    elements.dayContext.addEventListener('click', moveDayMap);
    elements.dayContextCanvas.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      moveDayMap(event);
    });
    elements.dayContextDaily.addEventListener('click', () => selectDayMap('daily'));
    elements.dayContextIntraday.addEventListener('click', () => selectDayMap('intraday'));
    elements.minuteChartTab.addEventListener('click', () => selectMarketChart('minute'));
    elements.dailyChartTab.addEventListener('click', () => selectMarketChart('daily'));
    elements.tickerForm.addEventListener('submit', (event) => {
      event.preventDefault();
      switchSymbol(elements.tickerInput.value, true);
      elements.tickerInput.select();
    });
    elements.tickerInput.addEventListener('focus', () => elements.tickerInput.select());
    elements.externalReplayBadge.addEventListener('click', async () => {
      // Ordinary replay transport is intentionally a manual action and the
      // server detaches ownership before applying it.
      await replayAction({ action: 'pause' }).catch(() => {});
      await refreshExternalReplayStatus();
    });
    elements.historySelect.addEventListener('change', () => switchSymbol(elements.historySelect.value, true));
    elements.historyBack.addEventListener('click', () => {
      if (state.navIndex <= 0) return;
      state.navIndex--;
      updateNavButtons();
      switchSymbol(state.navSymbols[state.navIndex], false);
    });
    elements.historyForward.addEventListener('click', () => {
      if (state.navIndex >= state.navSymbols.length - 1) return;
      state.navIndex++;
      updateNavButtons();
      switchSymbol(state.navSymbols[state.navIndex], false);
    });
    elements.tickSelect.addEventListener('change', () => {
      if (!state.settings) return;
      if (elements.tickSelect.value === 'custom') {
        state.settings.tickSize = state.settings.customTicks;
        syncControlValues();
        elements.dialog.showModal();
        setTimeout(() => { elements.customTicks.focus(); elements.customTicks.select(); }, 0);
      } else {
        state.settings.tickSize = Number(elements.tickSelect.value);
        commitSettings(true);
        postUIEvent('tick_size', state.settings.tickSize);
      }
    });
    elements.soundButton.addEventListener('click', async () => {
      if (!audio.ready) {
        audio.enabled = true;
        if (state.settings) state.settings.audio.enabled = true;
        await audio.start();
      } else {
        audio.setEnabled(!audio.enabled);
      }
    });
    elements.controlsButton.addEventListener('click', () => elements.dialog.showModal());
    elements.replayButton.addEventListener('click', async () => {
      elements.replayDialog.showModal();
      await refreshReplayRange();
    });
    elements.replayPlayButton.addEventListener('click', async () => {
      await replayAction({ action: 'resume' });
    });
    elements.replayPauseButton.addEventListener('click', async () => {
      await replayAction({ action: 'pause' });
    });
    elements.replayProvider.addEventListener('change', refreshReplayRange);
    elements.replaySource.addEventListener('change', refreshReplayRange);
    elements.replayStartButton.addEventListener('click', async () => {
      const startUS = inputToUS(elements.replayStart.value);
      const endUS = inputToUS(elements.replayEnd.value);
      await replayAction({
        action: 'start', symbol: state.symbol, provider: elements.replayProvider.value,
        source: elements.replaySource.value, start_us: startUS, end_us: endUS,
        speed: Number(elements.replaySpeed.value)
      });
    });
    elements.replayPause.addEventListener('click', async () => {
      await replayAction({ action: state.replay?.state === 'paused' ? 'resume' : 'pause' });
    });
    elements.replayStop.addEventListener('click', async () => { await replayAction({ action: 'stop' }); });
    elements.replaySeekButton.addEventListener('click', async () => {
      await replayAction({ action: 'seek', target_us: inputToUS(elements.replaySeek.value) });
    });
    elements.resetControls.addEventListener('click', () => {
      state.settings = structuredClone(state.defaults);
      autoTrendlines.setEnabled(true);
      audio.enabled = state.settings.audio.enabled;
      syncControlValues();
      commitSettings(true);
      if (panelHost) {
        panelHost.settings = state.settings.panels;
        panelHost.swap('tape-pressure');
      lowerPanelHost.settings = state.settings.panels;
      lowerPanelHost.swap(state.settings.panels.slots.lowerAnalytics.activePanelId);
      }
    });

    elements.customTicks.addEventListener('change', () => {
      state.settings.customTicks = clampInt(elements.customTicks.value, 1, 100000, 1);
      state.settings.tickSize = state.settings.customTicks;
      elements.tickSelect.value = ['1', '10', '100', '1000'].includes(String(state.settings.tickSize)) ? String(state.settings.tickSize) : 'custom';
      commitSettings(true);
      postUIEvent('tick_size', state.settings.tickSize);
    });
    elements.visibleBars.addEventListener('change', () => {
      state.settings.visibleBars = clampInt(elements.visibleBars.value, 20, 4000, 360);
      commitSettings(false);
    });
    elements.tapeRowCount.addEventListener('change', () => {
      state.settings.tapeRows = clampInt(elements.tapeRowCount.value, 10, 300, 90);
      commitSettings(false);
    });
    for (const [element, key] of [[elements.showAbsorption, 'showAbsorption'], [elements.showFiveMinuteBoxes, 'showFiveMinuteBoxes'], [elements.showChart, 'showChart'], [elements.showTape, 'showTape'], [elements.showSize, 'showSize'], [elements.showMinuteVolume, 'showMinuteVolume'], [elements.showBarRVOL, 'showBarRVOL'], [elements.showDailyExtension, 'showDailyExtension']]) {
      element.addEventListener('change', () => { state.settings[key] = element.checked; commitSettings(false); });
    }
    elements.tapeRateEnabled.addEventListener('change', async () => {
      state.settings.audio.tapeRateEnabled = elements.tapeRateEnabled.checked;
      commitSettings(false);
      if (state.settings.audio.tapeRateEnabled && !audio.ready) await audio.start();
    });
    const audioBindings = [
      [elements.masterVolume, 'masterVolume', Number], [elements.tapeRateVolume, 'tapeRateVolume', Number],
      [elements.minimumGain, 'minimumGain', Number],
      [elements.buyPitch, 'buyPitchHz', Number],
      [elements.sellPitch, 'sellPitchHz', Number], [elements.soundDuration, 'durationMS', Number],
      [elements.largeSize, 'largeSize', Number], [elements.largeBoost, 'largeBoost', Number],
      [elements.maxVoices, 'maxVoices', Number]
    ];
    for (const [element, key, parser] of audioBindings) {
      element.addEventListener('input', () => {
        state.settings.audio[key] = parser(element.value);
        commitSettings(false);
      });
    }
    elements.rewindTicks.addEventListener('change', () => {
      // The rewind pane's granularity is independent of live: re-aggregating the
      // same seconds more finely is the point of the feature.
      state.rewind.tickSize = clampInt(elements.rewindTicks.value, 1, 100000, 1);
      state.rewind.scale = null;
      state.rewind.dirty = true;
      markRewindInteraction();
    });
    elements.rewindSpeed.addEventListener('change', () => {
      state.rewind.speed = clampNumber(elements.rewindSpeed.value, 0.25, 2, 1);
      markRewindInteraction();
    });
    elements.rewindPlay.addEventListener('click', toggleRewindPlayback);
    elements.rewindStepBack.addEventListener('click', () => stepRewind(-1));
    elements.rewindStepForward.addEventListener('click', () => stepRewind(1));
    elements.rewindExit.addEventListener('click', () => returnToLive('exit'));
    elements.rewindPanel.addEventListener('pointerdown', markRewindInteraction);

    document.addEventListener('keydown', (event) => {
      if (indicatorPanel.matches(':popover-open')) return;
      const editing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '');
      if (event.key === '/' && !editing) {
        event.preventDefault();
        elements.tickerInput.focus();
        return;
      }
      // Every shortcut stays inert while an input or select has focus.
      if (editing || event.altKey || event.metaKey) return;
      if (event.key === 'Escape') {
        if (state.rewind.active) {
          event.preventDefault();
          // Once the trader has deliberately paused, only the visible LIVE
          // control dismisses the pane. This prevents an incidental shortcut
          // from discarding the held replay position.
          if (!state.rewind.holdForLiveClick) returnToLive('escape');
        }
        return;
      }
      if (event.key === 'ArrowLeft') {
        if (!rewindEnabled()) return;
        event.preventDefault();
        const depth = event.ctrlKey ? REWIND_DEPTHS.ctrl : event.shiftKey ? REWIND_DEPTHS.shift : REWIND_DEPTHS.plain;
        void enterRewind(depth);
        return;
      }
      if (!state.rewind.active) return;
      if (event.key === ' ') {
        event.preventDefault();
        toggleRewindPlayback();
        return;
      }
      if (event.key === ',' || event.key === '.') {
        event.preventDefault();
        stepRewind(event.key === ',' ? -1 : 1);
      }
    });
  }

  // externalBadge is pure so the badge contract can be checked without a
  // controller attached. The tape may never look current while fast-follow
  // suppression is on, and an audio-locked session may never read as FOLLOWING.
  // The badge is a compact toolbar chip, so it carries the market clock alone.
  // The replay range picker keeps its own dated format.
  function formatExternalClock(value) {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(new Date(Number(value) / 1000));
  }

  function externalBadge(control, audioReady, audioEnabled, fallbackSymbol) {
    const state = String(control?.state || '').toLowerCase();
    const attached = Boolean(control?.attached);
    // A controller whose first cue is rejected never attaches. Those states still
    // have to reach the operator, or a refused cue looks like nothing happened.
    const reportedWhileUnattached = ['detached', 'data_incomplete', 'error', 'cueing'];
    if (!attached && !reportedWhileUnattached.includes(state)) {
      return { visible: false, label: '', text: '', suppressed: false };
    }
    if (!attached && state === 'detached') {
      return { visible: true, label: 'DETACHED', text: 'EXTERNAL REPLAY · DETACHED', suppressed: false };
    }
    const fast = Boolean(control?.fast_follow);
    let label = state.replaceAll('_', ' ').toUpperCase();
    if (control?.error && state === 'error') label = `ERROR · ${String(control.error).toUpperCase()}`;
    else if (!fast && audioEnabled && !audioReady && (state === 'following' || state === 'paused')) label = 'AUDIO LOCKED';
    const at = Number(control?.target_us) > 0 ? formatExternalClock(Number(control.target_us)) : '--:--:--';
    const symbol = control?.symbol || fallbackSymbol || '';
    return {
      visible: true, label, suppressed: fast,
      text: `EXTERNAL REPLAY · ${symbol} · ${at} · ${label}`
    };
  }

  async function refreshExternalReplayStatus() {
    try {
      const response = await fetch('/api/external-replay/status', { cache: 'no-store' });
      if (!response.ok) return;
      const payload = await response.json();
      const control = payload.control || {};
      if(state.status?.mode==='replay')plan.history(control);
      const audioEnabled = state.settings?.audio?.enabled !== false;
      const badge = externalBadge(control, audio.ready, audioEnabled, state.symbol);
      elements.externalReplayBadge.hidden = !badge.visible;
      elements.tapePanel.classList.toggle('fast-follow', badge.suppressed);
      elements.externalReplayBadge.classList.toggle('fast', badge.suppressed);
      elements.externalReplayBadge.classList.toggle('locked', badge.label === 'AUDIO LOCKED');
      elements.externalReplayBadge.classList.toggle('alert', badge.label.startsWith('ERROR') || badge.label === 'DATA INCOMPLETE');
      const targetUS = Number(control.target_us) || 0;
      if (control.attached && targetUS && targetUS !== state.externalTargetUS) {
        state.externalTargetUS = targetUS;
        refreshReplayRange(false).catch(() => {});
      }
      if (badge.visible) elements.externalReplayBadge.textContent = badge.text;
      reportAudioReadiness(Boolean(payload.enabled));
    } catch (_) {}
  }

  // A controller cannot see whether this tab has unlocked Web Audio, so the tab
  // says so itself. Only the newest report is kept server side.
  function reportAudioReadiness(enabled) {
    if (!enabled) return;
    const ready = Boolean(audio.ready && audio.enabled);
    if (ready === state.reportedAudioReady && state.reportedAudioAt && Date.now() - state.reportedAudioAt < 3000) return;
    state.reportedAudioReady = ready;
    state.reportedAudioAt = Date.now();
    fetch('/api/external-replay/ui', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio_ready: ready })
    }).catch(() => {});
  }

  // Fire and forget: a display change is recorded on the receipt timeline so a
  // later rewind or replay can restore the view the trader was looking at.
  function postUIEvent(kind, value) {
    if (!['live'].includes(String(state.status?.mode || '').toLowerCase())) return;
    void fetch('/api/ui-event', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, symbol: state.symbol, value: Number(value) || 0 })
    }).catch(() => {});
  }

  let replayRangeEpoch = 0;
  async function refreshReplayRange(updateRangeInputs = true) {
    const ticket = ++replayRangeEpoch, generation = state.streamGeneration, symbol = state.symbol;
    if (typeof updateRangeInputs !== 'boolean') updateRangeInputs = true;
    elements.replayStatus.textContent = 'LOADING RECORDINGS…';
    try {
      const query = new URLSearchParams({
        symbol: state.symbol, source: elements.replaySource.value, provider: elements.replayProvider.value
      });
      const response = await fetch(`/api/replay?${query}`);
      if (!response.ok) throw new Error(await response.text());
      const payload = await response.json();
      if (ticket !== replayRangeEpoch || generation !== state.streamGeneration || symbol !== state.symbol) return;
      state.replay = payload.replay || state.replay;
      replaceReplayMinuteBars(payload.chart_bars, payload.chart_end_us);
      const range = payload.range || {};
      if (!range.start_us || !range.end_us || !range.trades) {
        elements.replayStatus.textContent = `NO ${elements.replayProvider.value.toUpperCase()} ${elements.replaySource.value.toUpperCase()} TRADES FOR ${state.symbol}`;
        return;
      }
      const start = usToInput(range.start_us);
      const end = usToInput(range.end_us);
      if (updateRangeInputs || !elements.replayStart.value) {
        elements.replayStart.value = start;
        elements.replayEnd.value = end;
        elements.replaySeek.value = start.slice(0, 16);
      }
      for (const input of [elements.replayStart, elements.replayEnd, elements.replaySeek]) {
        input.min = start.slice(0, input === elements.replaySeek ? 16 : 19);
        input.max = end.slice(0, input === elements.replaySeek ? 16 : 19);
      }
      elements.replayStatus.textContent = `${formatSize(range.trades)} TRADES · ${formatSize(range.quotes)} QUOTES · ${formatReplayTime(range.start_us)}–${formatReplayTime(range.end_us)}`;
      updateReplayControls(state.replay);
    } catch (error) {
      if (ticket !== replayRangeEpoch || generation !== state.streamGeneration || symbol !== state.symbol) return;
      elements.replayStatus.textContent = String(error.message || error).trim();
    }
  }

  async function replayAction(payload) {
    try {
      const response = await fetch('/api/replay', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
      });
      if (!response.ok) throw new Error(await response.text());
      state.replay = await response.json();
      updateReplayControls(state.replay);
      if (payload.action === 'start' || payload.action === 'seek') await refreshReplayRange(false);
      await refreshExternalReplayStatus();
    } catch (error) {
      elements.replayStatus.textContent = String(error.message || error).trim();
    }
  }

  function updateReplayControls(replay) {
    if (!replay) return;
    state.replay = replay;
    const paused = replay.state === 'paused';
    elements.replayPause.textContent = paused ? 'RESUME' : 'PAUSE';
    elements.replayPause.classList.toggle('active', paused);
    elements.replayPause.disabled = !['replaying', 'paused'].includes(replay.state);
    elements.replayStop.disabled = !['replaying', 'paused'].includes(replay.state);
    elements.replayPlayButton.disabled = !paused;
    elements.replayPauseButton.disabled = replay.state !== 'replaying';
    if (replay.message) elements.replayStatus.textContent = `${String(replay.state || '').toUpperCase()} · ${replay.message}`;
  }

  function inputToUS(value) {
    const milliseconds = new Date(value).getTime();
    return Number.isFinite(milliseconds) ? Math.round(milliseconds * 1000) : 0;
  }

  function usToInput(value) {
    const date = new Date(Number(value) / 1000);
    const pad = (number) => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  }

  function formatReplayTime(value) {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(new Date(Number(value) / 1000));
  }

  function updateQuoteText() {
    const bid = state.quote.bid > 0 ? formatPrice(state.quote.bid) : '--';
    const ask = state.quote.ask > 0 ? formatPrice(state.quote.ask) : '--';
    const bidSize = state.quote.bid_size >= 0 && state.quote.bid > 0 ? formatSize(state.quote.bid_size) : '--';
    const askSize = state.quote.ask_size >= 0 && state.quote.ask > 0 ? formatSize(state.quote.ask_size) : '--';
    elements.bestBid.textContent = bid;
    elements.bestAsk.textContent = ask;
    elements.bestBidSize.textContent = `× ${bidSize}`;
    elements.bestAskSize.textContent = `× ${askSize}`;
    const hasSpread = state.quote.ask > 0 && state.quote.bid > 0 && state.quote.ask >= state.quote.bid;
    const spread = hasSpread ? state.quote.ask - state.quote.bid : 0;
    const spreadCents = spread * 100;
    elements.nbboSpread.textContent = hasSpread ? `${spreadCents.toFixed(1).replace(/\.0$/, '')}¢` : '--';
    elements.nbboSpreadDollars.textContent = hasSpread ? `$${formatPrice(spread)}` : '--';
    elements.nbbo.title = hasSpread ? `NBBO spread ${formatPrice(spread)}` : 'National best bid and offer';
    elements.nbbo.setAttribute('aria-label', `Best bid ${bid}, size ${bidSize}; best ask ${ask}, size ${askSize}${hasSpread ? `; spread ${formatPrice(spread)}` : ''}`);
    elements.quoteText.textContent = `BID ${bid} / ASK ${ask}`;
    updateLastPrice();
  }

  function updateLastPrice() {
    const last = selectLastPrice(state.lastPriceTrade, state.quote);
    elements.lastPrice.textContent = last ? formatPrice(last.p) : '--';
    updatePriceChange(last?.p, state.quote.previous_close);
    updateDailyExtension(last);
  }

  function updateDailyExtension(last) {
    const visible = state.settings?.showDailyExtension !== false;
    elements.dailyExtensionReadout.hidden = !visible;
    if (!visible) return;
    const clockUS = serverNowUS(performance.now());
    const session = easternMinuteParts(clockUS)?.day;
    const lastSession = last?.t ? easternMinuteParts(Number(last.t) * 1000)?.day : '';
    // A yesterday snapshot, pending seek or future timestamp is not today's
    // developing candle. Show unavailable until this session has a LAST.
    const price = session && lastSession === session && Number(last.t) * 1000 <= clockUS && !state.pendingReplayReset ? Number(last.p) : NaN;
    const value = dailyExtension(state.dailyMap.bars, session || '', price);
    const labels = dailyExtensionLabels(value);
    elements.dailyRunValue.textContent = labels.run;
    elements.dailyRunValue.title = labels.runTitle;
    elements.dailyRunValue.className = value.days >= 3 ? 'daily-emphasis' : '';
    elements.dailyRunValue.dataset.tone = value.direction > 0 ? 'up' : value.direction < 0 ? 'down' : 'neutral';
    elements.dailyBBValue.textContent = labels.band;
    elements.dailyBBValue.title = labels.bandTitle;
    elements.dailyBBValue.className = value.extension ? 'daily-emphasis' : '';
    elements.dailyBBValue.dataset.tone = value.extension > 0 ? 'up' : value.extension < 0 ? 'down' : 'neutral';
    elements.dailyExtensionReadout.setAttribute('aria-label', `Daily run ${labels.run}. Daily Bollinger extension ${labels.band}. Asterisk includes today, developing.`);
  }

  function updateRelativeVolume(nowUS) {
    const metric = calculateCandleRVOL(state.minuteBars, nowUS);
    elements.relativeVolume.classList.remove('building', 'quiet', 'normal', 'elevated', 'surge');
    if (!metric) {
      elements.relativeVolume.classList.add('building');
      elements.relativeVolumeValue.textContent = '--';
      elements.relativeVolumeState.textContent = 'BUILDING';
      elements.relativeVolume.style.setProperty('--rvol-width', '0%');
      elements.relativeVolume.setAttribute('aria-label', 'Relative volume pace is building its recent-candle baseline.');
      return;
    }

    const level = metric.ratio < 0.75 ? 'quiet' : metric.ratio < 1.25 ? 'normal' : metric.ratio < 2 ? 'elevated' : 'surge';
    elements.relativeVolume.classList.add(level);
    elements.relativeVolumeValue.textContent = `${metric.ratio < 10 ? metric.ratio.toFixed(1) : Math.round(metric.ratio)}×`;
    elements.relativeVolumeState.textContent = level.toUpperCase();
    elements.relativeVolume.style.setProperty('--rvol-width', `${Math.min(100, metric.ratio / 3 * 100)}%`);
    const timing = metric.forming ? `${Math.round(metric.elapsedSeconds)} seconds into the candle` : 'completed candle';
    elements.relativeVolume.setAttribute('aria-label', `Relative volume pace ${metric.ratio.toFixed(2)} times, ${level}; ${timing}; compared with the median volume of ${metric.baselineBars} recent completed candles.`);
  }

  function updateLiveMetrics(now) {
    ensureDailyMapHistory();
    const receiptNowUS = serverNowUS(now);
    if (!document.hidden && state.settings?.showTape && receiptNowUS && ['live', 'massive', 'replay'].includes(state.status?.mode)) {
      momentumHistory.ensure(`${state.symbol}|${state.status.mode}|${state.replay?.generation || 0}|${dailyMapSessionDate()}`, state.symbol);
    }
    const tapeRate = computeTapeRate(liveSource, receiptNowUS);
    elements.tapeRate.textContent = `${tapeRate >= 1000 ? formatSize(tapeRate) : tapeRate}/s`;
    audio.setTapeRate(tapeRate);
    panelHost?.render(receiptNowUS);
    lowerPanelHost?.render(receiptNowUS);
    updateLastPrice();
    elements.streamText.textContent = `${formatSize(state.trades.length)} PRINTS${state.dropped ? ` / ${formatSize(state.dropped)} LAGGED` : ''}`;
    const replayMode = state.status?.mode === 'replay';
    const relativeVolumeMode = ['live', 'massive', 'demo', 'replay'].includes(String(state.status?.mode || '').toLowerCase());
    const replayState = String(state.replay?.state || state.status?.state || '').toLowerCase();
    const replayHasTimeline = replayMode && receiptNowUS && replayState !== 'ready' && replayState !== 'stopped';
    if (relativeVolumeMode) updateRelativeVolume(replayMode ? (replayHasTimeline ? receiptNowUS : 0) : receiptNowUS);
    $('momentumContext').hidden = !relativeVolumeMode;
    if (relativeVolumeMode && receiptNowUS && (!replayMode || replayHasTimeline)) {
      const last = selectLastPrice(state.lastPriceTrade, state.quote);
      // A prior session's print cannot become today's developing daily close.
      const lastParts = last && easternMinuteParts(Number(last.t) * 1000);
      const clockParts = easternMinuteParts(receiptNowUS);
      const price = lastParts?.day === clockParts?.day && Number(last.t) * 1000 <= receiptNowUS ? last.p : NaN;
      momentumView.render(momentumModel.calculate({ bars: state.minuteBars, dailyBars: state.dailyMap.bars,
        nowUS: receiptNowUS, price, priceTimeUS: Number(last?.t) * 1000, source: liveSource, alert: state.alertContext }), state.symbol, state.alertContext);
    } else {
      momentumView.render({ momentum: { ready: false }, tape: { ready: false }, daily: {}, flow: { state: 'BUILD' }, nowUS: receiptNowUS || Date.now() * 1000 }, state.symbol, null);
    }
    const clockDate = replayHasTimeline ? new Date(receiptNowUS / 1000) : new Date();
    const clockValue = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(clockDate);
    const displayedClock = replayMode ? (replayHasTimeline ? clockValue : '--:--:--') : clockValue;
    elements.marketClockLabel.textContent = replayMode ? 'REPLAY TIME' : 'MARKET TIME';
    elements.marketClockTime.textContent = displayedClock;
    elements.marketClock.setAttribute('aria-label', `${replayMode ? 'Replay' : 'New York market'} time ${displayedClock} Eastern Time`);
  }

  // ------------------------------------------------------------- Live Rewind
  //
  // Chase play: reading behind the write head while the write continues. The
  // live tape, its rolling horizons, RVOL, the audio worklet, the SQLite
  // recorder, and the IBKR subscription are all untouched while this runs.
  //
  // The rewind pane emits no audio at all, deliberately. The AudioWorklet is a
  // live-state signal: mixing replayed prints into it during a spike would
  // corrupt the trader's real-time read of the market. The intended ergonomic is
  // ears live, eyes rewound.

  const REWIND_DEPTHS = { plain: 5, shift: 15, ctrl: 30 };
  const REWIND_AUTO_SPEED = 0.25;

  function rewindEnabled() {
    return Boolean(state.rewindConfig?.enabled) && state.rewindPaneAvailable;
  }

  // Nothing is reserved until the pane exists to show it. Without this gate a
  // plain live session with no rewind pane still reserved the whole buffer and
  // mirrored every print for a feature the trader cannot reach.
  function ensureRewindBuffer() {
    if (state.rewind.buffer || !rewindEnabled()) return state.rewind.buffer;
    state.rewind.buffer = new RewindBuffer({
      bufferSeconds: Number(state.rewindConfig.buffer_seconds) || 180,
      maxPrintsPerSecond: Number(state.rewindConfig.max_prints_per_second) || 2000
    });
    state.rewind.source = createRewindSource(state.rewind.buffer, {
      symbol: () => state.symbol,
      fetchRange: async (symbol, fromSeq, toSeq) => {
        const query = new URLSearchParams({ symbol, seq_from: String(fromSeq), seq_to: String(toSeq) });
        const response = await fetch(`/api/tape/range?${query}`);
        if (!response.ok) throw new Error((await response.text()).trim());
        return response.json();
      }
    });
    return state.rewind.buffer;
  }

  // Called from the delivery path. One bounded write per print, no allocation,
  // and no interaction with the live history the tape renders from.
  function feedRewindBuffer(trades) {
    const buffer = ensureRewindBuffer();
    if (!buffer) return;
    for (const trade of trades) buffer.push(trade);
  }

  // Drops the retained events but keeps the columns, for a symbol switch or a
  // reconnect where rewind stays available.
  function discardRewindBuffer() {
    state.rewind.buffer?.reset();
    state.rewind.notice = '';
  }

  // Releases the columns themselves when rewind is not available at all.
  function releaseRewindBuffer() {
    state.rewind.pressurePanel?.unmount?.();
    state.rewind.pressurePanel = null;
    state.rewind.pressureSource = null;
    state.rewind.buffer = null;
    state.rewind.source = null;
    state.rewind.bars = [];
    state.rewind.notice = '';
  }

  async function enterRewind(seconds) {
    if (!rewindEnabled()) return;
    const buffer = ensureRewindBuffer();
    if (!buffer || buffer.count === 0) return;
    clearCrosshairs();
    const rewind = state.rewind;
    // Capture a fixed segment endpoint. At 0.25x a player chasing the moving
    // live head can never catch it; a five-second segment must instead replay
    // the five seconds that existed when the shortcut was pressed, then jump to
    // the current live view.
    const fromUS = rewind.active && rewind.targetUS ? rewind.targetUS : buffer.lastReceivedUS();
    const targetUS = Math.max(buffer.firstReceivedUS(), fromUS - seconds * 1e6);
    if (!rewind.active) {
      rewind.active = true;
      rewind.holdForLiveClick = false;
      rewind.tickSize = Number(elements.rewindTicks.value) || state.settings?.tickSize || 1;
      rewind.scale = null;
      elements.rewindPanel.hidden = false;
    }
    rewind.playbackEndUS = fromUS;
    rewind.completed = false;
    rewind.speed = REWIND_AUTO_SPEED;
    elements.rewindSpeed.value = String(REWIND_AUTO_SPEED);
    setRewindPlaying(false);
    markRewindInteraction();
    if (await seekRewind(targetUS)) setRewindPlaying(true);
  }

  async function seekRewind(targetUS) {
    const rewind = state.rewind;
    const buffer = rewind.buffer;
    if (!rewind.active || !buffer || buffer.count === 0) return false;
    const clamped = Math.min(Math.max(targetUS, buffer.firstReceivedUS()), buffer.lastReceivedUS());
    rewind.targetUS = clamped;
    rewind.targetSeq = rewind.source.seqAtOrBefore(clamped);
    // Only the window actually being read is backfilled. The deepest metric is
    // the 60-second pace baseline, which reaches twice its horizon behind.
    const windowStartUS = clamped - 2 * 60 * 1e6;
    const fromSeq = rewind.source.seqAtOrBefore(windowStartUS) || buffer.firstSeq();
    const token = ++rewind.token;
    const contiguous = await rewind.source.ensure(fromSeq, rewind.targetSeq);
    if (token !== rewind.token || !rewind.active) return false;
    rewind.notice = contiguous ? '' : 'GAP IN THE REWIND RANGE COULD NOT BE BACKFILLED';
    rewind.dirty = true;
    return true;
  }

  function stepRewind(delta) {
    const rewind = state.rewind;
    if (!rewind.active || !rewind.source) return;
    // Print stepping is a deliberate pause just like Space or the PAUSE button.
    rewind.holdForLiveClick = true;
    rewind.completed = false;
    setRewindPlaying(false);
    const nextSeq = rewind.targetSeq + delta;
    const receipt = rewind.source.receivedUSAt(nextSeq);
    if (!receipt) {
      // Sequences are dense in the buffer, so a miss means an edge was reached.
      if (delta > 0) finishRewindSegment(rewind.source.lastReceivedUS());
      return;
    }
    rewind.targetSeq = nextSeq;
    rewind.targetUS = receipt;
    rewind.dirty = true;
    markRewindInteraction();
  }

  function toggleRewindPlayback() {
    const rewind = state.rewind;
    if (!rewind.active) return;
    if (rewind.playing) {
      // A manual pause latches the pane. Resuming does not clear the latch: when
      // this segment finishes it waits at the endpoint until LIVE is clicked.
      rewind.holdForLiveClick = true;
      rewind.completed = false;
      setRewindPlaying(false);
    } else {
      setRewindPlaying(true);
    }
    markRewindInteraction();
    rewind.dirty = true;
  }

  function setRewindPlaying(playing) {
    const rewind = state.rewind;
    rewind.playing = Boolean(playing);
    rewind.lastFrameMS = performance.now();
    elements.rewindPlay.textContent = rewind.playing ? 'PAUSE' : 'PLAY';
    elements.rewindPlay.classList.toggle('active', rewind.playing);
  }

  function markRewindInteraction() {
    state.rewind.lastInteractionMS = performance.now();
  }

  // A trader stranded in the past while the market moves is a real financial
  // risk, so every exit path leads back to live.
  function returnToLive(reason = '') {
    const rewind = state.rewind;
    if (!rewind.active) return;
    clearCrosshairs();
    rewind.active = false;
    rewind.playing = false;
    rewind.targetSeq = 0;
    rewind.targetUS = 0;
    rewind.playbackEndUS = 0;
    rewind.holdForLiveClick = false;
    rewind.completed = false;
    rewind.token++;
    rewind.notice = '';
    elements.rewindPanel.hidden = true;
    elements.rewindPlay.textContent = 'PLAY';
    elements.rewindPlay.classList.remove('active');
    elements.rewindNotice.hidden = true;
    if (reason) elements.rewindBadge.textContent = 'LIVE';
    updateRewindIdleHint();
  }

  function finishRewindSegment(endpointUS = 0) {
    const rewind = state.rewind;
    if (rewind.holdForLiveClick) {
      const endpoint = endpointUS || rewind.playbackEndUS || rewind.targetUS;
      rewind.targetUS = endpoint;
      rewind.targetSeq = rewind.source.seqAtOrBefore(endpoint) || rewind.targetSeq;
      rewind.completed = true;
      setRewindPlaying(false);
      rewind.dirty = true;
      return;
    }
    returnToLive('replay complete');
  }

  function advanceRewindPlayback(nowMS) {
    const rewind = state.rewind;
    if (!rewind.active || !rewind.playing) return;
    const elapsedMS = Math.max(0, nowMS - (rewind.lastFrameMS || nowMS));
    rewind.lastFrameMS = nowMS;
    const advanced = rewind.targetUS + elapsedMS * 1000 * rewind.speed;
    const endpoint = rewind.playbackEndUS || rewind.buffer.lastReceivedUS();
    if (advanced >= endpoint) {
      rewind.targetUS = endpoint;
      rewind.targetSeq = rewind.source.seqAtOrBefore(endpoint) || rewind.targetSeq;
      finishRewindSegment(endpoint);
      return;
    }
    rewind.targetUS = advanced;
    rewind.targetSeq = rewind.source.seqAtOrBefore(advanced) || rewind.targetSeq;
    rewind.dirty = true;
  }

  function drawRewindPane() {
    const rewind = state.rewind;
    if (!rewind.active || !rewind.source || !rewind.targetSeq) return;
    const source = rewind.source;
    const nowUS = rewind.targetUS;
    // Anchored on a real live bar boundary, so the pane reproduces the live bar
    // phase whenever the tick sizes agree. An offset back from the target would
    // start mid-bar and shift every bar in the pane against live.
    const fromSeq = rewindWindowStart({
      liveBars: state.bars, liveTickSize: state.settings?.tickSize || 1, tickSize: rewind.tickSize,
      targetSeq: rewind.targetSeq, floorSeq: source.firstSeq(),
      visibleBars: state.settings?.visibleBars || 360
    });
    rewind.bars = aggregateTickBars(source, fromSeq, rewind.targetSeq, rewind.tickSize);
    drawTickChart(rewindChartTarget);

    if (!rewind.pressurePanel || rewind.pressureSource !== source) {
      rewind.pressurePanel?.unmount?.();
      rewind.pressureSource = source;
      rewind.pressurePanel = createTapePressureInstance(rewindRollingPanel, {
        source, blankWhenTruncated: true,
        format: { size: formatSize, signedPercent: formatSignedPercent, signed: formatSigned, rate: formatRate, tickChange: formatTickChange, relativePace: formatRelativePace }
      });
    }
    rewind.pressurePanel.render(nowUS);
    const behindSeconds = (source.lastReceivedUS() - nowUS) / 1e6;
    elements.rewindBadge.textContent = `REWIND −${behindSeconds.toFixed(1)}s`;
    elements.rewindBadge.setAttribute('aria-label', `Rewound ${behindSeconds.toFixed(1)} seconds behind live`);
    elements.rewindRate.textContent = `${formatRate(computeTapeRate(source, nowUS))}/s`;
    const quote = source.quoteAt(rewind.targetSeq);
    elements.rewindBid.textContent = quote.bid > 0 ? formatPrice(quote.bid) : '--';
    elements.rewindAsk.textContent = quote.ask > 0 ? formatPrice(quote.ask) : '--';
    const event = source.at(rewind.targetSeq);
    elements.rewindLast.textContent = event ? formatPrice(event.p) : '--';
    elements.rewindClockTime.textContent = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(new Date(nowUS / 1000));
    const retained = source.retainedSeconds();
    const shortfall = retained + 1 < (Number(state.rewindConfig?.buffer_seconds) || 180);
    const held = rewind.completed
      ? 'REPLAY COMPLETE · ← REPLAY AGAIN · CLICK LIVE TO EXIT'
      : rewind.holdForLiveClick && !rewind.playing
        ? 'PAUSED · ← REPLAY AGAIN · CLICK LIVE TO EXIT'
        : rewind.holdForLiveClick
          ? 'PAUSE LATCHED · CLICK LIVE TO EXIT WHEN COMPLETE'
          : '';
    const notice = rewind.notice || held || (shortfall ? `REWIND BUFFER ${retained.toFixed(0)}s` : '');
    elements.rewindNotice.textContent = notice;
    elements.rewindNotice.hidden = !notice;
  }

  // When the slot is reserved for rewind alone, the one-minute chart furniture
  // stays out of it and the empty state explains the shortcuts instead.
  function applyRewindSlot() {
    const rewindOnly = state.rewindPaneAvailable && !state.marketChartEnabled;
    elements.replayChart.hidden = rewindOnly || state.marketChartView === 'daily';
    elements.dailyChart.hidden = rewindOnly || state.marketChartView !== 'daily';
    elements.dayContext.hidden = rewindOnly || state.marketChartView === 'daily';
    document.querySelector('.market-chart-tabs').hidden = rewindOnly;
    document.querySelector('.replay-chart-legend').hidden = rewindOnly;
    if (rewindOnly) updateRewindIdleHint();
  }

  function updateRewindIdleHint() {
    if (!rewindEnabled() || state.marketChartEnabled) return;
    elements.replayChartEmpty.textContent = 'LIVE REWIND READY · ← 5s · SHIFT+← 15s · CTRL+← 30s';
    elements.replayChartEmpty.classList.remove('hidden');
    elements.replayChartEmpty.hidden = false;
  }

  let lastPaintMS = 0;
  function syncStudyControls() {
    if (!state.settings) return;
    indicatorsButton.disabled = false;
    indicatorsButton.hidden = state.marketChartView !== 'minute';
    if ((indicatorsButton.hidden || !state.settings.showChart) && indicatorPanel.matches(':popover-open')) indicatorPanel.hidePopover();
    for (const input of indicatorSwitches) input.checked = state.settings[input.dataset.indicator];
    $('reversalStatus').hidden = !state.settings.showReversals;
    if (!state.settings.showBarRVOL || !state.settings.showChart || state.marketChartView !== 'minute') updateBarRVOLStatus('');
    for (const [button, key, label] of minuteStudyButtons) {
      const enabled = state.settings[key];
      button.classList.toggle('active', enabled);
      button.setAttribute('aria-pressed', String(enabled));
      button.textContent = `${label} ${enabled ? 'ON' : 'OFF'}`;
      button.hidden = state.marketChartView !== 'minute';
    }
  }

  function updateAbsorptionStatus() {
    const button = elements.absorptionButton;
    if (!state.settings?.showAbsorption) return;
    const warming = !state.absorption?.ready;
    button.textContent = warming ? (state.absorption?.warmup_seconds >= 60 ? 'ABS WAIT' : `ABS ${state.absorption?.warmup_seconds || 0}/60s`) : 'ABS ON';
    button.title = warming ? 'Absorption warming: requires 60 seconds and 100 eligible prints with fresh bid/ask quotes.'
      : 'Volume/volatility adjusted absorption. Green: buyers absorb selling. Red: sellers absorb buying. Hover zones for details. Level 1 inference, not confirmed icebergs. Click to hide.';
  }
  window.__tapeReadingAbsorption = () => ({ enabled: state.settings?.showAbsorption, snapshot: state.absorption,
    zones: absorptionZonesAt(state.absorption, serverNowUS(performance.now())), geometry: state.absorptionGeometry });

  function updateGEXHover() {
    const marker = minuteHoverPoint && state.reversalGeometry.findLast(({x,y}) =>
      Math.abs(minuteHoverPoint.x-x) <= 6 && Math.abs(minuteHoverPoint.y-y) <= 6);
    if (marker) { elements.replayChart.title = reversalDescription(marker.alert); return; }
    const row = minuteHoverPoint && gexOverlayHit(gexOverlayGeometry, minuteHoverPoint.x, minuteHoverPoint.y);
    elements.replayChart.title = row && gexOverlay.view?.usable
      ? gexOverlayDescription(row, gexOverlay.result)
      : (() => { const gb = minuteHoverPoint && gexbotGeometry.find(l=>minuteHoverPoint.x>=l.x && minuteHoverPoint.x<=l.x+l.width && Math.abs(minuteHoverPoint.y-l.y)<14);if(gb)return gb.description; const zone = minuteHoverPoint && absorptionHit(state.absorptionGeometry, minuteHoverPoint.x, minuteHoverPoint.y); return zone ? absorptionDescription(zone) : ''; })();
  }

  function updateGEXStatusText(shown) {
    const view = gexOverlay.view;
    const text = !shown ? '' : view?.usable
      ? `EST. GEX · C+/P−${gexOverlay.comparisons.length ? ` · DOTS ${gexOverlay.comparisons.map(c=>c.minutes+'m').join('/')}` : ' · HISTORY WARMING'}`
      : state.pendingReplayReset ? 'GEX SWITCHING' : view?.label || 'GEX LOADING';
    if (elements.gexOverlayStatus.textContent !== text) elements.gexOverlayStatus.textContent = text;
  }

  let lastGexbotSync=-Infinity;
  function syncGexbot(now) {
    if(now-lastGexbotSync<200)return;lastGexbotSync=now;
    const shown=Boolean(state.settings?.showChart && state.marketChartEnabled && state.marketChartView==='minute' && !state.rewind.active);
    const enabled=shown && state.settings.showGexbotContext && !state.pendingReplayReset && !document.hidden;
    const at=serverNowUS(now)/1000,scope=state.settings?.gexbotScope||'both';
    elements.replayMarketPanel.classList.toggle('gexbot-visible',shown);
    $('gexbotButton').hidden=!shown;$('gexbotScope').hidden=!shown;$('gexbotStrip').hidden=!shown;
    $('gexbotButton').textContent=state.settings?.showGexbotContext?'GB ON':'GB OFF';
    $('gexbotButton').setAttribute('aria-pressed',String(!!state.settings?.showGexbotContext));$('gexbotScope').value=scope;
    gexbot.sync({enabled,symbol:state.symbol,mode:state.status.mode,identity:`${state.streamGeneration}|${state.replay?.generation}|${state.status.epoch}`,replay:['replay','render'].includes(state.status.mode),at});
    const next=enabled?gexbot.view(at,selectLastPrice(state.lastPriceTrade,state.quote)?.p,scope):GexbotContext.model({status:state.settings?.showGexbotContext?'loading':'off'});
    if(JSON.stringify(next)!==JSON.stringify(gexbotView)){gexbotView=next;state.dirtyReplayChart=true;}
    GexbotContext.paintStrip($('gexbotStrip'),gexbotView);
  }
  function syncGEXOverlay(now) {
    const shown = Boolean(state.settings?.showGEXOverlay && state.settings.showChart &&
      state.marketChartEnabled && state.marketChartView === 'minute' && !state.rewind.active);
    elements.gexOverlayControls.hidden = !shown;
    elements.replayMarketPanel.classList.toggle('gex-overlay-visible', shown);
    const enabled = shown && !state.pendingReplayReset && !document.hidden;
    const maxDTE = state.settings?.gexOverlayMaxDTE || 120;
    gexOverlay.sync({ enabled, symbol: state.symbol, generation: state.streamGeneration || 0,
      mode: state.status.mode, status: state.status, clockUS: serverNowUS(now),
      spot: selectLastPrice(state.lastPriceTrade, state.quote)?.p, maxDTE,
      identity: `${state.replay?.generation || 0}|${state.status.epoch || 0}` });
    if ((!enabled || !gexOverlay.view?.usable) && gexOverlayGeometry) {
      gexOverlayGeometry = null;
      updateGEXHover();
    }
    if (elements.gexOverlayScope.value !== String(maxDTE)) elements.gexOverlayScope.value = String(maxDTE);
    const view = gexOverlay.view;
    updateGEXStatusText(shown);
    elements.gexOverlayStatus.title = view?.usable
      ? `${state.symbol}: 0–${maxDTE} days. Estimated dollar hedge adjustment per 1% stock move. Negative amber bars extend left; positive teal bars extend right. Bars and historical dots share one signed scale. Dots: 1m white, 5m blue, 15m purple, 30m yellow. Hover a strike for amounts, changes and exact observation times. Missing lookbacks remain unavailable. Snapshot age ${view.age}s${gexOverlay.result?.replay ? ' · recorded' : ''}. Calls+/puts− assumed, not actual dealer inventory or price targets.`
      : view?.reason || 'Waiting for a complete chain snapshot';
  }

  function updateBarRVOLStatus(text) {
    if (elements.barRVOLStatus.textContent !== text) elements.barRVOLStatus.textContent = text;
  }

  function animationLoop(now) {
    // Coalesce paint work under a dense feed; ingestion still processes every
    // report. Thirty frames per second keeps candles responsive without doing
    // a full history/indicator/canvas pass for every display refresh.
    if (!Number.isFinite(state.renderNowMS) && now-lastPaintMS < 1000/30) { requestAnimationFrame(animationLoop); return; }
    lastPaintMS = now;
    // Rewind is stepped first and drawn on its own dirty flag. It never sets a
    // live dirty flag, so the live canvas keeps its redraw-only-on-change
    // behavior while a rewind is on screen.
    advanceRewindPlayback(now);
    if (state.rewind.active) {
      const autoReturnMS = (Number(state.rewindConfig?.auto_return_seconds) || 20) * 1000;
      if (!state.rewind.playing && !state.rewind.holdForLiveClick &&
          now - state.rewind.lastInteractionMS > autoReturnMS) returnToLive('inactivity');
      else if (state.rewind.dirty) drawRewindPane();
    }
    syncTrendlineVisibility();
    const moveMode=Number.isFinite(state.renderNowMS)?'render':state.status?.mode;
    const moveUS=moveMode==='live'||moveMode==='massive' ? Date.now()*1000 : serverNowUS(now);
    if (moveMinute!==Math.floor(moveUS/6e7)) {
      moveMinute=Math.floor(moveUS/6e7);moveDate=moveUS>0?moveDayET.format(new Date(moveUS/1000)):'';
    }
    expectedMove.sync(state.symbol,moveMode,[state.streamGeneration,state.replay?.generation,state.status?.epoch].join('/'),
      moveDate,moveUS,!document.hidden && !state.pendingReplayReset && !state.rewind.active,now);
    const moveLegend=$('openingMoveLegend'), moveLabel=openingText(expectedMove.value);
    if (moveLegend.textContent!==moveLabel) moveLegend.textContent=moveLabel;
    syncGexbot(now);
    syncGEXOverlay(now);
    if (state.dirtyReplayChart && (state.status?.mode === 'replay' || state.marketChartEnabled) && state.settings?.showChart) drawReplayChart();
    if (state.dirtyChart && state.settings?.showChart) drawChart();
    if (state.dirtyDayContext && state.settings?.showChart) drawDayContext();
    if (state.marketChartView === 'daily' && !document.hidden) void loadDailyHistory();
    if (state.dirtyDailyChart && state.marketChartView === 'daily' && state.settings?.showChart) drawDailyChart();
    if (state.dirtyTape && state.settings?.showTape) renderTape();
    if (now - state.lastMetricUpdate > 100) {
      const dayCounterAvailable = providerDayVolume(state.quote, state.status.mode, serverNowUS(now)) !== null;
      if (dayCounterAvailable !== state.dayCounterAvailable) {
        state.dayCounterAvailable = dayCounterAvailable;
        state.dirtyReplayChart = true;
      }
      updateLiveMetrics(now);
      state.lastMetricUpdate = now;
    }
    requestAnimationFrame(animationLoop);
  }

  function formatPrice(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '--';
    const decimals = number < 1 ? 4 : 2;
    return number.toFixed(decimals);
  }

  function updatePriceChange(lastPrice, previousClose) {
    const last = Number(lastPrice);
    const previous = Number(previousClose);
    const valid = Number.isFinite(last) && last > 0 && Number.isFinite(previous) && previous > 0;
    if (!valid) {
      elements.priceChange.textContent = '--';
      elements.priceChange.className = 'price-change neutral';
      elements.priceChange.removeAttribute('aria-label');
      return;
    }
    const percent = (last - previous) / previous * 100;
    const rounded = Math.abs(percent) < 0.005 ? 0 : percent;
    const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '';
    elements.priceChange.textContent = `${sign}${Math.abs(rounded).toFixed(2)}%`;
    elements.priceChange.className = `price-change ${rounded > 0 ? 'up' : rounded < 0 ? 'down' : 'neutral'}`;
    elements.priceChange.setAttribute('aria-label', `${sign}${Math.abs(rounded).toFixed(2)} percent from previous close`);
  }

  function formatAxisPrice(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '--';
    return number < 1 ? number.toFixed(3) : number.toFixed(2);
  }

  function formatSize(value) {
    const number = Math.abs(Number(value) || 0);
    if (number >= 1e9) return `${(number / 1e9).toFixed(number >= 1e10 ? 0 : 1)}B`;
    if (number >= 1e6) return `${(number / 1e6).toFixed(number >= 1e7 ? 0 : 1)}M`;
    if (number >= 1e3) return `${(number / 1e3).toFixed(number >= 1e4 ? 0 : 1)}K`;
    return Math.round(number).toString();
  }

  function formatCandleVolume(value) {
    const number = Math.max(0, Number(value) || 0);
    const units = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
    for (const [divisor, suffix] of units) {
      if (number < divisor) continue;
      const scaled = number / divisor;
      const decimals = scaled < 10 ? 2 : 1;
      return `${scaled.toFixed(decimals).replace(/\.0+$|(?<=\.[0-9])0$/, '')}${suffix}`;
    }
    return Math.round(number).toLocaleString('en-US');
  }

  function formatSigned(value) {
    const number = Number(value) || 0;
    return `${number > 0 ? '+' : number < 0 ? '-' : ''}${formatSize(number)}`;
  }

  function formatSignedDollars(value) {
    const number = Number(value) || 0;
    return `${number > 0 ? '+' : number < 0 ? '-' : ''}$${formatCandleVolume(Math.abs(number))}`;
  }

  function volumeSinceFourAM(bars) {
    const latest = bars?.[bars.length - 1];
    const latestParts = latest ? easternMinuteParts(latest.timeUS) : null;
    if (!latestParts) return 0;
    // Minute bars are ordered, so the 04:00 boundary is a binary search.
    // Formatting every bar's Eastern time would put one Intl call per retained
    // minute — up to 2200 of them — inside the per-frame chart path.
    let low = 0;
    let high = bars.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const parts = easternMinuteParts(bars[middle].timeUS);
      const inSession = parts && (parts.day > latestParts.day ||
        (parts.day === latestParts.day && parts.minute >= 4 * 60));
      if (inSession) high = middle;
      else low = middle + 1;
    }
    let total = 0;
    for (let index = low; index < bars.length; index++) {
      total += Math.max(0, Number(bars[index].volume) || 0);
    }
    return total;
  }

  function formatRate(value) {
    const number = Math.max(0, Number(value) || 0);
    if (number >= 1000) return formatSize(number);
    if (number >= 100) return Math.round(number).toString();
    if (number >= 10) return number.toFixed(1).replace(/\.0$/, '');
    return number.toFixed(1);
  }

  function formatSignedPercent(value) {
    const number = Number(value) || 0;
    const rounded = Math.abs(number) < 0.5 ? 0 : Math.round(number);
    return `${rounded > 0 ? '+' : rounded < 0 ? '−' : ''}${Math.abs(rounded)}%`;
  }

  function formatTickChange(value) {
    const number = Math.abs(Number(value)) < 0.05 ? 0 : Number(value) || 0;
    const absolute = Math.abs(number);
    const text = Math.abs(absolute - Math.round(absolute)) < 0.05 ? Math.round(absolute).toString() : absolute.toFixed(1);
    return `${number > 0 ? '+' : number < 0 ? '−' : ''}${text}t`;
  }

  function formatRelativePace(value) {
    if (value === null || value === undefined || Number.isNaN(value)) return 'BUILD';
    if (!Number.isFinite(value)) return 'NEW';
    if (value >= 9.95) return '9.9×+';
    return `${value.toFixed(1)}×`;
  }

  function formatTime(timestamp) {
    if (!timestamp) return '--:--:--';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(new Date(timestamp));
  }

  window.__tapeReadingChart = { state: () => ({
    bars: state.minuteBars.map(({timeUS,open,high,low,close,volume}) => ({timeUS,open,high,low,close,volume})),
    scale: state.minuteScale ? {...state.minuteScale} : null,
    last: selectLastPrice(state.lastPriceTrade, state.quote)?.p, daily: state.dailyBars.length
  }) };
  window.__tapeReadingCandleVolume = formatCandleVolume;
  window.__tapeReadingSignedDollars = formatSignedDollars;
  window.__tapeReadingVolumeSinceFourAM = volumeSinceFourAM;
  // Exposed solely for deterministic browser validation.
  window.__tapeReadingReplayToolbar = {
    update: (replay) => updateReplayControls(replay),
    setMode: (mode) => setConnection({ ...state.status, mode }),
    mode: () => state.status?.mode || ''
  };
  // Exposed solely for deterministic browser validation.
  window.__tapeReadingRewind = {
    state() {
      const rewind = state.rewind;
      return {
        available: rewindEnabled(), active: rewind.active, playing: rewind.playing,
        targetSeq: rewind.targetSeq, targetUS: rewind.targetUS, tickSize: rewind.tickSize,
        playbackEndUS: rewind.playbackEndUS, holdForLiveClick: rewind.holdForLiveClick,
        completed: rewind.completed, speed: rewind.speed, bars: rewind.bars.length, notice: rewind.notice,
        // The pane's first bar must start on one of the live pane's own bar
        // boundaries, otherwise every bar shown is shifted against live.
        firstBarSeq: rewind.bars[0]?.firstSeq || 0,
        phaseAnchored: rewind.bars.length > 0 && state.bars.some((bar) => bar.firstSeq === rewind.bars[0].firstSeq),
        liveTickSize: state.settings?.tickSize || 0,
        buffered: rewind.buffer?.count || 0, retainedSeconds: rewind.buffer?.retainedSeconds() || 0,
        bufferBytes: rewind.buffer?.bytes || 0, gaps: rewind.buffer?.gapList.length || 0,
        behindSeconds: rewind.active ? (rewind.source.lastReceivedUS() - rewind.targetUS) / 1e6 : 0
      };
    },
    enter: (seconds) => enterRewind(seconds),
    step: (delta) => stepRewind(delta),
    toggle: () => toggleRewindPlayback(),
    exit: () => returnToLive('validation')
  };
  window.__tapeReadingRender = {
    ready() {
      return Boolean(state.settings && state.ws?.readyState === WebSocket.OPEN);
    },
    async frame(targetUS) {
      const target = Number(targetUS);
      if (!Number.isFinite(target) || target <= 0) throw new Error('invalid render timestamp');
      const response = await fetch('/api/render', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'step', target_us: Math.round(target) })
      });
      if (!response.ok) throw new Error((await response.text()).trim());
      const payload = await response.json();
      const expected = Number(payload.last_seq) || 0;
      const deadline = performance.now() + 10000;
      while ((Number(state.trades[state.trades.length - 1]?.s) || 0) < expected) {
        if (performance.now() > deadline) throw new Error(`browser did not receive replay sequence ${expected}`);
        await new Promise((resolve) => setTimeout(resolve, 4));
      }
      if (payload.quote) state.quote = payload.quote;
      state.absorption = payload.absorption || null;
      state.replay = payload.replay;
      state.status = { ...state.status, mode: 'replay', state: 'replaying', connected: true, message: 'deterministic render' };
      setConnection(state.status);
      state.serverClockUS = target;
      state.serverClockAt = performance.now();
      state.renderNowMS = target / 1000;
      if (!state.renderInitialized) {
        await document.fonts.ready;
        await refreshReplayRange(false);
        state.renderInitialized = true;
      }
      if(state.settings.showGexbotContext && state.marketChartView==='minute') {
        await gexbot.fetchAt({symbol:state.symbol,mode:'replay',identity:`${state.streamGeneration}|${state.replay?.generation}|${state.status.epoch}`,replay:true,at:target/1000});
        gexbotView=gexbot.view(target/1000,selectLastPrice(state.lastPriceTrade,state.quote)?.p,state.settings.gexbotScope);
        GexbotContext.paintStrip($('gexbotStrip'),gexbotView);
      }
      state.dirtyChart = true;
      state.dirtyReplayChart = true;
      state.dirtyDayContext = true;
      state.dirtyTape = true;
      drawReplayChart();
      drawChart();
      drawDayContext();
      renderTape();
      updateLiveMetrics(performance.now());
      updateQuoteText();
      elements.soundButton.textContent = state.settings.audio.enabled ? 'SOUND ON' : 'SOUND OFF';
      elements.soundButton.className = `sound-button ${state.settings.audio.enabled ? 'active' : 'muted'}`;
      return {
        target_us: target,
        sequence: expected,
        clock: elements.marketClockTime.textContent,
        trades: state.trades.length
      };
    }
  };
  bindControls();
  new ResizeObserver(() => { state.dirtyChart = true; state.dirtyReplayChart = true; state.dirtyDayContext = true; state.dirtyDailyChart = true; }).observe(elements.visualStack);
  connect();
  refreshExternalReplayStatus();
  setInterval(refreshExternalReplayStatus, 500);
  async function refreshTradingPosition() {
    const symbol=state.symbol, generation=state.streamGeneration;
    let data;
    try {
      const response = await fetch('/api/trading-position', {cache:'no-store',signal:AbortSignal.timeout(850)});
      if (response.ok) data=await response.json();
    } catch { /* Drop unavailable levels on this poll. */ }
    if (symbol===state.symbol && generation===state.streamGeneration) {
      const active=data?.available && data.draft_symbol===symbol && (data.draft_stops || data.take_profits) &&
        {...data.draft_stops,targets:data.take_profits,mode:data.source_mode};
      const position=data?.available && Number.isFinite(data.shares) && data.shares!==0 ? data : null;
      const changed=(active && (state.stopDrafts?.generation!==generation || performance.now()-state.stopDrafts.received>=1500))
        || JSON.stringify(state.stopDrafts?.prices)!==JSON.stringify(active||undefined)
        || JSON.stringify(state.tradingPosition)!==JSON.stringify(position);
      state.tradingPosition=position;
      state.stopDrafts=active?{symbol,generation,prices:active,received:performance.now()}:null;
      if(changed)state.dirtyChart=state.dirtyReplayChart=true;
    }
    setTimeout(refreshTradingPosition, data?.available ? 300 : 1000);
  }
  void refreshTradingPosition();
  updateNavButtons();
  updateSoundButton();
  requestAnimationFrame(animationLoop);
})();
