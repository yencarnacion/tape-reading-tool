import { crosshairReading } from './chart-crosshair.js';
import { slopeReading } from './slope-pace.js';
import { adrHeightReading } from './adr-height.js';

const STORAGE_KEY = 'tape-reading-tool.chart-tools.v1';
const defaults = { color: '#a9c7ff', width: 2, dash: 'solid' };
const widths = [1, 2, 3, 4, 6];
const patterns = { solid: [], dashed: [8, 5], dotted: [1, 5] };
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

// A tool supplies its measurement. Point selection, style, and rendering are shared.
const tools = {
  slope: {
    name: 'Slope', secondPoint: 'Click a second candle in this pane.',
    invalidPoint: 'Choose a candle with a different time.',
    measure: (line, end, geometry, preview) =>
      slopeReading(line.first, end, geometry.period, preview ? undefined : geometry.historyBars)
  },
  adrHeight: {
    name: 'ADR height', secondPoint: 'Click the other edge of the price range.',
    invalidPoint: 'Choose a point with a positive price.',
    measure: (line, end) => adrHeightReading(line.first, end, line.baseline)
  }
};

function preferences() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (_) {}
  const style = saved?.style;
  const place = saved?.position;
  return {
    style: {
      color: /^#[a-f0-9]{6}$/i.test(style?.color) ? style.color : defaults.color,
      width: widths.includes(style?.width) ? style.width : defaults.width,
      dash: Object.hasOwn(patterns, style?.dash) ? style.dash : defaults.dash
    },
    position: Number.isFinite(place?.x) && Number.isFinite(place?.y)
      ? { x: clamp(place.x, 0, 1), y: clamp(place.y, 0, 1) } : null
  };
}

function project(g, anchor) {
  // Tick bars can have duplicate timestamps. Their first sequence identifies
  // the candle even while the candle's closing tick is changing.
  let index;
  for (let i = 0; i < g.count; i++) {
    if (g.keyAt ? g.keyAt(i) === anchor.key : g.timeAt(i) === anchor.time) {
      index = i;
      break;
    }
  }
  if (index === undefined) return null;
  return {
    x: g.left + (index + .5) * g.step,
    y: g.top + (g.maximum - anchor.price) / (g.maximum - g.minimum) * (g.priceBottom - g.top)
  };
}

function hitDistance(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fraction = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
  return Math.hypot(point.x - a.x - fraction * dx, point.y - a.y - fraction * dy);
}

