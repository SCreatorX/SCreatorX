import createGlobe from './cobe.js';
import { VISITOR_CONFIG } from './visitor-config.js';

const DEG = Math.PI / 180;
const TAU = Math.PI * 2;
const DEFAULT_LAT = 28;
const DEFAULT_LNG = 112;

function locationToAngles(lat, lng) {
  const phi = Math.PI * 1.5 - lng * DEG;
  const theta = Math.max(-0.85, Math.min(0.85, lat * DEG));
  return { phi, theta };
}

function shortestAngleDiff(from, to) {
  let diff = ((to - from + Math.PI) % TAU + TAU) % TAU - Math.PI;
  if (diff < -Math.PI) diff += TAU;
  return diff;
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function markerSizeForCount(count, maxCount) {
  const ratio = maxCount > 0 ? Math.sqrt(Math.max(count, 1) / maxCount) : 0.5;
  return Number((0.038 + ratio * 0.055).toFixed(4));
}

function isProductionHost() {
  const host = window.location.hostname.toLowerCase();
  return VISITOR_CONFIG.allowedHosts.some((h) => h.toLowerCase() === host);
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function recordVisit(endpoint) {
  try {
    await fetchWithTimeout(
      `${endpoint}/visit`,
      {
        method: 'POST',
        mode: 'cors',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: window.location.pathname || '/',
          referrer: document.referrer || '',
        }),
      },
      8000,
    );
  } catch {
    // Non-blocking: ignore network or adblocker errors silently.
  }
}

async function fetchStats(endpoint) {
  const bucket = Math.floor(Date.now() / 60000);
  const res = await fetchWithTimeout(
    `${endpoint}/stats?t=${bucket}`,
    {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      cache: 'no-store',
    },
    8000,
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (!data || !Array.isArray(data.locations)) throw new Error('Invalid stats payload');
  return data;
}

function normalizeLocations(locations) {
  return locations
    .filter((item) => item && Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng)) && Number(item.count) > 0)
    .map((item) => ({
      city: String(item.city || 'Unknown').trim(),
      country: String(item.country || '').trim(),
      lat: Number(item.lat),
      lng: Number(item.lng),
      count: Number(item.count),
    }))
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city));
}

