const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const PORT = process.env.PORT || 3360;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'store-real.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const toDeg = (r) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function generateInviteCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 3; i++) p1 += chars[Math.floor(Math.random() * chars.length)];
  for (let i = 0; i < 3; i++) p2 += chars[Math.floor(Math.random() * chars.length)];
  return `${p1}-${p2}`;
}

function normalizeCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function makeInitials(name) {
  return (
    String(name || 'Dispositivo')
      .replace(/[^a-zA-ZÀ-ÿ0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('') || 'DV'
  );
}

let store = { circles: {} };
try {
  if (fs.existsSync(DATA_FILE)) {
    store = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  }
} catch (_) {
  store = { circles: {} };
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), 'utf8');
    } catch (_) {}
  }, 1000);
}

function addCircleEvent(circle, evt) {
  const fullEvt = { id: crypto.randomUUID(), ts: Date.now(), ...evt };
  if (!Array.isArray(circle.events)) circle.events = [];
  circle.events.unshift(fullEvt);
  if (circle.events.length > 60) circle.events.length = 60;
  return fullEvt;
}

function evaluateGeofences(circle, member) {
  let matchedPlace = null;
  let minDist = Infinity;

  for (const place of circle.places || []) {
    const dist = haversineMeters(member.lat, member.lng, place.lat, place.lng);
    if (dist <= place.radius && dist < minDist) {
      matchedPlace = place;
      minDist = dist;
    }
  }

  const prevPlaceId = member.currentPlaceId || null;
  const prevPlaceName = member.currentPlaceName || null;
  const nextPlaceId = matchedPlace ? matchedPlace.id : null;
  const nextPlaceName = matchedPlace ? matchedPlace.name : null;

  if (prevPlaceId !== nextPlaceId) {
    const now = Date.now();
    if (prevPlaceId && prevPlaceName) {
      addCircleEvent(circle, {
        type: 'geofence_exit',
        memberId: member.id,
        memberName: member.name,
        memberColor: member.color,
        placeId: prevPlaceId,
        placeName: prevPlaceName,
        lat: member.lat,
        lng: member.lng,
        message: `${member.name} saiu de ${prevPlaceName}`
      });
    }
    if (nextPlaceId && nextPlaceName) {
      addCircleEvent(circle, {
        type: 'geofence_enter',
        memberId: member.id,
        memberName: member.name,
        memberColor: member.color,
        placeId: nextPlaceId,
        placeName: nextPlaceName,
        lat: member.lat,
        lng: member.lng,
        message: `${member.name} chegou em ${nextPlaceName}`
      });
    }
    member.currentPlaceId = nextPlaceId;
    member.currentPlaceName = nextPlaceName;
    member.placeSince = now;
  }
}