function paintLine(ctx, a, b, measurement, style, g, labels, selected, preview) {
  ctx.save();
  ctx.strokeStyle = style.color;
  ctx.globalAlpha = preview ? .65 : 1;
  ctx.lineWidth = style.width;
  ctx.lineCap = 'round';
  ctx.setLineDash(patterns[style.dash]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  if (selected) {
    ctx.fillStyle = style.color;
    for (const end of [a, b]) {
      ctx.beginPath();
      ctx.arc(end.x, end.y, Math.max(3, style.width), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  let labelBox = null;
  if (measurement) {
    const { label, standout } = measurement;
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.textBaseline = 'middle';
    const width = ctx.measureText(label).width + 10;
    const minX = g.left, maxX = Math.max(minX, g.right - width);
    const minY = g.top, maxY = Math.max(minY, g.priceBottom - 17);
    const x = clamp((a.x + b.x - width) / 2, minX, maxX);
    const center = (a.y + b.y) / 2;
    // Close or overlapping measurements should still show their own numbers.
    const candidates = [-21, 5, -40, 24, -59, 43].map(offset => clamp(center + offset, minY, maxY));
    const y = candidates.find(top => !labels.some(box =>
      x < box.x + box.width + 2 && x + width + 2 > box.x && top < box.y + 19 && top + 19 > box.y
    )) ?? candidates[0];
    labelBox = { x, y, width };
    labels.push(labelBox);
    ctx.fillStyle = '#111923';
    ctx.fillRect(x, y, width, 17);
    ctx.fillStyle = standout ? '#ffdb9c' : '#f4f7fb';
    ctx.fillText(label, x + 5, y + 8.5);
  }
  ctx.restore();
  return labelBox;
}

export function createChartTools(workspace, canvases, loadADR20) {
  const dock = workspace.querySelector('#chartToolsDock');
  const toolbar = workspace.querySelector('#chartTools');
  const handle = toolbar.querySelector('[data-drawing-handle]');
  const toolButtons = [...toolbar.querySelectorAll('[data-drawing-tool]')];
  const styleButton = toolbar.querySelector('[data-drawing-style]');
  const clear = toolbar.querySelector('[data-drawing-clear]');
  const hint = toolbar.querySelector('[data-drawing-hint]');
  const status = toolbar.querySelector('[data-drawing-status]');
  const stylePanel = document.getElementById(styleButton.getAttribute('popovertarget'));
  const removeLine = stylePanel.querySelector('[data-drawing-delete]');
  const fields = [...stylePanel.querySelectorAll('[data-line-property]')];
  const settings = preferences();
  const panes = new Map();
  const drawings = [];
  let tool = null, draft = null, hover = null, selected = null, pending = 0;
  let dockVisible = true, chartVisible = true, drag = null;

  function save() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch (_) {}
  }
  function announce(text) { status.textContent = text; }
  function instructions(text) {
    hint.textContent = text;
    hint.hidden = !text;
    if (text) announce(text);
    placeToolbar();
  }
  function chooseTool(next) {
    tool = next;
    draft = hover = selected = null;
    for (const button of toolButtons) button.setAttribute('aria-pressed', String(button.dataset.drawingTool === tool));
    workspace.classList.toggle('chart-tools-armed', Boolean(tool));
    instructions(tool ? 'Click the first point in a price pane.' : '');
    schedule();
  }
  function setSelection(drawing) {
    if (selected === drawing) return;
    selected = drawing;
    if (drawing) announce(tools[drawing.tool].name + ' ' + drawing.measurement.detail);
    schedule();
  }
  function syncFields() {
    const style = selected?.style || settings.style;
    for (const field of fields) field.value = style[field.dataset.lineProperty];
    stylePanel.querySelector('[data-style-target]').textContent = selected ? 'Selected line style' : 'New line style';
    const reading = stylePanel.querySelector('[data-drawing-measurement]');
    reading.hidden = !selected;
    reading.textContent = selected?.measurement.detail || '';
    removeLine.hidden = !selected;
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(paint);
  }
  function paint() {
    pending = 0;
    for (const pane of panes.values()) {
      const g = pane.geometry;
      const visible = g && !pane.canvas.hidden && pane.canvas.getClientRects().length;
      const items = visible ? drawings.filter(drawing => drawing.scope === pane.scope) : [];
      const drawingHere = visible && draft?.pane === pane && draft.scope === pane.scope;
      pane.overlay.hidden = !items.length && !drawingHere;
      if (pane.overlay.hidden) continue;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = Math.round(g.width * ratio);
      const height = Math.round(g.height * ratio);
      if (pane.overlay.width !== width) pane.overlay.width = width;
      if (pane.overlay.height !== height) pane.overlay.height = height;
      const ctx = pane.context;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, g.width, g.height);
      ctx.save();
      ctx.beginPath();
      ctx.rect(g.left, g.top, g.right - g.left, g.priceBottom - g.top);
      ctx.clip();
      const labels = [];
      for (const drawing of items) {
        const a = project(g, drawing.first);
        const b = project(g, drawing.second);
        drawing.labelBox = a && b ? paintLine(ctx, a, b, drawing.measurement, drawing.style, g, labels, drawing === selected, false) : null;
      }
      if (drawingHere) {
        const a = project(g, draft.first);
        const b = hover ? project(g, hover) : null;
        if (a && b) paintLine(ctx, a, b, tools[tool].measure(draft, hover, g, true), settings.style, g, labels, true, true);
        else if (a) {
          ctx.fillStyle = settings.style.color;
          ctx.beginPath();
          ctx.arc(a.x, a.y, 4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  function localPoint(pane, event) {
    const rect = pane.canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function anchorFrom(pane, point) {
    const g = pane.geometry;
    // A price measurement requires an actual candle, before the right gutter
    // and above the volume panes.
    if (!g || point.x >= g.left + g.count * g.step) return null;
    const reading = crosshairReading(g, point);
    if (!reading || reading.price === null) return null;
    return { time: reading.time, price: reading.price, key: g.keyAt?.(reading.index) };
  }
  function selectAt(pane, local) {
    const hit = drawings.findLast(drawing => {
      if (drawing.scope !== pane.scope) return false;
      const a = project(pane.geometry, drawing.first);
      const b = project(pane.geometry, drawing.second);
      if (!a || !b) return false;
      const box = drawing.labelBox;
      if (box && local.x >= box.x && local.x <= box.x + box.width && local.y >= box.y && local.y <= box.y + 17) return true;
      return hitDistance(local, a, b) <= Math.max(7, drawing.style.width + 3);
    });
    setSelection(hit || null);
  }

  for (const canvas of canvases) {
    const overlay = document.createElement('canvas');
    overlay.className = 'chart-drawing-overlay';
    overlay.dataset.chart = canvas.id;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.hidden = true;
    canvas.parentElement.append(overlay);
    const pane = { canvas, overlay, context: overlay.getContext('2d'), geometry: null, scope: '' };
    panes.set(canvas, pane);
    canvas.addEventListener('pointermove', event => {
      if (draft?.pane !== pane) return;
      hover = anchorFrom(pane, localPoint(pane, event));
      schedule();
    });
    canvas.addEventListener('pointerleave', () => {
      if (draft?.pane !== pane) return;
      hover = null;
      schedule();
    });
    canvas.addEventListener('click', event => {
      const local = localPoint(pane, event);
      const point = anchorFrom(pane, local);
      if (!tool) {
        if (point && drawings.length) selectAt(pane, local);
        return;
      }
      if (!point) { instructions('Click inside a price pane.'); return; }
      if (tool === 'adrHeight' && point.price <= 0) { instructions(tools[tool].invalidPoint); return; }
      if (!draft || draft.pane !== pane || draft.scope !== pane.scope) {
        const line = { pane, scope: pane.scope, tool, first: point };
        draft = line;
        if (tool === 'adrHeight') {
          void loadADR20().then(baseline => {
            line.baseline = baseline;
            if (line.second) {
              line.measurement = adrHeightReading(line.first, line.second, baseline);
              if (selected === line) {
                announce(line.measurement.detail);
                if (stylePanel.matches(':popover-open')) syncFields();
              }
            }
            schedule();
          });
        }
        hover = null;
        instructions(tools[tool].secondPoint);
      } else {
        const measurement = tools[tool].measure(draft, point, pane.geometry, false);
        if (!measurement) { instructions(tools[tool].invalidPoint); return; }
        const drawing = Object.assign(draft, { second: point, measurement, style: { ...settings.style } });
        drawings.push(drawing);
        clear.disabled = false;
        chooseTool(null);
        setSelection(drawing);
      }
      schedule();
    });
  }

  function floatingBounds() {
    return {
      x: Math.max(0, workspace.clientWidth - toolbar.offsetWidth - 8),
      y: Math.max(0, workspace.clientHeight - toolbar.offsetHeight - 8)
    };
  }
  function placeToolbar() {
    const floating = Boolean(settings.position) || !dockVisible;
    const parent = floating ? workspace : dock;
    if (toolbar.parentElement !== parent) parent.append(toolbar);
    toolbar.classList.toggle('floating', floating);
    toolbar.hidden = !chartVisible;
    if (!floating) return;
    const range = floatingBounds();
    const position = settings.position || { x: 0, y: 0 };
    toolbar.style.left = (4 + position.x * range.x) + 'px';
    toolbar.style.top = (4 + position.y * range.y) + 'px';
  }
  function moveTo(x, y) {
    if (!settings.position) { settings.position = { x: 0, y: 0 }; placeToolbar(); }
    const range = floatingBounds();
    settings.position = {
      x: range.x ? clamp((x - 4) / range.x, 0, 1) : 0,
      y: range.y ? clamp((y - 4) / range.y, 0, 1) : 0
    };
    placeToolbar();
  }
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    const rect = toolbar.getBoundingClientRect();
    drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY,
      offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return;
    if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
    const area = workspace.getBoundingClientRect();
    drag.moving = true;
    moveTo(event.clientX - area.left - drag.offsetX, event.clientY - area.top - drag.offsetY);
    // The first drag reparents the grip out of the dock and releases capture.
    if (!handle.hasPointerCapture(event.pointerId)) handle.setPointerCapture(event.pointerId);
  });
  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    if (drag.moving) save();
    drag = null;
  }
  handle.addEventListener('pointerup', endDrag);
  handle.addEventListener('pointercancel', endDrag);
  handle.addEventListener('keydown', event => {
    const offsets = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (!Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const [x, y] = offsets[event.key];
    const area = workspace.getBoundingClientRect();
    const rect = toolbar.getBoundingClientRect();
    const step = event.shiftKey ? 32 : 12;
    moveTo(rect.left - area.left + x * step, rect.top - area.top + y * step);
    handle.focus();
    save();
  });

  for (const button of toolButtons) button.addEventListener('click', () => {
    const next = button.dataset.drawingTool;
    chooseTool(tool === next ? null : next);
  });
  clear.addEventListener('click', () => {
    drawings.length = 0;
    clear.disabled = true;
    chooseTool(null);
    announce('All chart drawings cleared.');
  });
  removeLine.addEventListener('click', () => {
    if (!selected) return;
    drawings.splice(drawings.indexOf(selected), 1);
    setSelection(null);
    clear.disabled = !drawings.length;
    stylePanel.hidePopover();
    announce('Selected drawing deleted.');
  });
  stylePanel.addEventListener('beforetoggle', event => {
    styleButton.setAttribute('aria-expanded', String(event.newState === 'open'));
    if (event.newState !== 'open') return;
    syncFields();
    const rect = styleButton.getBoundingClientRect();
    requestAnimationFrame(() => {
      if (!stylePanel.matches(':popover-open')) return;
      const width = stylePanel.offsetWidth;
      const height = stylePanel.offsetHeight;
      stylePanel.style.left = clamp(rect.right - width, 4, Math.max(4, window.innerWidth - width - 4)) + 'px';
      stylePanel.style.top = (rect.bottom + height + 4 < window.innerHeight ? rect.bottom + 4 : Math.max(4, rect.top - height - 4)) + 'px';
    });
  });
  for (const field of fields) field.addEventListener('input', () => {
    const property = field.dataset.lineProperty;
    const value = property === 'width' ? Number(field.value) : field.value;
    settings.style[property] = value;
    if (selected) selected.style[property] = value;
    save();
    schedule();
  });
  stylePanel.querySelector('[data-drawing-dock]').addEventListener('click', () => {
    settings.position = null;
    stylePanel.hidePopover();
    placeToolbar();
    handle.focus();
    save();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !tool || stylePanel.matches(':popover-open')) return;
    event.preventDefault();
    event.stopPropagation();
    chooseTool(null);
    announce('Drawing cancelled.');
  }, true);

  const resize = new ResizeObserver(placeToolbar);
  resize.observe(workspace);
  placeToolbar();
  return {
    update(canvas, geometry, identity) {
      const pane = panes.get(canvas);
      const scope = canvas.id + '|' + identity;
      if (draft?.pane === pane && (draft.scope !== scope || !geometry)) {
        draft = hover = null;
        instructions(tool ? 'Click the first point in a price pane.' : '');
      }
      pane.scope = scope;
      pane.geometry = geometry;
      if (drawings.length || draft || !pane.overlay.hidden) schedule();
    },
    setLayout(showChart, showTape) {
      chartVisible = showChart;
      dockVisible = showTape;
      if (!showChart && tool) chooseTool(null);
      placeToolbar();
    }
  };
}