function initVisitorGlobe() {
  const root = document.getElementById('visitor-globe');
  if (!root) return;

  const stage = root.querySelector('.visitor-globe-stage');
  const canvas = root.querySelector('.visitor-globe-canvas');
  const toggleBtn = root.querySelector('.visitor-toggle');
  const statusEl = root.querySelector('.visitor-status');
  const detailsEl = root.querySelector('.visitor-details');
  const updatedEl = root.querySelector('.visitor-updated');
  const listEl = root.querySelector('.visitor-list');

  if (!stage || !canvas || !toggleBtn || !statusEl || !detailsEl || !updatedEl || !listEl) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const endpoint = (VISITOR_CONFIG.endpoint || '').trim().replace(/\/+$/, '');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const initial = locationToAngles(DEFAULT_LAT, DEFAULT_LNG);
  let phi = initial.phi;
  let theta = initial.theta;
  let targetPhi = null;
  let targetTheta = null;
  let velocityPhi = 0;
  let dragging = false;
  let pointerId = null;
  let lastX = 0;
  let lastY = 0;
  let resumeAutoAt = 0;
  let stageSize = Math.round(stage.getBoundingClientRect().width) || 300;
  let activeKey = null;
  let currentLocations = [];
  let markers = [];

  const globe = createGlobe(canvas, {
    devicePixelRatio: dpr,
    width: stageSize,
    height: stageSize,
    phi,
    theta,
    dark: 0,
    shading: 0.22,
    diffuse: 1.15,
    scale: 1.02,
    mapSamples: 16000,
    mapBrightness: 2.35,
    mapFade: 0.22,
    baseColor: [0.985, 0.973, 0.955],
    mapColor: [0.64, 0.59, 0.54],
    markerColor: [0.741, 0.388, 0.282],
    glowColor: [0.96, 0.92, 0.88],
    markerElevation: 0.015,
    markers: [],
  });

  function buildMarkers(locations) {
    const maxCount = locations.reduce((m, loc) => Math.max(m, loc.count), 1);
    return locations.slice(0, 120).map((loc) => {
      const key = `${loc.city}|${loc.country}`;
      const isActive = key === activeKey;
      return {
        location: [loc.lat, loc.lng],
        size: isActive ? Math.max(markerSizeForCount(loc.count, maxCount) * 1.25, 0.085) : markerSizeForCount(loc.count, maxCount),
        color: isActive ? [0.62, 0.25, 0.16] : [0.741, 0.388, 0.282],
      };
    });
  }

  function focusLocation(loc, rowEl) {
    const target = locationToAngles(loc.lat, loc.lng);
    targetPhi = phi + shortestAngleDiff(phi, target.phi);
    targetTheta = target.theta;
    velocityPhi = 0;
    resumeAutoAt = performance.now() + 7000;
    activeKey = `${loc.city}|${loc.country}`;
    markers = buildMarkers(currentLocations);
    globe.update({ markers });

    listEl.querySelectorAll('.visitor-row.is-active').forEach((el) => el.classList.remove('is-active'));
    if (rowEl) rowEl.classList.add('is-active');
  }

  function renderSnapshot(snapshot, mode) {
    const locations = normalizeLocations(snapshot.locations || []);
    currentLocations = locations;
    const total = Number.isFinite(Number(snapshot.totalVisits)) && Number(snapshot.totalVisits) > 0
      ? Number(snapshot.totalVisits)
      : locations.reduce((sum, item) => sum + item.count, 0);

    markers = buildMarkers(locations);
    globe.update({ markers });

    if (mode === 'live') {
      root.dataset.connection = 'connected';
      statusEl.textContent = `${total.toLocaleString('en-US')} visits`;
      const dateStr = formatDate(snapshot.updatedAt);
      updatedEl.textContent = dateStr
        ? `Updated ${dateStr} · IP-derived city totals`
        : 'IP-derived city totals';
    } else if (mode === 'empty') {
      root.dataset.connection = 'connected';
      statusEl.textContent = '0 visits yet';
      updatedEl.textContent = 'Connected to Cloudflare · awaiting first visit';
    } else if (mode === 'offline') {
      root.dataset.connection = 'offline';
      statusEl.textContent = 'Stats temporarily unavailable';
      updatedEl.textContent = 'Could not reach visitor analytics service';
    } else {
      root.dataset.connection = 'preview';
      statusEl.textContent = `Preview · ${total.toLocaleString('en-US')} sample visits`;
      updatedEl.textContent = 'Sample preview · connect Cloudflare Pages for live IP stats';
    }

    listEl.textContent = '';
    const fragment = document.createDocumentFragment();
    locations.forEach((loc) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'visitor-row';
      btn.title = `Focus globe on ${loc.city}`;

      const place = document.createElement('span');
      place.className = 'visitor-place';
      place.textContent = loc.country && loc.country !== loc.city
        ? `${loc.city} – ${loc.country}`
        : loc.city;

      const count = document.createElement('span');
      count.className = 'visitor-count';
      count.textContent = loc.count.toLocaleString('en-US');

      btn.append(place, count);
      btn.addEventListener('click', () => focusLocation(loc, btn));
      li.append(btn);
      fragment.append(li);
    });
    listEl.append(fragment);
  }

  function setExpanded(open) {
    toggleBtn.setAttribute('aria-expanded', String(open));
    detailsEl.hidden = !open;
    root.classList.toggle('is-open', open);
  }

  toggleBtn.addEventListener('click', () => {
    const isOpen = toggleBtn.getAttribute('aria-expanded') === 'true';
    setExpanded(!isOpen);
  });

  // Pointer drag interaction
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragging = true;
    pointerId = e.pointerId;
    lastX = e.clientX;
    lastY = e.clientY;
    targetPhi = null;
    targetTheta = null;
    velocityPhi = 0;
    stage.classList.add('is-dragging');
    stage.setPointerCapture(pointerId);
  });

  stage.addEventListener('pointermove', (e) => {
    if (!dragging || e.pointerId !== pointerId) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const deltaPhi = dx * 0.0085;
    phi += deltaPhi;
    theta = Math.max(-0.9, Math.min(0.9, theta + dy * 0.007));
    velocityPhi = deltaPhi;
  });

  function endDrag(e) {
    if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
    dragging = false;
    stage.classList.remove('is-dragging');
    resumeAutoAt = performance.now() + 2200;
    if (pointerId !== null && stage.hasPointerCapture(pointerId)) {
      stage.releasePointerCapture(pointerId);
    }
    pointerId = null;
  }

  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);

  // Keyboard accessibility on canvas
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      targetPhi = null;
      phi -= 0.22;
      resumeAutoAt = performance.now() + 3000;
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      targetPhi = null;
      phi += 0.22;
      resumeAutoAt = performance.now() + 3000;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      targetTheta = null;
      theta = Math.max(-0.9, theta - 0.14);
      resumeAutoAt = performance.now() + 3000;
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      targetTheta = null;
      theta = Math.min(0.9, theta + 0.14);
      resumeAutoAt = performance.now() + 3000;
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleBtn.click();
    }
  });

  // Responsive canvas sizing
  if ('ResizeObserver' in window) {
    const ro = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect?.width || 0);
      if (w > 120 && Math.abs(w - stageSize) >= 2) {
        stageSize = w;
        globe.update({ width: stageSize, height: stageSize });
      }
    });
    ro.observe(stage);
  }

  // Smooth animation loop (pauses when scrolled out of view or tab hidden)
  let inView = true;
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
    }, { threshold: 0.02 });
    io.observe(root);
  }

  function tick(now) {
    if (inView && !document.hidden) {
      if (!dragging) {
        if (targetPhi !== null && targetTheta !== null) {
          const dPhi = targetPhi - phi;
          const dTheta = targetTheta - theta;
          phi += dPhi * 0.14;
          theta += dTheta * 0.14;
          if (Math.abs(dPhi) < 0.002 && Math.abs(dTheta) < 0.002) {
            phi = targetPhi;
            theta = targetTheta;
            targetPhi = null;
            targetTheta = null;
          }
        } else if (Math.abs(velocityPhi) > 0.0004) {
          phi += velocityPhi;
          velocityPhi *= 0.93;
        } else if (!reducedMotion && now >= resumeAutoAt) {
          phi += 0.0028;
        }
      }
      globe.update({ phi, theta });
    }
    window.requestAnimationFrame(tick);
  }
  window.requestAnimationFrame(tick);

  // Load stats (live if configured, sample preview otherwise)
  async function syncData(shouldLogVisit) {
    if (!endpoint) {
      renderSnapshot(VISITOR_CONFIG.previewSnapshot, 'preview');
      return;
    }
    if (shouldLogVisit && isProductionHost()) {
      await recordVisit(endpoint);
    }
    try {
      const stats = await fetchStats(endpoint);
      if ((stats.totalVisits || 0) === 0 && (!stats.locations || stats.locations.length === 0)) {
        renderSnapshot(stats, 'empty');
      } else {
        renderSnapshot(stats, 'live');
      }
    } catch {
      if (isProductionHost()) {
        renderSnapshot({ totalVisits: 0, updatedAt: null, locations: [] }, 'offline');
      } else {
        renderSnapshot(VISITOR_CONFIG.previewSnapshot, 'preview');
      }
    }
  }

  syncData(true);
  if (endpoint && VISITOR_CONFIG.refreshIntervalMs > 0) {
    window.setInterval(() => {
      if (!document.hidden) syncData(false);
    }, VISITOR_CONFIG.refreshIntervalMs);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initVisitorGlobe, { once: true });
} else {
  initVisitorGlobe();
}
