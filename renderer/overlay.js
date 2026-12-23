const edgeGlow = document.getElementById('edge-glow');
const aiCursor = document.getElementById('ai-cursor');
const cursorBadge = document.getElementById('cursor-badge');
const annotations = document.getElementById('annotations');
const trailLayer = document.getElementById('trail-layer');

let cursorHideTimer = null;

function normToPx(nx, ny) {
  return {
    x: (Math.max(0, Math.min(1000, Number(nx) || 0)) / 1000) * window.innerWidth,
    y: (Math.max(0, Math.min(1000, Number(ny) || 0)) / 1000) * window.innerHeight
  };
}

function setState(state) {
  edgeGlow.className = 'edge-glow';
  if (state && state !== 'idle') {
    edgeGlow.classList.add(state);
  }
  if (state === 'idle') {
    aiCursor.classList.add('hidden');
  }
}

function moveCursor(nx, ny, label) {
  const { x, y } = normToPx(nx, ny);
  aiCursor.classList.remove('hidden');
  aiCursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  cursorBadge.textContent = label && label.trim() ? label.trim() : 'Aerodive';

  clearTimeout(cursorHideTimer);
  cursorHideTimer = setTimeout(() => {
    aiCursor.classList.add('hidden');
  }, 5500);
}

function spawnRipple(nx, ny, button = 'left', isDouble = false) {
  const { x, y } = normToPx(nx, ny);
  const make = (delay) => {
    setTimeout(() => {
      const el = document.createElement('div');
      el.className = `click-ripple ${button === 'right' ? 'right' : ''}`;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      annotations.appendChild(el);
      setTimeout(() => el.remove(), 620);
    }, delay);
  };
  make(0);
  if (isDouble) make(150);
}

function drawDragTrail(x1, y1, x2, y2, label) {
  const p1 = normToPx(x1, y1);
  const p2 = normToPx(x2, y2);
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line.setAttribute('x1', p1.x);
  line.setAttribute('y1', p1.y);
  line.setAttribute('x2', p2.x);
  line.setAttribute('y2', p2.y);
  line.setAttribute('class', 'drag-line');
  trailLayer.appendChild(line);
  setTimeout(() => line.remove(), 950);
  moveCursor(x2, y2, label || 'Dragging');
}

function capAnnotations(max = 18) {
  while (annotations.children.length > max) {
    annotations.removeChild(annotations.firstChild);
  }
}

function addHighlightBox({ x, y, width, height, label, color, duration_ms = 4800 }) {
  const p = normToPx(x, y);
  const w = (Number(width || 80) / 1000) * window.innerWidth;
  const h = (Number(height || 50) / 1000) * window.innerHeight;

  const box = document.createElement('div');
  box.className = 'highlight-box';
  box.style.left = `${p.x}px`;
  box.style.top = `${p.y}px`;
  box.style.width = `${Math.max(18, w)}px`;
  box.style.height = `${Math.max(18, h)}px`;
  if (color) box.style.setProperty('--hl-color', color);

  if (label) {
    const lbl = document.createElement('div');
    lbl.className = 'highlight-label';
    lbl.textContent = label;
    box.appendChild(lbl);
  }

  annotations.appendChild(box);
  capAnnotations();
  scheduleFadeRemove(box, duration_ms);
}

function addCallout({ x, y, text, step, duration_ms = 5200 }) {
  const p = normToPx(x, y);
  const el = document.createElement('div');
  el.className = 'callout';
  el.style.left = `${Math.min(window.innerWidth - 260, p.x)}px`;
  el.style.top = `${Math.max(40, Math.min(window.innerHeight - 40, p.y))}px`;

  if (step !== undefined && step !== null) {
    const badge = document.createElement('span');
    badge.className = 'callout-step';
    badge.textContent = String(step);
    el.appendChild(badge);
  }

  const txt = document.createElement('span');
  txt.textContent = text;
  el.appendChild(txt);

  annotations.appendChild(el);
  capAnnotations();
  scheduleFadeRemove(el, duration_ms);
}

function scheduleFadeRemove(el, durationMs) {
  const ms = Math.max(800, Number(durationMs) || 4500);
  setTimeout(() => {
    el.classList.add('fade-out');
    setTimeout(() => el.remove(), 360);
  }, ms);
}

function clearAnnotations() {
  annotations.innerHTML = '';
  trailLayer.innerHTML = '';
}

window.skydive.onOverlay((evt) => {
  if (!evt || !evt.type) return;
  switch (evt.type) {
    case 'state':
      setState(evt.state);
      break;
    case 'cursor_move':
      moveCursor(evt.nx, evt.ny, evt.label);
      break;
    case 'cursor_click':
      spawnRipple(evt.nx, evt.ny, evt.button, evt.double);
      break;
    case 'cursor_drag':
      drawDragTrail(evt.x1, evt.y1, evt.x2, evt.y2, evt.label);
      break;
    case 'highlight_box':
      addHighlightBox(evt);
      break;
    case 'draw_callout':
      addCallout(evt);
      break;
    case 'clear_annotations':
      clearAnnotations();
      break;
  }
});
