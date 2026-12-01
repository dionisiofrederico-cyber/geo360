/* Geo360 Online — Rastreamento 100% Real com Cookies, Calibração GPS e PWA Mobile */

(() => {
  'use strict';

  const AVATAR_COLORS = ['#0b57d0', '#146c2e', '#b06000', '#7627bb', '#c5221f', '#00639b', '#a50e0e'];

  // --- First-Party Cookie Engine (Secure Persistent Session & Real-Time GPS Consent) ---
  const CookieStore = {
    set(name, value, days = 365) {
      const maxAge = days * 24 * 60 * 60;
      const secureFlag = window.location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${encodeURIComponent(name)}=${encodeURIComponent(value)}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secureFlag}`;
    },
    get(name) {
      const target = `${encodeURIComponent(name)}=`;
      const parts = (document.cookie || '').split(';');
      for (let part of parts) {
        part = part.trim();
        if (part.startsWith(target)) {
          try {
            return decodeURIComponent(part.slice(target.length));
          } catch (_) {
            return part.slice(target.length);
          }
        }
      }
      return null;
    },
    remove(name) {
      document.cookie = `${encodeURIComponent(name)}=; Max-Age=0; Path=/; SameSite=Lax`;
    },
    getJson(name, fallback = null) {
      const raw = this.get(name);
      if (!raw) return fallback;
      try {
        return JSON.parse(raw);
      } catch (_) {
        return fallback;
      }
    },
    setJson(name, obj, days = 365) {
      this.set(name, JSON.stringify(obj), days);
    }
  };

  function detectDefaultDeviceInfo() {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) return { name: 'Meu Android', role: 'Celular', deviceType: 'mobile', accuracyMode: 'high' };
    if (/iPhone|iPad|iPod/i.test(ua)) return { name: 'Meu iPhone', role: 'Celular', deviceType: 'mobile', accuracyMode: 'high' };
    return { name: 'Meu Computador', role: 'Desktop / Notebook', deviceType: 'desktop', accuracyMode: 'high' };
  }

  function loadSessionFromCookies() {
    const devDefaults = detectDefaultDeviceInfo();

    let memberId = CookieStore.get('geo360_device_id');
    if (!memberId) {
      memberId = 'dev-' + Math.random().toString(36).slice(2, 10);
      CookieStore.set('geo360_device_id', memberId);
    }

    const profile = CookieStore.getJson('geo360_profile', {}) || {};
    const gpsCfg = CookieStore.getJson('geo360_gps_cfg', {}) || {};
    const calibration = CookieStore.getJson('geo360_gps_cal', null);
    const consent = CookieStore.get('geo360_consent'); // 'granted_gps' | 'essential' | null
    const circleId = CookieStore.get('geo360_circle_id') || null;
    const autoGps = CookieStore.get('geo360_auto_gps') === '1';

    let extraLocal = {};
    try {
      extraLocal = JSON.parse(localStorage.getItem('geo360_extra') || '{}');
    } catch (_) {}

    return {
      memberId,
      circleId,
      consent,
      autoGps,
      name: profile.name || devDefaults.name,
      role: profile.role || devDefaults.role,
      deviceType: profile.deviceType || devDefaults.deviceType,
      color: profile.color || (devDefaults.deviceType === 'mobile' ? '#146c2e' : '#0b57d0'),
      theme: profile.theme || 'light',
      mapStyle: profile.mapStyle || 'clean',
      showTrails: typeof profile.showTrails === 'boolean' ? profile.showTrails : true,
      accuracyMode: gpsCfg.accuracyMode || devDefaults.accuracyMode, // 'high' | 'balanced'
      intervalMs: Number(gpsCfg.intervalMs) || 3500,
      wakeLockEnabled: typeof gpsCfg.wakeLockEnabled === 'boolean' ? gpsCfg.wakeLockEnabled : devDefaults.deviceType === 'mobile',
      calibration, // { mode: 'offset'|'fixed', dLat, dLng, fixedLat, fixedLng } or null
      googleMapsApiKey: extraLocal.googleMapsApiKey || ''
    };
  }

  function persistSessionToCookies() {
    const p = state.prefs;
    CookieStore.set('geo360_device_id', p.memberId);
    if (p.circleId) CookieStore.set('geo360_circle_id', p.circleId);
    if (p.consent) CookieStore.set('geo360_consent', p.consent);
    CookieStore.set('geo360_auto_gps', p.autoGps ? '1' : '0');

    CookieStore.setJson('geo360_profile', {
      name: p.name,
      role: p.role,
      deviceType: p.deviceType,
      color: p.color,
      theme: p.theme,
      mapStyle: p.mapStyle,
      showTrails: p.showTrails
    });

    CookieStore.setJson('geo360_gps_cfg', {
      accuracyMode: p.accuracyMode,
      intervalMs: p.intervalMs,
      wakeLockEnabled: p.wakeLockEnabled
    });

    if (p.calibration) {
      CookieStore.setJson('geo360_gps_cal', p.calibration);
    } else {
      CookieStore.remove('geo360_gps_cal');
    }

    try {
      localStorage.setItem('geo360_extra', JSON.stringify({ googleMapsApiKey: p.googleMapsApiKey || '' }));
    } catch (_) {}
  }

  // --- Application State (Zero Fake Data + Google Identity Auth) ---
  const IDENTITY_DASHBOARD_URL = 'https://app.netlify.com/projects/geo360-rastreador-real/identity';
  const OWNER_PRE_REG_EMAIL = 'dionisio.frederico@gmail.com';

  const state = {
    prefs: loadSessionFromCookies(),
    auth: {
      ready: false,
      identityEnabled: false,
      settings: null,
      user: null,
      mode: 'login', // 'login' | 'signup'
      pendingInviteToken: null,
      guestDismissed: CookieStore.get('geo360_guest_ok') === '1'
    },
    circle: null,
    selectedMemberId: null,
    activeTab: 'people',
    sheetState: 'half',
    gpsActive: false,
    gpsWatchId: null,
    gpsPushTimer: null,
    bgWorker: null,
    keepAlive24h: CookieStore.get('geo360_keepalive_24h') !== '0',
    bgTokenData: CookieStore.getJson('geo360_bg_token', null),
    offlineQueue: [],
    nativeBgWatcherId: null,
    syncPollTimer: null,
    rawSensorCoords: null, // pure sensor reading before optional fine calibration
    myCoords: null,        // effective transmitted coordinates
    battery: { level: null, charging: false },
    wakeLockSentinel: null,
    deferredInstallPrompt: null,
    mapPickMode: null,     // null | 'place' | 'calibrate'
    pendingPlaceCoords: null,
    sosCountdownTimer: null,
    ringAudioTimer: null,
    handledRingIds: new Set(),
    seenEventIds: new Set(),
    initialMapCentered: false,
    geocodeCache: new Map(),
    lastGeocodeTs: 0,
    usingGoogleSdk: false,
    leafletMap: null,
    tileLayer: null,
    markerLayers: new Map(),
    placeLayers: new Map(),
    gmap: null,
    gmapOverlays: { markers: new Map(), places: new Map(), trails: new Map() }
  };

  const TILE_STYLES = {
    clean: {
      name: 'Padrão Google Clean',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      darkFilter: false
    },
    satellite: {
      name: 'Satélite Global',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: '&copy; Esri, Maxar, Earthstar Geographics',
      maxZoom: 19,
      darkFilter: false
    },
    dark: {
      name: 'Noturno Google Dark',
      url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
      darkFilter: true
    }
  };

  // --- Web Audio Chimes & Find My Device Ring ---
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, duration = 0.16, type = 'sine', gainVal = 0.12, delay = 0) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);
    gain.gain.setValueAtTime(0.001, ctx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(gainVal, ctx.currentTime + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime + delay);
    osc.stop(ctx.currentTime + delay + duration + 0.02);
  }

  function playNotificationChime() {
    playTone(587.33, 0.14, 'sine', 0.1, 0);
    playTone(880.0, 0.22, 'sine', 0.12, 0.12);
  }

  function playSosBeep(urgent = false) {
    if (urgent) {
      playTone(880, 0.22, 'sawtooth', 0.16, 0);
      playTone(660, 0.22, 'sawtooth', 0.16, 0.24);
    } else {
      playTone(740, 0.12, 'triangle', 0.14, 0);
    }
  }

  function startFindMyDeviceRing(fromName) {
    const overlay = document.getElementById('ringOverlay');
    const senderEl = document.getElementById('ringSenderName');
    if (senderEl) senderEl.textContent = fromName || 'Um membro do círculo';
    if (overlay) overlay.classList.remove('hidden');

    stopFindMyDeviceRing(false);
    const playMelody = () => {
      playTone(659.25, 0.15, 'sine', 0.2, 0);
      playTone(783.99, 0.15, 'sine', 0.2, 0.16);
      playTone(1046.5, 0.28, 'sine', 0.22, 0.32);
      if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
    };
    playMelody();
    state.ringAudioTimer = setInterval(playMelody, 1100);
  }

  function stopFindMyDeviceRing(hideModal = true) {
    if (state.ringAudioTimer) {
      clearInterval(state.ringAudioTimer);
      state.ringAudioTimer = null;
    }
    if (hideModal) {
      document.getElementById('ringOverlay')?.classList.add('hidden');
    }
  }

  // --- Helpers ---
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatRelativeTime(ts) {
    if (!ts) return 'agora';
    const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diffSec < 10) return 'ao vivo';
    if (diffSec < 60) return `há ${diffSec}s`;
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `há ${mins} min`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `há ${hrs}h`;
    return `há ${Math.floor(hrs / 24)}d`;
  }

  function formatDurationSince(ts) {
    if (!ts) return '';
    const mins = Math.max(1, Math.floor((Date.now() - ts) / 60000));
    if (mins < 60) return `${mins} min`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}h ${m}m` : `${h}h`;
  }

  function getBatteryIcon(level, charging) {
    if (charging) return 'battery_charging_full';
    if (level <= 15) return 'battery_alert';
    if (level <= 30) return 'battery_2_bar';
    if (level <= 60) return 'battery_4_bar';
    return 'battery_full';
  }

  function showToast(message, icon = 'notifications_active', tone = 'default') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `md3-toast tone-${tone}`;
    toast.innerHTML = `
      <span class="material-symbols-rounded toast-icon">${escapeHtml(icon)}</span>
      <span class="toast-text">${escapeHtml(message)}</span>
    `;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => toast.remove(), 300);
    }, 4200);
  }

  // --- Wake Lock API (Keeps Mobile GPS Active While Screen Is On) ---
  async function syncWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      if (state.gpsActive && state.prefs.wakeLockEnabled) {
        if (!state.wakeLockSentinel) {
          state.wakeLockSentinel = await navigator.wakeLock.request('screen');
          state.wakeLockSentinel.addEventListener('release', () => {
            state.wakeLockSentinel = null;
          });
        }
      } else if (state.wakeLockSentinel) {
        await state.wakeLockSentinel.release();
        state.wakeLockSentinel = null;
      }
    } catch (_) {}
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.gpsActive) {
      syncWakeLock();
      pollCircleNow();
    }
  });

  // --- Reverse Geocoding (Real Street Lookup) ---
  async function lookupAddressIfNeeded(member) {
    if (!member || member.currentPlaceName) return;
    const key = `${member.lat.toFixed(4)},${member.lng.toFixed(4)}`;
    if (state.geocodeCache.has(key)) {
      member.address = state.geocodeCache.get(key);
      return;
    }
    const now = Date.now();
    if (now - state.lastGeocodeTs < 2200) return;
    state.lastGeocodeTs = now;

    try {
      const resp = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${member.lat}&lon=${member.lng}&zoom=18&accept-language=pt-BR`
      );
      if (!resp.ok) return;
      const data = await resp.json();
      const road = data.address?.road || data.address?.pedestrian || data.address?.suburb;
      const houseNumber = data.address?.house_number ? `, ${data.address.house_number}` : '';
      const suburb = data.address?.suburb || data.address?.city_district || data.address?.town || data.address?.city;
      const formatted = road
        ? `${road}${houseNumber}${suburb && suburb !== road ? ' • ' + suburb : ''}`
        : data.display_name?.split(',').slice(0, 2).join(',');
      if (formatted) {
        state.geocodeCache.set(key, formatted);
        member.address = formatted;
        if (member.id === state.prefs.memberId && state.myCoords) {
          state.myCoords.address = formatted;
        }
        renderMembersList();
      }
    } catch (_) {}
  }

  // --- Map Engine (Zero Fake Coordinates: Neutral Brazil/World View Until Real GPS Arrives) ---
  function initMap() {
    if (state.prefs.googleMapsApiKey && state.prefs.googleMapsApiKey.trim().length > 15) {
      loadGoogleMapsSdk(state.prefs.googleMapsApiKey.trim());
      return;
    }
    initLeafletMap();
  }

  function initLeafletMap() {
    state.usingGoogleSdk = false;
    const mapEl = document.getElementById('map');
    mapEl.innerHTML = '';

    // Neutral overview until user's real device or circle member coordinates arrive
    const map = L.map('map', {
      zoomControl: false,
      attributionControl: true
    }).setView([-14.235, -51.925], 4);

    state.leafletMap = map;
    applyLeafletTileStyle(state.prefs.mapStyle);

    map.on('click', (e) => {
      handleMapTap(e.latlng.lat, e.latlng.lng);
    });
  }

  function applyLeafletTileStyle(styleKey) {
    if (!state.leafletMap) return;
    const effectiveKey = TILE_STYLES[styleKey] ? styleKey : 'clean';
    state.prefs.mapStyle = effectiveKey;
    persistSessionToCookies();

    if (state.tileLayer) {
      state.leafletMap.removeLayer(state.tileLayer);
    }
    const cfg = TILE_STYLES[effectiveKey];
    state.tileLayer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: cfg.maxZoom
    }).addTo(state.leafletMap);

    const mapContainer = document.getElementById('map');
    if (mapContainer) {
      mapContainer.classList.toggle('dark-tiles', Boolean(cfg.darkFilter));
      mapContainer.classList.toggle('clean-tiles', effectiveKey === 'clean');
    }
  }

  function loadGoogleMapsSdk(apiKey) {
    if (window.google && window.google.maps) {
      initGoogleNativeMap();
      return;
    }
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}`;
    script.async = true;
    script.onload = () => initGoogleNativeMap();
    script.onerror = () => {
      showToast('Chave Google Maps inválida. Mantendo mapa padrão gratuito.', 'warning', 'warn');
      state.prefs.googleMapsApiKey = '';
      persistSessionToCookies();
      initLeafletMap();
      syncAllMapLayers(true);
    };
    document.head.appendChild(script);
  }

  function initGoogleNativeMap() {
    if (state.leafletMap) {
      state.leafletMap.remove();
      state.leafletMap = null;
      state.markerLayers.clear();
      state.placeLayers.clear();
    }
    state.usingGoogleSdk = true;
    const center = state.myCoords
      ? { lat: state.myCoords.lat, lng: state.myCoords.lng }
      : { lat: -14.235, lng: -51.925 };

    state.gmap = new google.maps.Map(document.getElementById('map'), {
      center,
      zoom: state.myCoords ? 16 : 4,
      disableDefaultUI: true,
      mapTypeId: state.prefs.mapStyle === 'satellite' ? 'hybrid' : 'roadmap'
    });

    state.gmap.addListener('click', (e) => {
      if (e.latLng) handleMapTap(e.latLng.lat(), e.latLng.lng());
    });

    syncAllMapLayers(true);
  }

  function handleMapTap(lat, lng) {
    if (!state.mapPickMode) return;
    const mode = state.mapPickMode;
    state.mapPickMode = null;
    document.getElementById('mapPickBanner')?.classList.add('hidden');

    if (mode === 'place') {
      state.pendingPlaceCoords = { lat, lng };
      openModal('placeModal');
      document.getElementById('placeCoordsPreview').textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    } else if (mode === 'calibrate') {
      applyManualMapCalibration(lat, lng);
    }
  }

  // --- Custom 360 Pin Builder ---
  function buildMemberPinHtml(member) {
    const isMe = member.id === state.prefs.memberId;
    const isSelected = member.id === state.selectedMemberId;
    const isDriving = (member.speedKmh || 0) >= 18;
    const isMoving = (member.speedKmh || 0) >= 3;
    const hasBat = typeof member.battery === 'number';
    const lowBat = hasBat && member.battery <= 20 && !member.charging;

    let statusBadge = '';
    if (member.sosActive) {
      statusBadge = `<span class="pin-badge sos"><span class="material-symbols-rounded">sos</span></span>`;
    } else if (isDriving) {
      statusBadge = `<span class="pin-badge driving"><span class="material-symbols-rounded">directions_car</span>${member.speedKmh}</span>`;
    } else if (lowBat) {
      statusBadge = `<span class="pin-badge low-bat"><span class="material-symbols-rounded">battery_alert</span>${member.battery}%</span>`;
    } else if (isMoving) {
      statusBadge = `<span class="pin-badge walking"><span class="material-symbols-rounded">directions_walk</span></span>`;
    }

    const avatarContent = member.pictureUrl
      ? `<img src="${escapeHtml(member.pictureUrl)}" alt="${escapeHtml(member.name)}" referrerpolicy="no-referrer" />`
      : escapeHtml(member.initials || 'EU');

    return `
      <div class="pin-360-wrapper ${isSelected ? 'selected' : ''} ${member.sosActive ? 'sos-pulse' : ''} ${isMe ? 'is-me' : ''}" style="--pin-color: ${escapeHtml(member.color || '#0b57d0')}">
        <div class="pin-halo"></div>
        ${statusBadge}
        <div class="pin-teardrop">
          <div class="pin-avatar">${avatarContent}</div>
        </div>
        <div class="pin-name-pill">${escapeHtml(isMe ? `${member.name.split(' ')[0]} (Você)` : member.name.split(' ')[0])}</div>
      </div>
    `;
  }

  function buildPlaceMarkerHtml(place) {
    return `
      <div class="place-map-chip" style="--place-color: ${escapeHtml(place.color || '#0b57d0')}">
        <span class="material-symbols-rounded">${escapeHtml(place.icon || 'location_on')}</span>
        <span class="place-chip-label">${escapeHtml(place.name)}</span>
      </div>
    `;
  }

  function syncAllMapLayers(fitBounds = false) {
    if (!state.circle) return;
    if (state.usingGoogleSdk && state.gmap) {
      syncGoogleMapLayers(fitBounds);
      return;
    }
    if (!state.leafletMap) return;

    const members = Object.values(state.circle.members || {});
    const places = state.circle.places || [];

    // 1. Places
    const activePlaceIds = new Set(places.map((p) => p.id));
    for (const [id, layers] of state.placeLayers.entries()) {
      if (!activePlaceIds.has(id)) {
        state.leafletMap.removeLayer(layers.circle);
        state.leafletMap.removeLayer(layers.labelMarker);
        state.placeLayers.delete(id);
      }
    }

    for (const place of places) {
      const existing = state.placeLayers.get(place.id);
      const icon = L.divIcon({
        className: 'custom-place-div-icon',
        html: buildPlaceMarkerHtml(place),
        iconSize: [140, 30],
        iconAnchor: [70, -10]
      });

      if (existing) {
        existing.circle.setLatLng([place.lat, place.lng]);
        existing.circle.setRadius(place.radius);
        existing.circle.setStyle({ color: place.color, fillColor: place.color });
        existing.labelMarker.setLatLng([place.lat, place.lng]);
        existing.labelMarker.setIcon(icon);
      } else {
        const circle = L.circle([place.lat, place.lng], {
          radius: place.radius,
          color: place.color || '#0b57d0',
          weight: 2,
          dashArray: '6 4',
          fillColor: place.color || '#0b57d0',
          fillOpacity: 0.12
        }).addTo(state.leafletMap);

        const labelMarker = L.marker([place.lat, place.lng], { icon })
          .addTo(state.leafletMap)
          .on('click', () => {
            focusCoordinates(place.lat, place.lng, 17);
            switchTab('places');
          });

        state.placeLayers.set(place.id, { circle, labelMarker });
      }
    }

    // 2. Real Members & Breadcrumb Trails
    const activeMemberIds = new Set(members.map((m) => m.id));
    for (const [id, layers] of state.markerLayers.entries()) {
      if (!activeMemberIds.has(id)) {
        state.leafletMap.removeLayer(layers.marker);
        state.leafletMap.removeLayer(layers.accuracyCircle);
        if (layers.trailLine) state.leafletMap.removeLayer(layers.trailLine);
        state.markerLayers.delete(id);
      }
    }

    for (const member of members) {
      const icon = L.divIcon({
        className: 'custom-360-div-icon',
        html: buildMemberPinHtml(member),
        iconSize: [68, 78],
        iconAnchor: [34, 62]
      });

      const trailLatLngs = (member.trail || []).map((pt) => [pt.lat, pt.lng]);
      if (trailLatLngs.length > 0) trailLatLngs.push([member.lat, member.lng]);

      const showThisTrail =
        state.prefs.showTrails &&
        trailLatLngs.length > 1 &&
        (!state.selectedMemberId || state.selectedMemberId === member.id);

      const existing = state.markerLayers.get(member.id);
      if (existing) {
        existing.marker.setLatLng([member.lat, member.lng]);
        existing.marker.setIcon(icon);
        existing.marker.setZIndexOffset(member.id === state.selectedMemberId ? 900 : member.sosActive ? 1000 : 300);
        existing.accuracyCircle.setLatLng([member.lat, member.lng]);
        existing.accuracyCircle.setRadius(Math.min(member.accuracy || 15, 600));

        if (showThisTrail) {
          if (existing.trailLine) {
            existing.trailLine.setLatLngs(trailLatLngs);
          } else {
            existing.trailLine = L.polyline(trailLatLngs, {
              color: member.color || '#0b57d0',
              weight: 4,
              opacity: 0.65,
              dashArray: '8 6'
            }).addTo(state.leafletMap);
          }
        } else if (existing.trailLine) {
          state.leafletMap.removeLayer(existing.trailLine);
          existing.trailLine = null;
        }
      } else {
        const accuracyCircle = L.circle([member.lat, member.lng], {
          radius: Math.min(member.accuracy || 15, 600),
          color: member.color || '#0b57d0',
          weight: 1,
          opacity: 0.35,
          fillColor: member.color || '#0b57d0',
          fillOpacity: 0.08,
          interactive: false
        }).addTo(state.leafletMap);

        const marker = L.marker([member.lat, member.lng], { icon, zIndexOffset: 300 })
          .addTo(state.leafletMap)
          .on('click', () => selectMember(member.id, true));

        let trailLine = null;
        if (showThisTrail) {
          trailLine = L.polyline(trailLatLngs, {
            color: member.color || '#0b57d0',
            weight: 4,
            opacity: 0.65,
            dashArray: '8 6'
          }).addTo(state.leafletMap);
        }

        state.markerLayers.set(member.id, { marker, accuracyCircle, trailLine });
      }

      if (!member.currentPlaceName && !member.address) {
        lookupAddressIfNeeded(member);
      }
    }

    if ((fitBounds || !state.initialMapCentered) && (members.length > 0 || places.length > 0)) {
      state.initialMapCentered = true;
      fitCircleBounds();
    }
  }

  function syncGoogleMapLayers(fitBounds = false) {
    const gmap = state.gmap;
    if (!gmap || !state.circle) return;

    for (const c of state.gmapOverlays.places.values()) c.setMap(null);
    state.gmapOverlays.places.clear();
    for (const place of state.circle.places || []) {
      const circle = new google.maps.Circle({
        strokeColor: place.color || '#0b57d0',
        strokeOpacity: 0.85,
        strokeWeight: 2,
        fillColor: place.color || '#0b57d0',
        fillOpacity: 0.14,
        map: gmap,
        center: { lat: place.lat, lng: place.lng },
        radius: place.radius
      });
      state.gmapOverlays.places.set(place.id, circle);
    }

    const members = Object.values(state.circle.members || {});
    const activeIds = new Set(members.map((m) => m.id));
    for (const [id, m] of state.gmapOverlays.markers.entries()) {
      if (!activeIds.has(id)) {
        m.setMap(null);
        state.gmapOverlays.markers.delete(id);
      }
    }

    for (const member of members) {
      const pos = { lat: member.lat, lng: member.lng };
      let marker = state.gmapOverlays.markers.get(member.id);
      if (!marker) {
        marker = new google.maps.Marker({
          position: pos,
          map: gmap,
          title: member.name,
          label: { text: member.initials || 'EU', color: '#fff', fontWeight: 'bold', fontSize: '12px' },
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 18,
            fillColor: member.sosActive ? '#b3261e' : member.color || '#0b57d0',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 3
          }
        });
        marker.addListener('click', () => selectMember(member.id, true));
        state.gmapOverlays.markers.set(member.id, marker);
      } else {
        marker.setPosition(pos);
      }
    }

    if (fitBounds && members.length > 0) fitCircleBounds();
  }

  function focusCoordinates(lat, lng, zoom = 17) {
    if (state.usingGoogleSdk && state.gmap) {
      state.gmap.panTo({ lat, lng });
      state.gmap.setZoom(zoom);
    } else if (state.leafletMap) {
      const isDesktop = window.innerWidth >= 900;
      if (isDesktop) {
        const targetPoint = state.leafletMap.project([lat, lng], zoom).subtract([190, 0]);
        const offsetLatLng = state.leafletMap.unproject(targetPoint, zoom);
        state.leafletMap.flyTo(offsetLatLng, zoom, { duration: 0.65 });
      } else {
        state.leafletMap.flyTo([lat, lng], zoom, { duration: 0.65 });
      }
    }
  }

  function fitCircleBounds() {
    if (!state.circle) return;
    const pts = [];
    for (const m of Object.values(state.circle.members || {})) pts.push([m.lat, m.lng]);
    for (const p of state.circle.places || []) pts.push([p.lat, p.lng]);

    if (pts.length === 0) {
      if (state.myCoords) {
        focusCoordinates(state.myCoords.lat, state.myCoords.lng, 17);
      } else {
        showToast('Ative seu GPS para posicionar o mapa na sua localização real.', 'my_location', 'default');
      }
      return;
    }

    if (pts.length === 1) {
      focusCoordinates(pts[0][0], pts[0][1], 17);
      return;
    }

    if (state.usingGoogleSdk && state.gmap) {
      const bounds = new google.maps.LatLngBounds();
      pts.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
      state.gmap.fitBounds(bounds, 60);
    } else if (state.leafletMap) {
      const bounds = L.latLngBounds(pts);
      const isMobile = window.innerWidth < 900;
      state.leafletMap.fitBounds(bounds, {
        paddingTopLeft: isMobile ? [30, 80] : [495, 95],
        paddingBottomRight: isMobile ? [30, 290] : [90, 55],
        maxZoom: 17
      });
    }
  }

  // --- Cloud Circle Lifecycle & Real-Time Polling ---
  function setCloudOnlineUi(online) {
    const chip = document.getElementById('liveStatusChip');
    if (!chip) return;
    chip.classList.toggle('online', online);
    chip.querySelector('.status-label').textContent = online ? 'Nuvem Ao Vivo' : 'Reconectando';
  }

  async function ensureInitialCircle() {
    // 1. Check URL invite link (?join=CODE)
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');
    if (joinParam) {
      try {
        const res = await fetch('/api/circles/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ inviteCode: joinParam })
        });
        if (res.ok) {
          const circle = await res.json();
          applyIncomingCircle(circle, true);
          window.history.replaceState({}, '', '/');
          showToast(`Conectado ao círculo "${circle.name}"!`, 'diversity_3', 'success');
          startCloudSyncLoop();
          return;
        }
      } catch (_) {}
    }

    // 2. Check existing Circle ID stored in Cookie
    if (state.prefs.circleId) {
      try {
        const res = await fetch(`/api/circles/${encodeURIComponent(state.prefs.circleId)}`);
        if (res.ok) {
          const circle = await res.json();
          applyIncomingCircle(circle, true);
          startCloudSyncLoop();
          return;
        }
      } catch (_) {}
    }

    // 3. Create a brand-new 100% clean real Circle and store in Cookie
    try {
      const res = await fetch('/api/circles/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Meu Círculo 360' })
      });
      if (res.ok) {
        const circle = await res.json();
        applyIncomingCircle(circle, true);
        startCloudSyncLoop();
      }
    } catch (err) {
      setCloudOnlineUi(false);
      showToast('Sem conexão com o servidor no momento.', 'cloud_off', 'danger');
    }
  }

  function applyIncomingCircle(circle, isInitial = false) {
    if (!circle) return;
    const prevCircle = state.circle;
    state.circle = circle;
    state.prefs.circleId = circle.id;
    persistSessionToCookies();
    setCloudOnlineUi(true);

    // Seed seen event IDs on initial load so past events don't chime
    if (isInitial) {
      for (const ev of circle.events || []) state.seenEventIds.add(ev.id);
      for (const r of circle.rings || []) state.handledRingIds.add(r.id);
    } else {
      // Check new events from other devices
      for (const ev of (circle.events || []).slice(0, 5)) {
        if (!state.seenEventIds.has(ev.id)) {
          state.seenEventIds.add(ev.id);
          if (ev.type === 'sos_start') {
            playSosBeep(true);
            showToast(ev.message, 'sos', 'danger');
          } else if (ev.memberId && ev.memberId !== state.prefs.memberId) {
            if (ev.type === 'geofence_enter' || ev.type === 'checkin' || ev.type === 'member_joined') {
              playNotificationChime();
              showToast(ev.message, 'notifications_active', 'success');
            }
          }
        }
      }
    }

    // Check incoming "Find My Device" ring signals targeted at THIS device
    const now = Date.now();
    for (const ring of circle.rings || []) {
      if (
        !state.handledRingIds.has(ring.id) &&
        ring.targetMemberId === state.prefs.memberId &&
        now - ring.ts < 25000
      ) {
        state.handledRingIds.add(ring.id);
        startFindMyDeviceRing(ring.fromName);
      }
    }

    const hadMembersBefore = prevCircle && Object.keys(prevCircle.members || {}).length > 0;
    const hasMembersNow = Object.keys(circle.members || {}).length > 0;

    renderAll();
    syncAllMapLayers(isInitial || (!hadMembersBefore && hasMembersNow));
  }

  function startCloudSyncLoop() {
    if (state.syncPollTimer) clearInterval(state.syncPollTimer);
    state.syncPollTimer = setInterval(pollCircleNow, 3000);
  }

  async function pollCircleNow() {
    if (!state.circle) return;
    try {
      const res = await fetch(`/api/circles/${encodeURIComponent(state.circle.id)}`);
      if (res.ok) {
        const fresh = await res.json();
        applyIncomingCircle(fresh, false);
      }
    } catch (_) {
      setCloudOnlineUi(false);
    }
  }

  // --- Real-Time Browser Geolocation + Fine Calibration + Battery ---
  async function initBatteryTelemetry() {
    if ('getBattery' in navigator) {
      try {
        const bat = await navigator.getBattery();
        const updateBat = () => {
          state.battery.level = Math.round(bat.level * 100);
          state.battery.charging = Boolean(bat.charging);
        };
        updateBat();
        bat.addEventListener('levelchange', updateBat);
        bat.addEventListener('chargingchange', updateBat);
      } catch (_) {}
    }
  }

  function computeEffectiveCoords(raw) {
    if (!raw) return null;
    const cal = state.prefs.calibration;
    if (!cal) {
      return { ...raw, calibrated: false };
    }
    if (cal.mode === 'offset' && typeof cal.dLat === 'number' && typeof cal.dLng === 'number') {
      return {
        ...raw,
        lat: raw.lat + cal.dLat,
        lng: raw.lng + cal.dLng,
        accuracy: Math.min(raw.accuracy || 15, 10),
        calibrated: true
      };
    }
    if (cal.mode === 'fixed' && typeof cal.fixedLat === 'number' && typeof cal.fixedLng === 'number') {
      return {
        ...raw,
        lat: cal.fixedLat,
        lng: cal.fixedLng,
        accuracy: 5,
        speedKmh: 0,
        calibrated: true
      };
    }
    return { ...raw, calibrated: false };
  }

  function startRealTimeGps(centerOnFix = true) {
    ensureAudio();
    if (!('geolocation' in navigator)) {
      showToast('Seu navegador não possui suporte a geolocalização.', 'location_disabled', 'danger');
      return;
    }

    // Save consent & auto-gps in cookies
    state.prefs.consent = 'granted_gps';
    state.prefs.autoGps = true;
    persistSessionToCookies();
    document.getElementById('cookieConsentBanner')?.classList.add('hidden');

    if (state.gpsWatchId !== null) {
      navigator.geolocation.clearWatch(state.gpsWatchId);
      state.gpsWatchId = null;
    }

    const highAcc = state.prefs.accuracyMode !== 'balanced';
    const geoOptions = {
      enableHighAccuracy: highAcc,
      maximumAge: highAcc ? 0 : 5000,
      timeout: 20000
    };

    const gpsBtn = document.getElementById('gpsToggleBtn');
    if (gpsBtn) {
      gpsBtn.innerHTML = `<span class="material-symbols-rounded">sync</span><span class="hide-xs">Obtendo GPS...</span>`;
    }

    let firstFixDone = false;

    state.gpsWatchId = navigator.geolocation.watchPosition(
      async (pos) => {
        state.gpsActive = true;
        state.rawSensorCoords = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy || 15,
          speedKmh: pos.coords.speed && pos.coords.speed > 0 ? Math.round(pos.coords.speed * 3.6) : 0,
          heading: pos.coords.heading || 0
        };

        state.myCoords = computeEffectiveCoords(state.rawSensorCoords);
        updateGpsUiButton();
        updateGpsTuneReadout();
        syncWakeLock();

        await publishMyLocation();

        if (!firstFixDone && centerOnFix) {
          firstFixDone = true;
          focusCoordinates(state.myCoords.lat, state.myCoords.lng, 17);
          showToast('Localização real conectada em tempo real!', 'my_location', 'success');
        }
      },
      (err) => {
        state.gpsActive = false;
        updateGpsUiButton();
        updateGpsTuneReadout();
        if (err.code === 1) {
          showToast(
            'Permissão de localização bloqueada no navegador. Libere o cadeado de localização na barra de endereço ou ajuste manualmente no mapa.',
            'location_disabled',
            'danger'
          );
        } else {
          showToast(
            'Aguardando sinal GPS/Wi-Fi do aparelho. Você também pode abrir "Ajustar GPS" para calibrar.',
            'location_searching',
            'warn'
          );
        }
      },
      geoOptions
    );

    // Periodic heartbeat push via Unthrottled Web Worker (works even in minimized/background browser tabs!)
    startBackgroundWorkerHeartbeat();
    // Also activate Native Android Foreground Service if running inside Geo360-24h.apk
    initNativeApk24hService();
  }

  function applyManualMapCalibration(exactLat, exactLng) {
    if (state.rawSensorCoords) {
      // Calculate exact offset relative to live sensor so future movements still track dynamically!
      state.prefs.calibration = {
        mode: 'offset',
        dLat: exactLat - state.rawSensorCoords.lat,
        dLng: exactLng - state.rawSensorCoords.lng
      };
      state.myCoords = computeEffectiveCoords(state.rawSensorCoords);
    } else {
      // User's PC has no GPS sensor or permission yet: set calibrated fixed position
      state.prefs.calibration = {
        mode: 'fixed',
        fixedLat: exactLat,
        fixedLng: exactLng
      };
      state.gpsActive = true;
      state.myCoords = {
        lat: exactLat,
        lng: exactLng,
        accuracy: 5,
        speedKmh: 0,
        heading: 0,
        calibrated: true
      };
    }

    state.prefs.consent = 'granted_gps';
    persistSessionToCookies();
    document.getElementById('cookieConsentBanner')?.classList.add('hidden');
    updateGpsUiButton();
    updateGpsTuneReadout();
    publishMyLocation();
    focusCoordinates(exactLat, exactLng, 18);
    showToast('Posição calibrada e salva nos cookies com sucesso!', 'check_circle', 'success');
  }

  function clearCalibration() {
    state.prefs.calibration = null;
    persistSessionToCookies();
    if (state.rawSensorCoords) {
      state.myCoords = computeEffectiveCoords(state.rawSensorCoords);
      publishMyLocation();
      focusCoordinates(state.myCoords.lat, state.myCoords.lng, 17);
    }
    updateGpsTuneReadout();
    showToast('Calibração removida: usando leitura pura do sensor.', 'sensors', 'default');
  }

  function updateGpsUiButton() {
    const gpsBtn = document.getElementById('gpsToggleBtn');
    if (!gpsBtn) return;
    if (state.gpsActive && state.myCoords) {
      gpsBtn.classList.add('active');
      gpsBtn.innerHTML = `<span class="material-symbols-rounded">my_location</span><span class="hide-xs">GPS Ativo (±${Math.round(state.myCoords.accuracy || 10)}m)</span>`;
    } else {
      gpsBtn.classList.remove('active');
      gpsBtn.innerHTML = `<span class="material-symbols-rounded">location_searching</span><span class="hide-xs">Ativar GPS</span>`;
    }
  }

  async function publishMyLocation() {
    if (!state.circle || !state.myCoords) return;

    // Load any buffered offline points from localStorage
    let storedQueue = [];
    try {
      storedQueue = JSON.parse(localStorage.getItem('geo360_offline_pts') || '[]');
    } catch (_) {}

    if (!navigator.onLine) {
      storedQueue.push({
        lat: state.myCoords.lat,
        lng: state.myCoords.lng,
        speedKmh: state.myCoords.speedKmh || 0,
        ts: Date.now()
      });
      if (storedQueue.length > 100) storedQueue.shift();
      try {
        localStorage.setItem('geo360_offline_pts', JSON.stringify(storedQueue));
      } catch (_) {}
      setCloudOnlineUi(false);
      return;
    }

    try {
      const res = await fetch('/api/location', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          circleId: state.circle.id,
          memberId: state.prefs.memberId,
          name: state.prefs.name,
          role: state.prefs.role,
          deviceType: state.prefs.deviceType,
          color: state.prefs.color,
          pictureUrl: state.auth.user?.pictureUrl || null,
          lat: state.myCoords.lat,
          lng: state.myCoords.lng,
          accuracy: state.myCoords.accuracy,
          calibrated: Boolean(state.myCoords.calibrated),
          speedKmh: state.myCoords.speedKmh,
          heading: state.myCoords.heading,
          battery: state.battery.level,
          charging: state.battery.charging,
          address: state.myCoords.address || null
        })
      });
      if (res.ok) {
        if (storedQueue.length > 0 && state.bgTokenData?.token) {
          // Flush offline trail points via 24h background endpoint
          fetch(`/api/bg-track/${encodeURIComponent(state.bgTokenData.token)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              lat: state.myCoords.lat,
              lng: state.myCoords.lng,
              accuracy: state.myCoords.accuracy,
              speedKmh: state.myCoords.speedKmh,
              batch: storedQueue
            })
          }).catch(() => {});
          localStorage.removeItem('geo360_offline_pts');
        }
        const data = await res.json();
        if (data.circle) {
          applyIncomingCircle(data.circle, false);
        }
      }
    } catch (_) {
      setCloudOnlineUi(false);
    }
  }

  // --- 24/7 Background Web Worker + Native APK Foreground Service + Token Setup ---
  function startBackgroundWorkerHeartbeat() {
    const ms = Math.max(2500, state.prefs.intervalMs || 4000);
    if (state.gpsPushTimer) {
      clearInterval(state.gpsPushTimer);
      state.gpsPushTimer = null;
    }

    if (state.keepAlive24h && typeof Worker !== 'undefined') {
      try {
        if (!state.bgWorker) {
          state.bgWorker = new Worker('/bg-worker.js');
          state.bgWorker.onmessage = (e) => {
            if (e.data?.type === 'bg_tick') {
              if (state.gpsActive && state.myCoords) publishMyLocation();
              else pollCircleNow();
            }
          };
        }
        state.bgWorker.postMessage({ cmd: 'start', intervalMs: ms });
        return;
      } catch (_) {}
    }

    state.gpsPushTimer = setInterval(() => {
      if (state.gpsActive && state.myCoords) publishMyLocation();
    }, ms);
  }

  async function ensureBg24hToken(rotate = false) {
    if (!state.circle) return null;
    if (!rotate && state.bgTokenData && state.bgTokenData.circleId === state.circle.id) {
      return state.bgTokenData;
    }
    try {
      const res = await fetch('/api/bg/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          circleId: state.circle.id,
          memberId: state.prefs.memberId,
          name: state.prefs.name,
          role: state.prefs.role,
          deviceType: state.prefs.deviceType,
          color: state.prefs.color,
          pictureUrl: state.auth.user?.pictureUrl || null,
          rotate
        })
      });
      if (res.ok) {
        const data = await res.json();
        state.bgTokenData = { ...data, circleId: state.circle.id };
        CookieStore.setJson('geo360_bg_token', state.bgTokenData, 365);
        return state.bgTokenData;
      }
    } catch (_) {}
    return null;
  }

  async function open24hModal() {
    openModal('modal24h');
    document.getElementById('toggleBrowserKeepAlive24h').checked = Boolean(state.keepAlive24h);
    const statusEl = document.getElementById('bg24hTokenStatus');
    const urlEl = document.getElementById('bg24hEndpointUrl');
    const otrcLink = document.getElementById('btnDownloadOwnTracksCfg');

    statusEl.textContent = 'Sincronizando chave...';
    const tokenInfo = await ensureBg24hToken(false);
    if (tokenInfo) {
      urlEl.textContent = tokenInfo.trackUrl;
      otrcLink.href = tokenInfo.owntracksConfigUrl;
      statusEl.textContent = 'Pronto • 24h Online';
    } else {
      urlEl.textContent = 'Erro ao gerar chave. Verifique sua conexão.';
      statusEl.textContent = 'Offline';
    }
  }

  async function sendTest24hPing() {
    const tokenInfo = await ensureBg24hToken(false);
    if (!tokenInfo) return;

    const coords = state.myCoords || {
      lat: state.leafletMap ? state.leafletMap.getCenter().lat : -23.5505,
      lng: state.leafletMap ? state.leafletMap.getCenter().lng : -46.6333,
      accuracy: 12,
      speedKmh: 0
    };

    const statusEl = document.getElementById('bg24hTokenStatus');
    statusEl.textContent = 'Testando túnel 24h...';

    try {
      const res = await fetch(tokenInfo.trackUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: coords.lat,
          lng: coords.lng,
          accuracy: coords.accuracy || 12,
          speedKmh: coords.speedKmh || 0,
          battery: state.battery.level,
          charging: state.battery.charging,
          source: '24h Verificado'
        })
      });
      if (res.ok) {
        statusEl.textContent = 'Confirmado • Recebendo 24h!';
        await pollCircleNow();
        showToast('Túnel 24h testado e confirmado na nuvem!', 'verified', 'success');
      }
    } catch (_) {
      statusEl.textContent = 'Falha no teste';
    }
  }

  // Native Android APK Foreground Service Auto-Start (when running inside Geo360-24h.apk)
  async function initNativeApk24hService() {
    const capBg = window.Capacitor?.Plugins?.BackgroundGeolocation;
    if (!capBg || state.nativeBgWatcherId) return;

    const tokenInfo = await ensureBg24hToken(false);
    if (!tokenInfo) return;

    try {
      state.nativeBgWatcherId = await capBg.addWatcher(
        {
          backgroundMessage: 'Transmitindo localização em tempo real com o app fechado.',
          backgroundTitle: 'Geo360 • Proteção 24h Ativa',
          requestPermissions: true,
          stale: false,
          distanceFilter: 15
        },
        (location, error) => {
          if (error || !location) return;
          fetch(tokenInfo.trackUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              lat: location.latitude,
              lng: location.longitude,
              accuracy: location.accuracy || 10,
              speedKmh: location.speed && location.speed > 0 ? Math.round(location.speed * 3.6) : 0,
              heading: location.bearing || 0,
              battery: state.battery.level,
              charging: state.battery.charging,
              source: 'APK Nativo 24h'
            })
          }).catch(() => {});
        }
      );
      showToast('Serviço Nativo Android 24h iniciado em segundo plano!', 'shield_lock', 'success');
    } catch (_) {}
  }

  // --- UI Rendering ---
  function renderAll() {
    renderHeader();
    renderSosBanner();
    renderMembersList();
    renderSelectedMemberDetail();
    renderPlacesList();
    renderSafetyDriveSummary();
    renderEventsList();
  }

  function renderHeader() {
    if (!state.circle) return;
    document.getElementById('currentCircleName').textContent = state.circle.name;
    document.getElementById('circleCountBadge').textContent = Object.keys(state.circle.members || {}).length;

    const myAv = document.getElementById('myAvatarTop');
    const myAvImg = document.getElementById('myAvatarImg');
    if (state.auth.user?.pictureUrl && myAvImg && myAv) {
      myAvImg.src = state.auth.user.pictureUrl;
      myAvImg.referrerPolicy = 'no-referrer';
      myAvImg.classList.remove('hidden');
      myAv.classList.add('hidden');
    } else if (myAv) {
      myAvImg?.classList.add('hidden');
      myAv.classList.remove('hidden');
      const cleaned = state.prefs.name.replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ').trim();
      const initials =
        cleaned
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() || '')
          .join('') || 'FD';
      myAv.textContent = initials;
      myAv.style.backgroundColor = state.prefs.color;
    }
    updateGpsUiButton();
  }

  function renderSosBanner() {
    const banner = document.getElementById('sosBanner');
    if (!banner || !state.circle) return;
    const sosMembers = Object.values(state.circle.members || {}).filter((m) => m.sosActive);
    if (sosMembers.length === 0) {
      banner.classList.add('hidden');
      return;
    }
    const target = sosMembers[0];
    banner.classList.remove('hidden');
    document.getElementById('sosBannerText').textContent =
      `EMERGÊNCIA SOS ATIVA: ${target.name} (${target.lat.toFixed(5)}, ${target.lng.toFixed(5)})`;
    document.getElementById('btnSosFocus').onclick = () => selectMember(target.id, true);
    document.getElementById('btnSosResolve').onclick = () => cancelSosAlert(target.id);
  }

  function renderMembersList() {
    const container = document.getElementById('membersList');
    if (!container || !state.circle) return;

    const members = Object.values(state.circle.members || {}).sort((a, b) => {
      if (a.id === state.prefs.memberId) return -1;
      if (b.id === state.prefs.memberId) return 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    let html = '';

    const meInCircle = members.some((m) => m.id === state.prefs.memberId);
    if (!meInCircle) {
      html += `
        <div class="activate-gps-banner" id="cardActivateMyGps">
          <div class="activate-icon">
            <span class="material-symbols-rounded">my_location</span>
          </div>
          <div class="activate-body">
            <strong>Transmitir localização deste aparelho</strong>
            <span>Toque para autorizar o GPS em tempo real no mapa.</span>
          </div>
          <button class="md3-btn filled compact">Ativar</button>
        </div>
      `;
    }

    if (members.length === 0) {
      html += `
        <div class="real-empty-state">
          <span class="material-symbols-rounded empty-radar-icon">satellite_alt</span>
          <strong>Aguardando aparelhos reais no círculo</strong>
          <p>Nenhuma informação fictícia é exibida. Ative seu GPS acima ou toque em <strong>Conectar Celular</strong> para parear outro smartphone via QR Code.</p>
        </div>
      `;
    }

    for (const m of members) {
      const isMe = m.id === state.prefs.memberId;
      const isSelected = m.id === state.selectedMemberId;
      const speed = m.speedKmh || 0;
      const hasBat = typeof m.battery === 'number';
      const lowBat = hasBat && m.battery <= 20 && !m.charging;
      const stale = Date.now() - (m.updatedAt || 0) > 120000;

      let locationLine = '';
      let statusIcon = m.deviceType === 'desktop' ? 'computer' : 'smartphone';
      let statusClass = 'stationary';

      if (m.sosActive) {
        statusIcon = 'sos';
        statusClass = 'sos';
        locationLine = 'Pedido de emergência SOS ativo!';
      } else if (speed >= 18) {
        statusIcon = 'directions_car';
        statusClass = 'driving';
        locationLine = `Em veículo (${speed} km/h)${m.address ? ' • ' + m.address : ''}`;
      } else if (m.currentPlaceName) {
        statusIcon = 'where_to_vote';
        statusClass = 'at-place';
        const since = formatDurationSince(m.placeSince);
        locationLine = `Em ${m.currentPlaceName}${since ? ' • há ' + since : ''}`;
      } else if (speed >= 3) {
        statusIcon = 'directions_walk';
        statusClass = 'walking';
        locationLine = `Em movimento (${speed} km/h)${m.address ? ' • ' + m.address : ''}`;
      } else {
        locationLine = m.address || `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`;
      }

      const memberAvContent = m.pictureUrl
        ? `<img src="${escapeHtml(m.pictureUrl)}" alt="${escapeHtml(m.name)}" referrerpolicy="no-referrer" />`
        : escapeHtml(m.initials || 'EU');

      html += `
        <div class="member-card ${isSelected ? 'selected' : ''} ${m.sosActive ? 'sos-card' : ''}" data-member-id="${escapeHtml(m.id)}">
          <div class="member-avatar-wrap" style="--avatar-color: ${escapeHtml(m.color || '#0b57d0')}">
            <div class="member-avatar">${memberAvContent}</div>
            <span class="member-mini-status ${statusClass}">
              <span class="material-symbols-rounded">${statusIcon}</span>
            </span>
          </div>

          <div class="member-info">
            <div class="member-top-row">
              <span class="member-name">
                ${escapeHtml(m.name)}
                ${isMe ? '<em class="you-tag">Este aparelho</em>' : ''}
                ${m.mode24h ? '<em class="badge-24h-tag">24h Ativo</em>' : ''}
              </span>
              <span class="member-updated ${stale ? 'stale' : 'live'}">${formatRelativeTime(m.updatedAt)}</span>
            </div>
            <div class="member-place-row ${statusClass}">
              <span>${escapeHtml(locationLine)}</span>
            </div>
            <div class="member-telemetry">
              ${
                hasBat
                  ? `<span class="telemetry-pill ${lowBat ? 'low-bat' : ''}">
                      <span class="material-symbols-rounded">${getBatteryIcon(m.battery, m.charging)}</span>
                      ${m.battery}%
                    </span>`
                  : ''
              }
              <span class="telemetry-pill">
                <span class="material-symbols-rounded">${m.calibrated ? 'pin_drop' : 'radar'}</span>
                ±${m.accuracy || 10}m${m.calibrated ? ' (Calibrado)' : ''}
              </span>
              ${speed > 0 ? `<span class="telemetry-pill speed"><span class="material-symbols-rounded">speed</span>${speed} km/h</span>` : ''}
            </div>
          </div>

          <button class="icon-btn member-directions-btn" data-route-member="${escapeHtml(m.id)}" title="Abrir rota no Google Maps">
            <span class="material-symbols-rounded">directions</span>
          </button>
        </div>
      `;
    }

    container.innerHTML = html;

    const activateCard = document.getElementById('cardActivateMyGps');
    if (activateCard) {
      activateCard.onclick = () => startRealTimeGps(true);
    }

    container.querySelectorAll('.member-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        const routeBtn = e.target.closest('[data-route-member]');
        if (routeBtn) {
          e.stopPropagation();
          const m = state.circle.members[routeBtn.dataset.routeMember];
          if (m) openGoogleMapsDirections(m.lat, m.lng);
          return;
        }
        selectMember(card.dataset.memberId, true);
      });
    });
  }

  function selectMember(memberId, panTo = true) {
    if (!state.circle) return;
    state.selectedMemberId = memberId;
    const member = state.circle.members[memberId];
    if (member && panTo) {
      focusCoordinates(member.lat, member.lng, 17);
    }
    syncAllMapLayers(false);
    renderMembersList();
    renderSelectedMemberDetail();
  }

  function renderSelectedMemberDetail() {
    const panel = document.getElementById('memberDetailCard');
    if (!panel || !state.circle) return;
    const m = state.selectedMemberId ? state.circle.members[state.selectedMemberId] : null;
    if (!m) {
      panel.classList.add('hidden');
      return;
    }

    const isMe = m.id === state.prefs.memberId;
    const trail = m.trail || [];

    panel.classList.remove('hidden');
    panel.innerHTML = `
      <div class="detail-header">
        <div class="detail-title">
          <span class="detail-dot" style="background:${escapeHtml(m.color)}"></span>
          <strong>${escapeHtml(m.name)}</strong>
          <span class="detail-sub">• ${m.lat.toFixed(5)}, ${m.lng.toFixed(5)} (${trail.length} pts)</span>
        </div>
        <button class="icon-btn small" id="btnCloseDetail" title="Fechar">
          <span class="material-symbols-rounded">close</span>
        </button>
      </div>
      <div class="detail-actions ${isMe ? 'four-cols' : ''}">
        <button class="md3-action-chip" id="btnRingMember">
          <span class="material-symbols-rounded">ring_volume</span>
          Tocar Som
        </button>
        <button class="md3-action-chip" id="btnGoogleRoute">
          <span class="material-symbols-rounded">directions</span>
          Rota Google
        </button>
        <button class="md3-action-chip" id="btnStreetView">
          <span class="material-symbols-rounded">streetview</span>
          Street View
        </button>
        ${
          isMe
            ? `<button class="md3-action-chip" id="btnCalibrateMeQuick">
                <span class="material-symbols-rounded">tune</span>
                Calibrar
              </button>`
            : `<button class="md3-action-chip danger-chip" id="btnRemoveMember">
                <span class="material-symbols-rounded">person_remove</span>
                Remover
              </button>`
        }
      </div>
    `;

    document.getElementById('btnCloseDetail').onclick = () => {
      state.selectedMemberId = null;
      syncAllMapLayers(false);
      renderMembersList();
      renderSelectedMemberDetail();
    };
    document.getElementById('btnRingMember').onclick = () => ringMemberDevice(m.id);
    document.getElementById('btnGoogleRoute').onclick = () => openGoogleMapsDirections(m.lat, m.lng);
    document.getElementById('btnStreetView').onclick = () => openGoogleStreetView(m.lat, m.lng);

    const calBtn = document.getElementById('btnCalibrateMeQuick');
    if (calBtn) calBtn.onclick = openGpsTuneModal;

    const remBtn = document.getElementById('btnRemoveMember');
    if (remBtn) {
      remBtn.onclick = async () => {
        const res = await fetch(
          `/api/members/${encodeURIComponent(m.id)}?circleId=${encodeURIComponent(state.circle.id)}`,
          { method: 'DELETE' }
        );
        if (res.ok) {
          const data = await res.json();
          state.selectedMemberId = null;
          applyIncomingCircle(data.circle, false);
          showToast('Aparelho desconectado do círculo.', 'delete', 'default');
        }
      };
    }
  }

  function openGoogleMapsDirections(lat, lng) {
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`, '_blank', 'noopener');
  }

  function openGoogleStreetView(lat, lng) {
    window.open(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`, '_blank', 'noopener');
  }

  async function ringMemberDevice(targetMemberId) {
    if (!state.circle) return;
    ensureAudio();
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        circleId: state.circle.id,
        type: 'ping_device',
        memberId: state.prefs.memberId,
        memberName: state.prefs.name,
        memberColor: state.prefs.color,
        targetMemberId
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.circle) applyIncomingCircle(data.circle, false);
      showToast('Alerta sonoro enviado ao dispositivo!', 'ring_volume', 'success');
    }
  }

  // --- Places Tab ---
  function renderPlacesList() {
    const container = document.getElementById('placesList');
    if (!container || !state.circle) return;

    const places = state.circle.places || [];
    const members = Object.values(state.circle.members || {});

    if (places.length === 0) {
      container.innerHTML = `
        <div class="real-empty-state">
          <span class="material-symbols-rounded empty-radar-icon">add_location_alt</span>
          <strong>Nenhum local cadastrado ainda</strong>
          <p>Toque em <strong>Novo Local</strong> e marque sua Casa, Trabalho ou Faculdade no mapa para ativar alertas reais de chegada e saída.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = places
      .map((p) => {
        const inside = members.filter((m) => m.currentPlaceId === p.id);
        const insideLabel =
          inside.length > 0
            ? `${inside.map((m) => m.name.split(' ')[0]).join(', ')} neste local`
            : 'Nenhum aparelho neste local agora';

        return `
          <div class="place-card" data-place-id="${escapeHtml(p.id)}">
            <div class="place-icon-box" style="--place-color: ${escapeHtml(p.color || '#0b57d0')}">
              <span class="material-symbols-rounded">${escapeHtml(p.icon || 'location_on')}</span>
            </div>
            <div class="place-card-body">
              <div class="place-card-title">
                <strong>${escapeHtml(p.name)}</strong>
                <span class="radius-badge">Cerca ${p.radius}m</span>
              </div>
              <span class="place-occupants ${inside.length > 0 ? 'occupied' : ''}">${escapeHtml(insideLabel)}</span>
            </div>
            <button class="icon-btn small delete-place-btn" data-delete-place="${escapeHtml(p.id)}" title="Remover local">
              <span class="material-symbols-rounded">delete</span>
            </button>
          </div>
        `;
      })
      .join('');

    container.querySelectorAll('.place-card').forEach((el) => {
      el.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-delete-place]');
        if (delBtn) {
          e.stopPropagation();
          deletePlace(delBtn.dataset.deletePlace);
          return;
        }
        const p = places.find((item) => item.id === el.dataset.placeId);
        if (p) focusCoordinates(p.lat, p.lng, 17);
      });
    });
  }

  function startMapPick(mode) {
    state.mapPickMode = mode;
    const banner = document.getElementById('mapPickBanner');
    const textEl = document.getElementById('mapPickText');
    if (textEl) {
      textEl.textContent =
        mode === 'calibrate'
          ? 'Toque no ponto EXATO do mapa onde você está agora para calibrar seu GPS'
          : 'Toque no mapa onde fica o novo Local (Cerca Virtual)';
    }
    banner?.classList.remove('hidden');
    if (window.innerWidth < 900) setSheetState('collapsed');
  }

  async function submitNewPlace(e) {
    e.preventDefault();
    if (!state.circle || !state.pendingPlaceCoords) return;

    const name = document.getElementById('inputPlaceName').value.trim();
    const icon = document.getElementById('inputPlaceIcon').value;
    const color = document.getElementById('inputPlaceColor').value;
    const radius = Number(document.getElementById('inputPlaceRadius').value) || 150;

    const res = await fetch('/api/places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        circleId: state.circle.id,
        name,
        icon,
        color,
        radius,
        lat: state.pendingPlaceCoords.lat,
        lng: state.pendingPlaceCoords.lng,
        authorName: state.prefs.name
      })
    });

    if (res.ok) {
      const data = await res.json();
      closeModal('placeModal');
      document.getElementById('formAddPlace').reset();
      const targetCoords = state.pendingPlaceCoords;
      state.pendingPlaceCoords = null;
      if (data.circle) applyIncomingCircle(data.circle, false);
      focusCoordinates(targetCoords.lat, targetCoords.lng, 17);
      showToast(`Cerca virtual "${name}" ativada!`, 'check_circle', 'success');
    }
  }

  async function deletePlace(placeId) {
    if (!state.circle) return;
    const res = await fetch(
      `/api/places/${encodeURIComponent(placeId)}?circleId=${encodeURIComponent(state.circle.id)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.circle) applyIncomingCircle(data.circle, false);
      showToast('Local removido.', 'delete', 'default');
    }
  }

  // --- Safety & Real Events Timeline ---
  function renderSafetyDriveSummary() {
    const box = document.getElementById('driveSummaryBox');
    if (!box || !state.circle) return;

    const drivers = Object.values(state.circle.members || {}).filter((m) => (m.speedKmh || 0) >= 18);
    if (drivers.length === 0) {
      box.innerHTML = `
        <div class="safety-stat-row safe">
          <span class="material-symbols-rounded">verified_user</span>
          <div>
            <strong>Monitoramento de Deslocamento Ativo</strong>
            <span>Nenhum aparelho conectado está em velocidade de veículo agora.</span>
          </div>
        </div>
      `;
      return;
    }

    box.innerHTML = drivers
      .map((d) => {
        const fast = d.speedKmh > 90;
        return `
          <div class="safety-stat-row ${fast ? 'warn' : 'driving'}">
            <span class="material-symbols-rounded">directions_car</span>
            <div>
              <strong>${escapeHtml(d.name)} em trânsito (${d.speedKmh} km/h)</strong>
              <span>${fast ? 'Velocidade elevada detectada' : 'Velocidade compatível monitorada em tempo real'}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderEventsList() {
    const container = document.getElementById('eventsList');
    if (!container || !state.circle) return;

    const events = state.circle.events || [];
    if (events.length === 0) {
      container.innerHTML = `<p class="empty-hint">Sem atividades registradas ainda. Conexões de aparelhos, check-ins e cercas virtuais aparecerão aqui.</p>`;
      return;
    }

    const iconForType = {
      member_joined: 'person_pin_circle',
      member_left: 'person_remove',
      geofence_enter: 'login',
      geofence_exit: 'logout',
      checkin: 'task_alt',
      low_battery: 'battery_alert',
      sos_start: 'sos',
      sos_cancel: 'shield_with_heart',
      ping_device: 'ring_volume',
      place_added: 'add_location_alt'
    };

    container.innerHTML = events
      .slice(0, 30)
      .map((ev) => {
        const icon = iconForType[ev.type] || 'notifications';
        return `
          <div class="event-item type-${escapeHtml(ev.type)}">
            <div class="event-icon" style="--ev-color: ${escapeHtml(ev.memberColor || '#0b57d0')}">
              <span class="material-symbols-rounded">${icon}</span>
            </div>
            <div class="event-content">
              <p>${escapeHtml(ev.message)}</p>
              <span>${formatRelativeTime(ev.ts)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // --- GPS Real-Time Tuning Modal ---
  function openGpsTuneModal() {
    openModal('gpsTuneModal');
    document.getElementById('selectGpsAccuracyMode').value = state.prefs.accuracyMode || 'high';
    document.getElementById('selectGpsInterval').value = String(state.prefs.intervalMs || 4500);
    document.getElementById('toggleWakeLock').checked = Boolean(state.prefs.wakeLockEnabled);
    updateGpsTuneReadout();
  }

  function updateGpsTuneReadout() {
    const statusEl = document.getElementById('readoutStatus');
    const coordsEl = document.getElementById('readoutCoords');
    const accEl = document.getElementById('readoutAccuracy');
    const calText = document.getElementById('calibrationStatusText');
    const clearBtn = document.getElementById('btnClearCalibration');

    if (!statusEl) return;

    if (state.gpsActive && state.myCoords) {
      statusEl.textContent = 'Transmitindo ao vivo';
      statusEl.style.color = 'var(--md-green)';
      coordsEl.textContent = `${state.myCoords.lat.toFixed(5)}, ${state.myCoords.lng.toFixed(5)}`;
      accEl.textContent = `±${Math.round(state.myCoords.accuracy || 10)}m (${state.myCoords.calibrated ? 'Calibrado' : state.prefs.accuracyMode === 'high' ? 'GPS Alta Precisão' : 'Rede/Wi-Fi'})`;
    } else {
      statusEl.textContent = 'Pausado / Aguardando permissão';
      statusEl.style.color = 'var(--md-amber)';
      coordsEl.textContent = 'Sem leitura ainda';
      accEl.textContent = '—';
    }

    if (state.prefs.calibration) {
      calText.textContent =
        state.prefs.calibration.mode === 'offset'
          ? 'Calibração diferencial ativa: mantendo ajuste fino salvo nos cookies.'
          : 'Posição manual calibrada salva nos cookies.';
      clearBtn?.classList.remove('hidden');
    } else {
      calText.textContent = 'Usando leitura pura do sensor GPS/Wi-Fi do aparelho.';
      clearBtn?.classList.add('hidden');
    }
  }

  // --- Mobile App Download / PWA Installer Modal ---
  function getShareableCircleUrl() {
    const base = window.location.origin;
    const code = state.circle?.inviteCode;
    return code ? `${base}/?join=${encodeURIComponent(code)}` : base;
  }

  function openInstallModal() {
    openModal('installModal');
    const url = getShareableCircleUrl();
    const code = state.circle?.inviteCode || '—';

    document.getElementById('installCircleCodeLabel').textContent = code;
    document.getElementById('installDirectLink').textContent = url;

    const qrImg = document.getElementById('installQrImg');
    if (qrImg) {
      qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=160x160&margin=6&data=${encodeURIComponent(url)}`;
    }

    const labelEl = document.getElementById('installBtnLabel');
    if (state.deferredInstallPrompt) {
      labelEl.textContent = 'Instalar Aplicativo Geo360 Agora (1 Toque)';
    } else if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      labelEl.textContent = 'Veja abaixo como adicionar à Tela de Início do iPhone';
    } else {
      labelEl.textContent = 'Instalar Aplicativo / Ativar Atalho Mobile';
    }
  }

  async function triggerNativePwaInstall() {
    if (state.deferredInstallPrompt) {
      state.deferredInstallPrompt.prompt();
      const choice = await state.deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        state.deferredInstallPrompt = null;
        closeModal('installModal');
        showToast('Geo360 sendo instalado no seu aparelho!', 'check_circle', 'success');
      }
      return;
    }

    if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
      showToast('No Safari do iPhone: toque em Compartilhar e depois em "Adicionar à Tela de Início".', 'ios_share', 'default');
    } else {
      showToast('No menu do navegador (⋮ no canto superior), toque em "Instalar aplicativo" ou "Adicionar à tela inicial".', 'install_mobile', 'default');
    }
  }

  // --- SOS & Check-in ---
  function openSosCountdown() {
    ensureAudio();
    openModal('sosModal');
    let remaining = 5;
    const numEl = document.getElementById('sosCountdownNum');
    numEl.textContent = remaining;
    playSosBeep(false);

    clearInterval(state.sosCountdownTimer);
    state.sosCountdownTimer = setInterval(() => {
      remaining -= 1;
      if (remaining > 0) {
        numEl.textContent = remaining;
        playSosBeep(false);
      } else {
        clearInterval(state.sosCountdownTimer);
        closeModal('sosModal');
        dispatchSosAlert();
      }
    }, 1000);
  }

  async function dispatchSosAlert() {
    if (!state.circle) return;
    if (!state.myCoords) {
      startRealTimeGps(true);
    }
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        circleId: state.circle.id,
        type: 'sos_start',
        memberId: state.prefs.memberId,
        memberName: state.prefs.name,
        lat: state.myCoords?.lat,
        lng: state.myCoords?.lng
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.circle) applyIncomingCircle(data.circle, false);
      showToast('Alerta SOS transmitido para todo o círculo!', 'sos', 'danger');
    }
  }

  async function cancelSosAlert(memberId) {
    if (!state.circle) return;
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        circleId: state.circle.id,
        type: 'sos_cancel',
        memberId: memberId || state.prefs.memberId,
        memberName: state.prefs.name
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.circle) applyIncomingCircle(data.circle, false);
    }
  }

  async function sendQuickCheckin() {
    ensureAudio();
    if (!state.circle) return;
    if (!state.myCoords) {
      startRealTimeGps(true);
      showToast('Obtendo seu GPS real antes de confirmar check-in...', 'my_location', 'default');
      return;
    }
    const me = state.circle.members?.[state.prefs.memberId];
    const res = await fetch('/api/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        circleId: state.circle.id,
        type: 'checkin',
        memberId: state.prefs.memberId,
        memberName: state.prefs.name,
        memberColor: state.prefs.color,
        address: me?.address || state.myCoords.address || null,
        lat: state.myCoords.lat,
        lng: state.myCoords.lng,
        note: 'Cheguei bem!'
      })
    });
    if (res.ok) {
      const data = await res.json();
      if (data.circle) applyIncomingCircle(data.circle, false);
      showToast('Check-in enviado com sua posição real!', 'task_alt', 'success');
    }
  }

  // --- Modals & Settings ---
  function openModal(id) {
    document.getElementById(id)?.classList.remove('hidden');
  }

  function closeModal(id) {
    document.getElementById(id)?.classList.add('hidden');
  }

  function openCircleModal() {
    openModal('circleModal');
    if (state.circle) {
      document.getElementById('inviteCodeDisplay').textContent = state.circle.inviteCode;
    }
    const shareUrl = getShareableCircleUrl();
    document.getElementById('lanShareUrl').textContent = shareUrl;
    const qrImg = document.getElementById('qrCodeImg');
    if (qrImg) {
      qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&margin=6&data=${encodeURIComponent(shareUrl)}`;
    }
  }

  function openSettingsModal() {
    openModal('settingsModal');
    document.getElementById('inputUserName').value = state.prefs.name;
    document.getElementById('inputUserRole').value = state.prefs.role;
    document.getElementById('inputGoogleApiKey').value = state.prefs.googleMapsApiKey || '';
    document.getElementById('toggleCookieAutoGps').checked = Boolean(state.prefs.autoGps);
    document.getElementById('toggleDarkTheme').checked = state.prefs.theme === 'dark';

    // Render Authenticated Google Account Session Summary
    const accNameEl = document.getElementById('accSessionName');
    const accEmailEl = document.getElementById('accSessionEmail');
    const accBtn = document.getElementById('btnAccountAuthAction');
    if (state.auth.user) {
      const isOwner = (state.auth.user.email || '').toLowerCase() === OWNER_PRE_REG_EMAIL;
      accNameEl.textContent = `${state.auth.user.name || state.prefs.name}${isOwner ? ' • Proprietário' : ''}`;
      accEmailEl.textContent = state.auth.user.email || 'Autenticado';
      accBtn.textContent = 'Sair';
      accBtn.onclick = async () => {
        try {
          await window.GeoIdentity?.logout();
        } catch (_) {}
        state.auth.user = null;
        CookieStore.remove('geo360_guest_ok');
        closeModal('settingsModal');
        showAuthOverlay();
        showToast('Sessão encerrada com segurança.', 'logout', 'default');
      };
    } else {
      accNameEl.textContent = 'Aparelho sem conta Google conectada';
      accEmailEl.textContent = 'Entre com sua Conta Google para vincular seu círculo';
      accBtn.textContent = 'Entrar com Google';
      accBtn.onclick = () => {
        closeModal('settingsModal');
        showAuthOverlay();
      };
    }

    const cookieSummary = [
      `auth=${state.auth.user?.email || 'visitante'}`,
      `consent=${CookieStore.get('geo360_consent') || 'pendente'}`,
      `device=${CookieStore.get('geo360_device_id') || '—'}`,
      `circle=${state.circle?.inviteCode || '—'}`
    ].join(' • ');
    document.getElementById('cookieStatusSummary').textContent = cookieSummary;

    const swatches = document.getElementById('avatarColorSwatches');
    swatches.innerHTML = AVATAR_COLORS.map(
      (c) => `<button type="button" class="color-swatch ${state.prefs.color === c ? 'selected' : ''}" style="background:${c}" data-color="${c}"></button>`
    ).join('');

    swatches.querySelectorAll('.color-swatch').forEach((btn) => {
      btn.onclick = () => {
        state.prefs.color = btn.dataset.color;
        swatches.querySelectorAll('.color-swatch').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
      };
    });
  }

  function applyTheme(theme) {
    state.prefs.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    if (state.leafletMap && theme === 'dark' && state.prefs.mapStyle === 'clean') {
      applyLeafletTileStyle('dark');
    } else if (state.leafletMap && theme === 'light' && state.prefs.mapStyle === 'dark') {
      applyLeafletTileStyle('clean');
    }
    persistSessionToCookies();
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-pane').forEach((pane) => {
      pane.classList.toggle('active', pane.id === `tab-${tabName}`);
    });
    if (window.innerWidth < 900 && state.sheetState === 'collapsed') {
      setSheetState('half');
    }
  }

  function setSheetState(nextState) {
    state.sheetState = nextState;
    const sheet = document.getElementById('bottomSheet');
    if (!sheet) return;
    sheet.classList.remove('state-collapsed', 'state-half', 'state-expanded');
    sheet.classList.add(`state-${nextState}`);
  }

  // --- Google & Netlify Identity Authentication Flow ---
  const GOOGLE_G_SVG = `<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

  function setAuthError(msg) {
    const el = document.getElementById('authErrorMsg');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
    } else {
      el.textContent = msg;
      el.classList.remove('hidden');
    }
  }

  function showAuthOverlay() {
    document.getElementById('authOverlay')?.classList.remove('hidden');
  }

  function hideAuthOverlay() {
    document.getElementById('authOverlay')?.classList.add('hidden');
  }

  function renderDynamicAuthControls() {
    const providersBox = document.getElementById('oauthProvidersBox');
    const noticeBox = document.getElementById('identitySetupNotice');
    const signupTabBtn = document.getElementById('tabBtnSignup');
    if (!providersBox || !noticeBox) return;

    providersBox.innerHTML = '';
    const settings = state.auth.settings;

    if (!state.auth.identityEnabled || !settings) {
      noticeBox.classList.remove('hidden');
      noticeBox.innerHTML = `
        <strong>Ative o Netlify Identity + Google (1 clique no painel):</strong><br />
        Para habilitar o botão oficial OAuth do Google neste domínio, abra
        <a href="${IDENTITY_DASHBOARD_URL}" target="_blank" rel="noopener">Painel Identity do Projeto</a>,
        clique em <strong>Enable Identity</strong> e ative <strong>Google</strong> em <em>External providers</em>.
      `;
      return;
    }

    if (settings.disableSignup && signupTabBtn) {
      signupTabBtn.classList.add('hidden');
    } else if (signupTabBtn) {
      signupTabBtn.classList.remove('hidden');
    }

    const providers = settings.providers || {};
    const providerLabels = {
      google: 'Continuar com a Conta Google',
      github: 'Continuar com GitHub',
      gitlab: 'Continuar com GitLab',
      bitbucket: 'Continuar com Bitbucket'
    };

    const enabledExternal = Object.entries(providers).filter(
      ([prov, enabled]) => enabled && prov !== 'email'
    );

    for (const [prov] of enabledExternal) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'google-oauth-btn';
      btn.innerHTML = `${prov === 'google' ? GOOGLE_G_SVG : '<span class="material-symbols-rounded">login</span>'}<span>${escapeHtml(providerLabels[prov] || `Continuar com ${prov}`)}</span>`;
      btn.onclick = () => {
        setAuthError('');
        try {
          window.GeoIdentity.oauthLogin(prov);
        } catch (err) {
          setAuthError(err.message || 'Erro ao iniciar login externo.');
        }
      };
      providersBox.appendChild(btn);
    }

    if (!providers.google) {
      noticeBox.classList.remove('hidden');
      noticeBox.innerHTML = `
        <strong>Login com Senha já está ativo!</strong> Para aparecer também o botão 1-clique do <strong>Google</strong>, ative <em>Google (Use default configuration)</em> em
        <a href="${IDENTITY_DASHBOARD_URL}?tab=registration#external-providers" target="_blank" rel="noopener">External Providers no Netlify</a>.
      `;
    } else {
      noticeBox.classList.add('hidden');
    }
  }

  async function applyAuthenticatedUserSession(joinParam = null) {
    try {
      const res = await fetch('/api/auth/sync-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ joinCode: joinParam || null })
      });
      if (!res.ok) return false;
      const data = await res.json();

      if (data.roleRefreshNeeded && window.GeoIdentity?.refreshSession) {
        try {
          await window.GeoIdentity.refreshSession();
        } catch (_) {}
      }

      state.auth.user = data.user;
      const devInfo = detectDefaultDeviceInfo();
      const firstName = (data.user.name || 'Frederico').split(' ')[0];
      // Name this specific device with the user's real Google name + device type (e.g. "Frederico • Android" or "Frederico • PC")
      if (
        state.prefs.name.startsWith('Meu ') ||
        state.prefs.name === 'Dispositivo' ||
        state.prefs.name === 'Frederico Dionisio'
      ) {
        state.prefs.name =
          devInfo.deviceType === 'mobile' ? `${firstName} (Celular)` : `${firstName} (Computador)`;
      }
      state.prefs.role = data.account?.roleLabel || devInfo.role;

      if (data.circle) {
        state.initialMapCentered = false;
        applyIncomingCircle(data.circle, true);
        startCloudSyncLoop();
      }

      persistSessionToCookies();
      hideAuthOverlay();
      renderAll();

      if (state.gpsActive && state.myCoords) {
        await publishMyLocation();
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  async function initIdentityAuthentication() {
    const params = new URLSearchParams(window.location.search);
    const joinParam = params.get('join');

    // Pre-fetch pre-registered owner metadata from backend
    try {
      const stRes = await fetch('/api/auth/status');
      if (stRes.ok) {
        const stData = await stRes.json();
        if (stData.preRegisteredOwner) {
          document.getElementById('preRegName').textContent = stData.preRegisteredOwner.fullName;
          document.getElementById('preRegEmail').textContent = stData.preRegisteredOwner.email;
          document.getElementById('preRegInitials').textContent = stData.preRegisteredOwner.initials;
        }
      }
    } catch (_) {}

    if (!window.GeoIdentity) return false;

    // 1. Mandatory handleAuthCallback() on page load (handles Google OAuth redirect, confirmation, recovery, invite)
    try {
      const cbResult = await window.GeoIdentity.handleAuthCallback();
      if (cbResult?.type === 'invite' && cbResult.token) {
        state.auth.pendingInviteToken = cbResult.token;
        document.getElementById('formAcceptInvite')?.classList.remove('hidden');
        document.getElementById('formEmailAuth')?.classList.add('hidden');
        document.getElementById('authModeTabs')?.classList.add('hidden');
        showAuthOverlay();
      } else if (cbResult?.user) {
        window.history.replaceState({}, '', window.location.pathname + window.location.search);
        showToast(`Autenticado como ${cbResult.user.email}!`, 'verified_user', 'success');
      }
    } catch (err) {
      if (err?.name !== 'MissingIdentityError') {
        setAuthError(err.message || 'Falha ao validar retorno de autenticação.');
      }
    }

    // 2. Load Identity Settings dynamically (getSettings() per Netlify Identity best practices)
    try {
      const settings = await window.GeoIdentity.getSettings();
      state.auth.identityEnabled = true;
      state.auth.settings = settings;
    } catch (_) {
      state.auth.identityEnabled = false;
      state.auth.settings = null;
    }

    renderDynamicAuthControls();

    // 3. Check current logged-in user (hydrates from nf_jwt cookie if present)
    try {
      const existingUser = await window.GeoIdentity.getUser();
      if (existingUser) {
        state.auth.user = existingUser;
        const synced = await applyAuthenticatedUserSession(joinParam);
        if (joinParam) window.history.replaceState({}, '', '/');
        if (synced) return true;
      }
    } catch (_) {}

    // Not logged in yet: show Google Login Area unless guest mode was explicitly chosen or ?join= link opened
    if (!state.auth.guestDismissed && !joinParam) {
      showAuthOverlay();
    }
    return false;
  }

  function wireAuthUiEvents() {
    // Clicking Pre-Registered Owner Card selects Frederico's email & switches to login tab
    document.getElementById('preRegisteredCard').onclick = () => {
      switchAuthTab('login');
      const emailInput = document.getElementById('inputAuthEmail');
      emailInput.value = OWNER_PRE_REG_EMAIL;
      document.getElementById('inputAuthPassword').focus();
    };

    document.querySelectorAll('[data-auth-mode]').forEach((tab) => {
      tab.onclick = () => switchAuthTab(tab.dataset.authMode);
    });

    document.getElementById('formAcceptInvite').onsubmit = async (e) => {
      e.preventDefault();
      setAuthError('');
      const pwd = document.getElementById('inputInvitePassword').value;
      try {
        await window.GeoIdentity.acceptInvite(state.auth.pendingInviteToken, pwd);
        state.auth.pendingInviteToken = null;
        window.history.replaceState({}, '', '/');
        await applyAuthenticatedUserSession();
        showToast('Convite aceito e conta conectada!', 'celebration', 'success');
      } catch (err) {
        setAuthError(err.message || 'Não foi possível aceitar o convite.');
      }
    };

    document.getElementById('formEmailAuth').onsubmit = async (e) => {
      e.preventDefault();
      setAuthError('');
      if (!state.auth.identityEnabled) {
        setAuthError('Ative primeiro o botão "Enable Identity" no painel do Netlify (link amarelo acima).');
        return;
      }

      const email = document.getElementById('inputAuthEmail').value.trim().toLowerCase();
      const password = document.getElementById('inputAuthPassword').value;
      const submitBtn = document.getElementById('btnSubmitEmailAuth');
      submitBtn.disabled = true;

      try {
        if (state.auth.mode === 'login') {
          try {
            await window.GeoIdentity.login(email, password);
          } catch (loginErr) {
            // If pre-registered owner logs in for the very first time with password, provision & log in automatically
            if (email === OWNER_PRE_REG_EMAIL) {
              const actRes = await fetch('/api/auth/activate-owner', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
              });
              if (!actRes.ok) {
                throw loginErr;
              }
              await window.GeoIdentity.hydrateSession();
            } else {
              throw loginErr;
            }
          }
          await applyAuthenticatedUserSession();
          showToast('Bem-vindo de volta ao seu Círculo 360!', 'verified_user', 'success');
        } else {
          const fullName = document.getElementById('inputAuthFullName').value.trim() || email.split('@')[0];
          const created = await window.GeoIdentity.signup(email, password, { full_name: fullName });
          const current = await window.GeoIdentity.getUser();
          if (current) {
            await applyAuthenticatedUserSession();
            showToast(`Conta criada para ${created.email}!`, 'celebration', 'success');
          } else {
            showToast('Confirme o link enviado para seu e-mail para concluir o cadastro.', 'mark_email_read', 'warn');
            switchAuthTab('login');
          }
        }
      } catch (err) {
        setAuthError(err.message || 'Credenciais inválidas ou erro na autenticação.');
      } finally {
        submitBtn.disabled = false;
      }
    };

    document.getElementById('btnContinueDeviceGuest').onclick = () => {
      state.auth.guestDismissed = true;
      CookieStore.set('geo360_guest_ok', '1', 30);
      hideAuthOverlay();
    };
  }

  function switchAuthTab(mode) {
    state.auth.mode = mode;
    setAuthError('');
    document.querySelectorAll('[data-auth-mode]').forEach((b) => {
      b.classList.toggle('active', b.dataset.authMode === mode);
    });
    document.getElementById('signupNameFieldWrap')?.classList.toggle('hidden', mode !== 'signup');
    document.getElementById('btnSubmitEmailAuth').textContent =
      mode === 'login' ? 'Entrar na Minha Conta' : 'Criar Conta no Geo360';
  }

  // --- Boot Application ---
  async function initApp() {
    // Capture PWA native install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      const topBtn = document.getElementById('btnOpenInstallTop');
      if (topBtn) topBtn.classList.add('pulse-ready');
    });

    applyTheme(state.prefs.theme);
    initMap();
    initBatteryTelemetry();
    wireAuthUiEvents();

    const authenticatedAndSynced = await initIdentityAuthentication();
    if (!authenticatedAndSynced) {
      await ensureInitialCircle();
    }

    // Check Cookie Consent & Auto-Resume Real-Time GPS!
    if (!state.prefs.consent) {
      document.getElementById('cookieConsentBanner')?.classList.remove('hidden');
    } else if (state.prefs.consent === 'granted_gps' && state.prefs.autoGps) {
      // Automatically resume real-time GPS tracking from saved Cookie!
      if (state.prefs.calibration?.mode === 'fixed') {
        applyManualMapCalibration(state.prefs.calibration.fixedLat, state.prefs.calibration.fixedLng);
      } else {
        startRealTimeGps(true);
      }
    }

    setInterval(() => {
      renderMembersList();
      renderEventsList();
    }, 10000);

    // Cookie Banner Buttons
    document.getElementById('btnAcceptCookiesAndGps').onclick = () => {
      state.prefs.consent = 'granted_gps';
      state.prefs.autoGps = true;
      persistSessionToCookies();
      document.getElementById('cookieConsentBanner').classList.add('hidden');
      startRealTimeGps(true);
    };

    document.getElementById('btnCookieEssentialOnly').onclick = () => {
      state.prefs.consent = 'essential';
      state.prefs.autoGps = false;
      persistSessionToCookies();
      document.getElementById('cookieConsentBanner').classList.add('hidden');
      showToast('Cookies essenciais salvos. Ative o GPS quando desejar compartilhar.', 'cookie', 'default');
    };

    // Header & FABs
    document.getElementById('circleSelectorBtn').onclick = openCircleModal;
    document.getElementById('btnOpen24hTop').onclick = open24hModal;
    document.getElementById('btnOpen24hChip').onclick = open24hModal;
    document.getElementById('btnOpenInstallTop').onclick = openInstallModal;
    document.getElementById('profileBtn').onclick = openSettingsModal;
    document.getElementById('gpsToggleBtn').onclick = () => {
      if (state.gpsActive) openGpsTuneModal();
      else startRealTimeGps(true);
    };

    document.getElementById('btnMyLocation').onclick = () => {
      if (state.gpsActive && state.myCoords) {
        focusCoordinates(state.myCoords.lat, state.myCoords.lng, 17);
      } else {
        startRealTimeGps(true);
      }
    };
    document.getElementById('btnRecenterAll').onclick = fitCircleBounds;
    document.getElementById('btnOpenGpsTuneFab').onclick = openGpsTuneModal;

    document.getElementById('btnToggleTrails').onclick = () => {
      state.prefs.showTrails = !state.prefs.showTrails;
      persistSessionToCookies();
      document.getElementById('btnToggleTrails').classList.toggle('active', state.prefs.showTrails);
      syncAllMapLayers(false);
    };
    document.getElementById('btnToggleTrails').classList.toggle('active', state.prefs.showTrails);

    document.getElementById('btnMapLayer').onclick = () => {
      const order = ['clean', 'satellite', 'dark'];
      const next = order[(order.indexOf(state.prefs.mapStyle) + 1) % order.length];
      if (state.usingGoogleSdk && state.gmap) {
        state.prefs.mapStyle = next;
        state.gmap.setMapTypeId(next === 'satellite' ? 'hybrid' : 'roadmap');
      } else {
        applyLeafletTileStyle(next);
      }
      showToast(`Camada: ${TILE_STYLES[next].name}`, 'layers', 'default');
    };

    // Sheet & Navigation
    document.getElementById('sheetHandle').onclick = () => {
      if (state.sheetState === 'half') setSheetState('expanded');
      else if (state.sheetState === 'expanded') setSheetState('collapsed');
      else setSheetState('half');
    };
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.onclick = () => switchTab(btn.dataset.tab);
    });

    // Quick Action Chips
    document.getElementById('btnOpenGpsSettings').onclick = openGpsTuneModal;
    document.getElementById('btnOpenInvite').onclick = openInstallModal;
    document.getElementById('btnQuickCheckin').onclick = sendQuickCheckin;

    // GPS Tune Modal Controls
    document.getElementById('btnPickExactLocation').onclick = () => {
      closeModal('gpsTuneModal');
      startMapPick('calibrate');
      showToast('Toque exatamente na sua rua/casa no mapa para calibrar seu pino.', 'pin_drop', 'default');
    };
    document.getElementById('btnClearCalibration').onclick = clearCalibration;
    document.getElementById('btnForceGpsRefresh').onclick = () => {
      startRealTimeGps(true);
    };
    document.getElementById('btnSaveGpsTune').onclick = () => {
      state.prefs.accuracyMode = document.getElementById('selectGpsAccuracyMode').value;
      state.prefs.intervalMs = Number(document.getElementById('selectGpsInterval').value) || 4500;
      state.prefs.wakeLockEnabled = document.getElementById('toggleWakeLock').checked;
      persistSessionToCookies();
      closeModal('gpsTuneModal');
      if (state.gpsActive) startRealTimeGps(false);
      syncWakeLock();
      showToast('Ajustes de localização em tempo real salvos nos cookies!', 'cookie', 'success');
    };

    // Install & 24h Modal Controls
    document.getElementById('btnInstallNativePwa').onclick = triggerNativePwaInstall;
    document.getElementById('btnCopy24hUrl').onclick = () => {
      const txt = document.getElementById('bg24hEndpointUrl').textContent;
      navigator.clipboard?.writeText(txt);
      showToast('URL Exclusiva 24h copiada! Cole no Traccar Client do celular.', 'content_copy', 'success');
    };
    document.getElementById('btnTest24hPing').onclick = sendTest24hPing;
    document.getElementById('btnRotate24hToken').onclick = async () => {
      const rotated = await ensureBg24hToken(true);
      if (rotated) {
        document.getElementById('bg24hEndpointUrl').textContent = rotated.trackUrl;
        document.getElementById('btnDownloadOwnTracksCfg').href = rotated.owntracksConfigUrl;
        showToast('Nova chave 24h gerada com segurança!', 'key', 'success');
      }
    };
    document.getElementById('toggleBrowserKeepAlive24h').onchange = (e) => {
      state.keepAlive24h = e.target.checked;
      CookieStore.set('geo360_keepalive_24h', state.keepAlive24h ? '1' : '0', 365);
      startBackgroundWorkerHeartbeat();
    };
    document.getElementById('btnCopyInstallLink').onclick = () => {
      navigator.clipboard?.writeText(getShareableCircleUrl());
      showToast('Link direto copiado! Envie para o seu celular.', 'content_copy', 'success');
    };

    // Places
    document.getElementById('btnAddPlaceOnMap').onclick = () => startMapPick('place');
    document.getElementById('btnCancelMapPick').onclick = () => {
      state.mapPickMode = null;
      document.getElementById('mapPickBanner').classList.add('hidden');
    };
    document.getElementById('formAddPlace').onsubmit = submitNewPlace;
    document.getElementById('inputPlaceRadius').oninput = (e) => {
      document.getElementById('radiusValueLabel').textContent = `${e.target.value}m`;
    };

    // SOS & Ring
    document.getElementById('btnTriggerSos').onclick = openSosCountdown;
    document.getElementById('btnCancelSosCountdown').onclick = () => {
      clearInterval(state.sosCountdownTimer);
      closeModal('sosModal');
    };
    document.getElementById('btnSendSosNow').onclick = () => {
      clearInterval(state.sosCountdownTimer);
      closeModal('sosModal');
      dispatchSosAlert();
    };
    document.getElementById('btnStopRing').onclick = () => stopFindMyDeviceRing(true);

    // Circle Join / Create
    document.getElementById('btnCopyInvite').onclick = () => {
      if (!state.circle) return;
      navigator.clipboard?.writeText(state.circle.inviteCode);
      showToast(`Código ${state.circle.inviteCode} copiado!`, 'content_copy', 'success');
    };

    document.getElementById('formJoinCircle').onsubmit = async (e) => {
      e.preventDefault();
      const code = document.getElementById('inputJoinCode').value.trim();
      if (!code) return;
      const res = await fetch('/api/circles/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteCode: code })
      });
      if (!res.ok) {
        showToast('Código não encontrado. Verifique e tente novamente.', 'error', 'danger');
        return;
      }
      const joined = await res.json();
      document.getElementById('inputJoinCode').value = '';
      closeModal('circleModal');
      state.initialMapCentered = false;
      applyIncomingCircle(joined, true);
      if (state.gpsActive && state.myCoords) await publishMyLocation();
      showToast(`Conectado ao círculo "${joined.name}"!`, 'diversity_3', 'success');
    };

    document.getElementById('formCreateCircle').onsubmit = async (e) => {
      e.preventDefault();
      const name = document.getElementById('inputNewCircleName').value.trim();
      if (!name) return;
      const res = await fetch('/api/circles/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (res.ok) {
        const created = await res.json();
        document.getElementById('inputNewCircleName').value = '';
        closeModal('circleModal');
        state.initialMapCentered = false;
        applyIncomingCircle(created, true);
        if (state.gpsActive && state.myCoords) await publishMyLocation();
        showToast(`Novo círculo "${created.name}" criado! Código: ${created.inviteCode}`, 'celebration', 'success');
      }
    };

    // Settings & Cookie Management
    document.getElementById('formSettings').onsubmit = async (e) => {
      e.preventDefault();
      state.prefs.name = document.getElementById('inputUserName').value.trim() || 'Meu Aparelho';
      state.prefs.role = document.getElementById('inputUserRole').value.trim();
      state.prefs.autoGps = document.getElementById('toggleCookieAutoGps').checked;
      if (state.prefs.autoGps) state.prefs.consent = 'granted_gps';

      const darkChecked = document.getElementById('toggleDarkTheme').checked;
      applyTheme(darkChecked ? 'dark' : 'light');

      const newKey = document.getElementById('inputGoogleApiKey').value.trim();
      const keyChanged = newKey !== (state.prefs.googleMapsApiKey || '');
      state.prefs.googleMapsApiKey = newKey;
      persistSessionToCookies();

      if (state.gpsActive && state.myCoords) await publishMyLocation();
      renderHeader();
      closeModal('settingsModal');

      if (keyChanged) {
        if (newKey.length > 15) loadGoogleMapsSdk(newKey);
        else window.location.reload();
      } else {
        showToast('Perfil e cookies atualizados!', 'cookie', 'success');
      }
    };

    document.getElementById('btnClearAllCookies').onclick = () => {
      ['geo360_consent', 'geo360_device_id', 'geo360_circle_id', 'geo360_profile', 'geo360_gps_cfg', 'geo360_gps_cal', 'geo360_auto_gps'].forEach((k) =>
        CookieStore.remove(k)
      );
      localStorage.removeItem('geo360_extra');
      window.location.reload();
    };

    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.onclick = () => closeModal(btn.dataset.closeModal);
    });
    document.querySelectorAll('.md3-modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop && backdrop.id !== 'sosModal') {
          backdrop.classList.add('hidden');
        }
      });
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }

  window.addEventListener('DOMContentLoaded', initApp);
})();