function getLanUrls(port) {
  const nets = os.networkInterfaces();
  const urls = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return urls;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!data) return resolve({});
      try {
        resolve(JSON.parse(data));
      } catch (_) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname.replace(/\/+$/, '') || '/';

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  try {
    if (pathname === '/api/server-info' && req.method === 'GET') {
      return sendJson(res, 200, {
        mode: 'local',
        realtime: true,
        port: PORT,
        lanUrls: getLanUrls(PORT)
      });
    }

    if (pathname === '/api/circles/create' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || 'Meu Círculo 360').trim().slice(0, 40) || 'Meu Círculo 360';
      const id = 'circle-' + crypto.randomUUID().slice(0, 10);
      const inviteCode = generateInviteCode();
      const circle = {
        id,
        name,
        inviteCode,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        places: [],
        members: {},
        events: [],
        rings: []
      };
      store.circles[id] = circle;
      scheduleSave();
      return sendJson(res, 201, circle);
    }

    if (pathname === '/api/circles/join' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const norm = normalizeCode(body.inviteCode);
      const found = Object.values(store.circles).find((c) => normalizeCode(c.inviteCode) === norm);
      if (!found) return sendJson(res, 404, { error: 'Círculo não encontrado.' });
      return sendJson(res, 200, found);
    }

    if (pathname.startsWith('/api/circles/') && req.method === 'GET') {
      const idOrCode = decodeURIComponent(pathname.replace('/api/circles/', ''));
      const found =
        store.circles[idOrCode] ||
        Object.values(store.circles).find((c) => normalizeCode(c.inviteCode) === normalizeCode(idOrCode));
      if (!found) return sendJson(res, 404, { error: 'Círculo não encontrado' });
      return sendJson(res, 200, found);
    }

    if (pathname === '/api/location' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const circle = store.circles[body.circleId];
      if (!circle) return sendJson(res, 404, { error: 'Círculo não encontrado' });
      if (!body.memberId || typeof body.lat !== 'number' || typeof body.lng !== 'number') {
        return sendJson(res, 400, { error: 'Coordenadas inválidas' });
      }

      const now = Date.now();
      const prev = circle.members[body.memberId];
      let computedSpeed = typeof body.speedKmh === 'number' ? Math.max(0, Math.round(body.speedKmh)) : 0;
      let computedHeading = typeof body.heading === 'number' ? Math.round(body.heading) : prev?.heading || 0;

      if (prev && (!body.speedKmh || body.speedKmh === 0)) {
        const dtHours = (now - (prev.updatedAt || now)) / 3600000;
        const distKm = haversineMeters(prev.lat, prev.lng, body.lat, body.lng) / 1000;
        if (dtHours > 0.0003 && distKm > 0.015 && distKm / dtHours < 240) {
          computedSpeed = Math.round(distKm / dtHours);
          computedHeading = Math.round(bearingDeg(prev.lat, prev.lng, body.lat, body.lng));
        }
      }

      const cleanName = String(body.name || prev?.name || 'Dispositivo').trim().slice(0, 32);
      const member = {
        ...(prev || {}),
        id: String(body.memberId),
        name: cleanName,
        role: String(body.role || prev?.role || '').trim().slice(0, 28),
        deviceType: body.deviceType || prev?.deviceType || 'mobile',
        initials: makeInitials(cleanName),
        color: body.color || prev?.color || '#0b57d0',
        lat: body.lat,
        lng: body.lng,
        accuracy: typeof body.accuracy === 'number' ? Math.max(1, Math.round(body.accuracy)) : 15,
        calibrated: Boolean(body.calibrated),
        speedKmh: computedSpeed,
        heading: computedHeading,
        battery: typeof body.battery === 'number' ? Math.round(body.battery) : prev?.battery ?? null,
        charging: typeof body.charging === 'boolean' ? body.charging : prev?.charging ?? false,
        address: body.address || prev?.address || null,
        sosActive: typeof body.sosActive === 'boolean' ? body.sosActive : prev?.sosActive || false,
        updatedAt: now,
        joinedAt: prev?.joinedAt || now,
        placeSince: prev?.placeSince || now,
        trail: Array.isArray(prev?.trail) ? prev.trail : []
      };

      const isNewMember = !prev;
      const lastPt = member.trail[member.trail.length - 1];
      if (!lastPt || haversineMeters(lastPt.lat, lastPt.lng, member.lat, member.lng) > 15) {
        member.trail.push({ lat: member.lat, lng: member.lng, ts: now, speedKmh: member.speedKmh });
        if (member.trail.length > 80) member.trail.shift();
      }

      circle.members[member.id] = member;
      if (isNewMember) {
        addCircleEvent(circle, {
          type: 'member_joined',
          memberId: member.id,
          memberName: member.name,
          memberColor: member.color,
          lat: member.lat,
          lng: member.lng,
          message: `${member.name} conectou localização em tempo real`
        });
      }

      evaluateGeofences(circle, member);

      if (
        typeof member.battery === 'number' &&
        member.battery <= 15 &&
        !member.charging &&
        (!prev || (typeof prev.battery === 'number' && prev.battery > 15))
      ) {
        addCircleEvent(circle, {
          type: 'low_battery',
          memberId: member.id,
          memberName: member.name,
          memberColor: member.color,
          message: `Bateria de ${member.name} está baixa (${member.battery}%)`
        });
      }

      circle.rings = (circle.rings || []).filter((r) => now - r.ts < 30000);
      circle.updatedAt = now;
      scheduleSave();
      return sendJson(res, 200, { ok: true, member, circle });
    }

    if (pathname.startsWith('/api/members/') && req.method === 'DELETE') {
      const memberId = decodeURIComponent(pathname.replace('/api/members/', ''));
      const circleId = parsedUrl.searchParams.get('circleId');
      const circle = store.circles[circleId];
      if (!circle) return sendJson(res, 404, { error: 'Círculo não encontrado' });
      if (circle.members[memberId]) {
        const removedName = circle.members[memberId].name;
        delete circle.members[memberId];
        addCircleEvent(circle, {
          type: 'member_left',
          memberName: removedName,
          memberColor: '#5f6368',
          message: `${removedName} foi desconectado do círculo`
        });
        scheduleSave();
      }
      return sendJson(res, 200, { ok: true, circle });
    }

    if (pathname === '/api/places' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const circle = store.circles[body.circleId];
      if (!circle) return sendJson(res, 404, { error: 'Círculo não encontrado' });
      const place = {
        id: 'place-' + crypto.randomUUID().slice(0, 8),
        name: String(body.name || 'Local').trim().slice(0, 40),
        icon: body.icon || 'location_on',
        color: body.color || '#0b57d0',
        lat: Number(body.lat),
        lng: Number(body.lng),
        radius: Math.min(2000, Math.max(50, Number(body.radius) || 150))
      };
      circle.places.push(place);
      for (const m of Object.values(circle.members)) evaluateGeofences(circle, m);
      addCircleEvent(circle, {
        type: 'place_added',
        memberName: body.authorName || 'Membro',
        memberColor: place.color,
        placeName: place.name,
        lat: place.lat,
        lng: place.lng,
        message: `Cerca virtual "${place.name}" (${place.radius}m) criada`
      });
      scheduleSave();
      return sendJson(res, 201, { place, circle });
    }

    if (pathname.startsWith('/api/places/') && req.method === 'DELETE') {
      const placeId = decodeURIComponent(pathname.replace('/api/places/', ''));
      const circleId = parsedUrl.searchParams.get('circleId');
      const circle = store.circles[circleId];
      if (!circle) return sendJson(res, 404, { error: 'Círculo não encontrado' });
      circle.places = circle.places.filter((p) => p.id !== placeId);
      for (const m of Object.values(circle.members)) evaluateGeofences(circle, m);
      scheduleSave();
      return sendJson(res, 200, { ok: true, circle });
    }

    if (pathname === '/api/events' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const circle = store.circles[body.circleId];
      if (!circle) return sendJson(res, 404, { error: 'Círculo não encontrado' });
      const member = circle.members[body.memberId];
      const memberName = body.memberName || member?.name || 'Dispositivo';
      const memberColor = body.memberColor || member?.color || '#0b57d0';

      if (body.type === 'sos_start') {
        if (member) member.sosActive = true;
        const evt = addCircleEvent(circle, {
          type: 'sos_start',
          memberId: body.memberId,
          memberName,
          memberColor: '#b3261e',
          lat: body.lat ?? member?.lat,
          lng: body.lng ?? member?.lng,
          message: `ALERTA SOS: ${memberName} acionou ajuda de emergência!`
        });
        scheduleSave();
        return sendJson(res, 200, { evt, circle });
      }

      if (body.type === 'sos_cancel') {
        if (member) member.sosActive = false;
        const evt = addCircleEvent(circle, {
          type: 'sos_cancel',
          memberId: body.memberId,
          memberName,
          memberColor: '#146c2e',
          message: `${memberName} informou que está em segurança (SOS encerrado)`
        });
        scheduleSave();
        return sendJson(res, 200, { evt, circle });
      }

      if (body.type === 'checkin') {
        const placeLabel = member?.currentPlaceName || body.address || 'localização atual';
        const note = body.note ? ` — "${body.note}"` : '';
        const evt = addCircleEvent(circle, {
          type: 'checkin',
          memberId: body.memberId,
          memberName,
          memberColor,
          lat: body.lat ?? member?.lat,
          lng: body.lng ?? member?.lng,
          message: `${memberName} fez check-in em ${placeLabel}${note}`
        });
        scheduleSave();
        return sendJson(res, 200, { evt, circle });
      }

      if (body.type === 'ping_device') {
        const target = circle.members[body.targetMemberId];
        const targetName = target?.name || 'Dispositivo';
        const ringSignal = {
          id: crypto.randomUUID(),
          targetMemberId: body.targetMemberId,
          fromMemberId: body.memberId,
          fromName: memberName,
          ts: Date.now()
        };
        circle.rings = (circle.rings || []).filter((r) => Date.now() - r.ts < 30000);
        circle.rings.push(ringSignal);
        const evt = addCircleEvent(circle, {
          type: 'ping_device',
          memberId: body.memberId,
          targetMemberId: body.targetMemberId,
          memberName,
          memberColor,
          message: `${memberName} acionou alerta sonoro no aparelho de ${targetName}`
        });
        scheduleSave();
        return sendJson(res, 200, { evt, ringSignal, circle });
      }
    }

    let filePath = pathname === '/' ? path.join(PUBLIC_DIR, 'index.html') : path.join(PUBLIC_DIR, pathname);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end('Forbidden');
    }

    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-cache'
      });
      return fs.createReadStream(filePath).pipe(res);
    }

    const indexHtml = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(indexHtml).pipe(res);
  } catch (err) {
    sendJson(res, 500, { error: err.message || 'Erro interno' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Geo360 Real-Time Server online at http://localhost:${PORT}`);
});
