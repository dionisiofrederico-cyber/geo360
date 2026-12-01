import { getStore } from '@netlify/blobs';
import { getUser, getIdentityConfig, admin, login, verifyRequestOrigin } from '@netlify/identity';
import crypto from 'node:crypto';

const STORE_NAME = 'geo360-realtime-v2';
const PRE_REGISTERED_OWNER = {
  email: 'dionisio.frederico@gmail.com',
  fullName: 'Frederico Dionisio',
  roleLabel: 'Proprietário • Admin',
  circleName: 'Círculo de Frederico 360'
};

interface TrailPoint {
  lat: number;
  lng: number;
  ts: number;
  speedKmh: number;
}

interface Member {
  id: string;
  userId?: string | null;
  email?: string | null;
  pictureUrl?: string | null;
  name: string;
  role: string;
  deviceType: string;
  initials: string;
  color: string;
  lat: number;
  lng: number;
  accuracy: number;
  calibrated: boolean;
  speedKmh: number;
  heading: number;
  battery: number | null;
  charging: boolean;
  address: string | null;
  sosActive: boolean;
  mode24h?: boolean;
  bgSource?: string | null;
  currentPlaceId?: string | null;
  currentPlaceName?: string | null;
  placeSince: number;
  updatedAt: number;
  joinedAt: number;
  trail: TrailPoint[];
}

interface BgTokenRecord {
  token: string;
  circleId: string;
  memberId: string;
  name: string;
  role: string;
  deviceType: string;
  color: string;
  pictureUrl: string | null;
  createdAt: number;
}

interface Place {
  id: string;
  name: string;
  icon: string;
  color: string;
  lat: number;
  lng: number;
  radius: number;
}

interface Circle {
  id: string;
  name: string;
  ownerEmail?: string | null;
  inviteCode: string;
  createdAt: number;
  updatedAt: number;
  places: Place[];
  members: Record<string, Member>;
  events: Array<Record<string, unknown>>;
  rings: Array<{
    id: string;
    targetMemberId: string;
    fromMemberId: string;
    fromName: string;
    ts: number;
  }>;
}

interface AccountRecord {
  email: string;
  fullName: string;
  roleLabel: string;
  pictureUrl?: string | null;
  circleId: string;
  preRegistered: boolean;
  createdAt: number;
  lastLoginAt?: number;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let p1 = '';
  let p2 = '';
  for (let i = 0; i < 3; i++) p1 += chars[Math.floor(Math.random() * chars.length)];
  for (let i = 0; i < 3; i++) p2 += chars[Math.floor(Math.random() * chars.length)];
  return `${p1}-${p2}`;
}

function normalizeCode(raw: unknown): string {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function makeInitials(name: string): string {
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

function addCircleEvent(circle: Circle, evt: Record<string, unknown>) {
  const fullEvt = {
    id: crypto.randomUUID(),
    ts: Date.now(),
    ...evt
  };
  if (!Array.isArray(circle.events)) circle.events = [];
  circle.events.unshift(fullEvt);
  if (circle.events.length > 60) circle.events.length = 60;
  return fullEvt;
}

function evaluateGeofences(circle: Circle, member: Member) {
  let matchedPlace: Place | null = null;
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

function jsonResp(status: number, obj: unknown): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    }
  });
}

async function getCircleById(store: ReturnType<typeof getStore>, circleId: string): Promise<Circle | null> {
  if (!circleId) return null;
  return (await store.get(`circle/${circleId}`, { type: 'json' })) as Circle | null;
}

async function saveCircle(store: ReturnType<typeof getStore>, circle: Circle) {
  circle.updatedAt = Date.now();
  await store.setJSON(`circle/${circle.id}`, circle);
  await store.set(`code/${normalizeCode(circle.inviteCode)}`, circle.id);
}

async function createCleanCircle(
  store: ReturnType<typeof getStore>,
  name: string,
  ownerEmail: string | null = null
): Promise<Circle> {
  const id = 'circle-' + crypto.randomUUID().slice(0, 10);
  let inviteCode = generateInviteCode();
  for (let attempt = 0; attempt < 5; attempt++) {
    const existingId = await store.get(`code/${normalizeCode(inviteCode)}`);
    if (!existingId) break;
    inviteCode = generateInviteCode();
  }
  const circle: Circle = {
    id,
    name,
    ownerEmail,
    inviteCode,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    places: [],
    members: {},
    events: [],
    rings: []
  };
  await saveCircle(store, circle);
  return circle;
}

// Ensures Frederico's pre-registered account & dedicated Circle always exist in Netlify Blobs
async function ensurePreRegisteredOwner(store: ReturnType<typeof getStore>): Promise<AccountRecord> {
  const key = `account/${PRE_REGISTERED_OWNER.email}`;
  const existing = (await store.get(key, { type: 'json' })) as AccountRecord | null;
  if (existing && existing.circleId) {
    const existingCircle = await getCircleById(store, existing.circleId);
    if (existingCircle) return existing;
  }

  const circle = await createCleanCircle(
    store,
    PRE_REGISTERED_OWNER.circleName,
    PRE_REGISTERED_OWNER.email
  );
  const record: AccountRecord = {
    email: PRE_REGISTERED_OWNER.email,
    fullName: PRE_REGISTERED_OWNER.fullName,
    roleLabel: PRE_REGISTERED_OWNER.roleLabel,
    circleId: circle.id,
    preRegistered: true,
    createdAt: Date.now()
  };
  await store.setJSON(key, record);
  return record;
}

export default async (req: Request): Promise<Response> => {
  const method = req.method || 'GET';
  const url = new URL(req.url);
  const pathname =
    url.pathname
      .replace(/^\/\.netlify\/functions\/api/, '/api')
      .replace(/\/+$/, '') || '/api';

  try {
    const store = getStore({ name: STORE_NAME, consistency: 'strong' });

    // 1. Pre-check Auth & Pre-Registered Owner Info
    if (pathname === '/api/auth/status' && method === 'GET') {
      const ownerAccount = await ensurePreRegisteredOwner(store);
      const identityCfg = getIdentityConfig();
      const currentUser = await getUser();

      return jsonResp(200, {
        identityConfigured: Boolean(identityCfg && identityCfg.url),
        authenticated: Boolean(currentUser),
        user: currentUser
          ? {
              id: currentUser.id,
              email: currentUser.email,
              name: currentUser.name || (currentUser.userMetadata?.full_name as string) || ownerAccount.fullName,
              pictureUrl: currentUser.pictureUrl || null,
              provider: currentUser.provider || 'email',
              roles: currentUser.roles || []
            }
          : null,
        preRegisteredOwner: {
          email: ownerAccount.email,
          fullName: ownerAccount.fullName,
          roleLabel: ownerAccount.roleLabel,
          initials: makeInitials(ownerAccount.fullName)
        }
      });
    }

    // 2. Sync Authenticated Google / Identity Session -> Returns Bound Account & Permanent Circle
    if (pathname === '/api/auth/sync-session' && method === 'POST') {
      const currentUser = await getUser();
      if (!currentUser || !currentUser.email) {
        return jsonResp(401, { error: 'Sessão não autenticada. Faça login com sua conta Google.' });
      }

      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const email = currentUser.email.trim().toLowerCase();
      await ensurePreRegisteredOwner(store);

      const accKey = `account/${email}`;
      let account = (await store.get(accKey, { type: 'json' })) as AccountRecord | null;
      let roleRefreshNeeded = false;

      // Ensure owner has admin role in Netlify Identity (takes effect on next login or token refresh)
      if (email === PRE_REGISTERED_OWNER.email && !(currentUser.roles || []).includes('admin')) {
        try {
          await admin.updateUser(currentUser.id, {
            role: 'admin',
            app_metadata: { roles: ['admin', 'owner', 'member'] }
          });
          roleRefreshNeeded = true;
        } catch (_) {}
      }

      // Check if user was invited to join a specific circle code
      let targetCircle: Circle | null = null;
      if (body.joinCode) {
        const joinCircleId = await store.get(`code/${normalizeCode(body.joinCode)}`);
        if (joinCircleId) {
          targetCircle = await getCircleById(store, joinCircleId);
        }
      }

      if (!account) {
        const displayName =
          currentUser.name ||
          (currentUser.userMetadata?.full_name as string) ||
          email.split('@')[0];
        const circle =
          targetCircle || (await createCleanCircle(store, `Círculo de ${displayName.split(' ')[0]}`, email));

        account = {
          email,
          fullName: displayName,
          roleLabel: 'Membro Verificado',
          pictureUrl: currentUser.pictureUrl || null,
          circleId: circle.id,
          preRegistered: false,
          createdAt: Date.now(),
          lastLoginAt: Date.now()
        };
      } else {
        if (targetCircle) {
          account.circleId = targetCircle.id;
        }
        if (currentUser.pictureUrl) {
          account.pictureUrl = currentUser.pictureUrl;
        }
        if (currentUser.name && !account.preRegistered) {
          account.fullName = currentUser.name;
        }
        account.lastLoginAt = Date.now();
      }

      let circle = await getCircleById(store, account.circleId);
      if (!circle) {
        circle = await createCleanCircle(store, `Círculo de ${account.fullName.split(' ')[0]}`, email);
        account.circleId = circle.id;
      }

      await store.setJSON(accKey, account);

      return jsonResp(200, {
        authenticated: true,
        roleRefreshNeeded,
        account,
        user: {
          id: currentUser.id,
          email: currentUser.email,
          name: account.fullName,
          pictureUrl: currentUser.pictureUrl || account.pictureUrl || null,
          provider: currentUser.provider || 'google',
          roles: currentUser.roles || []
        },
        circle
      });
    }

    // 3. Activate Pre-Registered Owner Direct Password (CSRF Protected via verifyRequestOrigin)
    if (pathname === '/api/auth/activate-owner' && method === 'POST') {
      verifyRequestOrigin(req);
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (email !== PRE_REGISTERED_OWNER.email) {
        return jsonResp(403, { error: 'Apenas o e-mail proprietário pré-cadastrado pode usar esta ativação rápida.' });
      }
      if (password.length < 6) {
        return jsonResp(400, { error: 'Defina uma senha com pelo menos 6 caracteres.' });
      }

      await ensurePreRegisteredOwner(store);

      const users = await admin.listUsers({ perPage: 100 });
      const existingIdentityUser = users.find((u) => (u.email || '').toLowerCase() === PRE_REGISTERED_OWNER.email);

      if (!existingIdentityUser) {
        // Creates pre-registered owner auto-confirmed with admin role
        await admin.createUser({
          email: PRE_REGISTERED_OWNER.email,
          password,
          data: {
            role: 'admin',
            user_metadata: { full_name: PRE_REGISTERED_OWNER.fullName },
            app_metadata: { roles: ['admin', 'owner', 'member'] }
          }
        });
      }

      // Log in server-side (sets nf_jwt cookie)
      const loggedIn = await login(PRE_REGISTERED_OWNER.email, password);
      return jsonResp(200, { ok: true, user: loggedIn });
    }

    if (pathname === '/api/server-info' && method === 'GET') {
      return jsonResp(200, { mode: 'netlify-cloud', realtime: true, origin: url.origin });
    }

    // --- 24/7 CLOSED-APP BACKGROUND TRACKING TOKEN & UNIVERSAL WEBHOOKS ---
    if (pathname === '/api/bg/token' && method === 'POST') {
      const authUser = await getUser();
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const circleId = String(body.circleId || '');
      const memberId = String(body.memberId || '');
      if (!circleId || !memberId) {
        return jsonResp(400, { error: 'Informe circleId e memberId.' });
      }
      const circle = await getCircleById(store, circleId);
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado.' });

      const lookupKey = `bg_device/${circleId}_${memberId}`;
      let existingToken = await store.get(lookupKey);

      if (!existingToken || body.rotate === true) {
        existingToken = 'bgk_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        await store.set(lookupKey, existingToken);
      }

      const rec: BgTokenRecord = {
        token: existingToken,
        circleId,
        memberId,
        name: String(body.name || authUser?.name || 'Celular 24h').trim().slice(0, 32),
        role: String(body.role || 'Proteção 24h').trim().slice(0, 28),
        deviceType: String(body.deviceType || 'mobile'),
        color: String(body.color || '#146c2e'),
        pictureUrl: (body.pictureUrl as string) || authUser?.pictureUrl || null,
        createdAt: Date.now()
      };

      await store.setJSON(`bg_token/${existingToken}`, rec);

      const trackUrl = `${url.origin}/api/bg-track/${existingToken}`;
      const owntracksConfigUrl = `${url.origin}/api/bg/owntracks-config/${existingToken}`;

      return jsonResp(200, {
        token: existingToken,
        trackUrl,
        owntracksConfigUrl
      });
    }

    if (pathname.startsWith('/api/bg/owntracks-config/') && method === 'GET') {
      const token = decodeURIComponent(pathname.replace('/api/bg/owntracks-config/', ''));
      const rec = (await store.get(`bg_token/${token}`, { type: 'json' })) as BgTokenRecord | null;
      if (!rec) return jsonResp(404, { error: 'Token 24h inválido.' });

      const otrc = {
        _type: 'configuration',
        mode: 3,
        url: `${url.origin}/api/bg-track/${token}`,
        tid: makeInitials(rec.name),
        deviceId: rec.memberId,
        monitoring: 2,
        locatorInterval: 30,
        moveModeLocatorInterval: 10,
        locatorDisplacement: 20,
        autostartOnBoot: true,
         cleanSession: false
      };

      return new Response(JSON.stringify(otrc, null, 2), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="Geo360-24h.otrc"',
          'Cache-Control': 'no-store'
        }
      });
    }

    if (pathname.startsWith('/api/bg-track/') && (method === 'POST' || method === 'GET')) {
      const token = decodeURIComponent(pathname.replace('/api/bg-track/', ''));
      const rec = (await store.get(`bg_token/${token}`, { type: 'json' })) as BgTokenRecord | null;
      if (!rec) return jsonResp(404, { error: 'Chave 24h não encontrada ou revogada.' });

      const circle = await getCircleById(store, rec.circleId);
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado.' });

      const q = url.searchParams;
      let rawBody: Record<string, unknown> = {};
      if (method === 'POST') {
        rawBody = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      }

      // OwnTracks non-location heartbeat/waypoint packets -> return empty array 200 OK
      if (rawBody._type && rawBody._type !== 'location') {
        return jsonResp(200, []);
      }

      let lat: number | null = null;
      let lng: number | null = null;
      let accuracy = 15;
      let speedKmh = 0;
      let heading = 0;
      let battery: number | null = null;
      let charging = false;
      let bgSource = 'Serviço 24h';

      // Format A: Traccar Client Modern JSON ({ location: { coords: {...}, battery: {...} } })
      if (rawBody.location && typeof rawBody.location === 'object') {
        const loc = rawBody.location as Record<string, unknown>;
        const coords = (loc.coords || {}) as Record<string, unknown>;
        const batObj = (loc.battery || {}) as Record<string, unknown>;
        lat = Number(coords.latitude);
        lng = Number(coords.longitude);
        if (typeof coords.accuracy === 'number') accuracy = Math.max(1, Math.round(coords.accuracy));
        if (typeof coords.speed === 'number' && coords.speed > 0) speedKmh = Math.round(coords.speed * 3.6);
        if (typeof coords.heading === 'number' && coords.heading >= 0) heading = Math.round(coords.heading);
        if (typeof batObj.level === 'number') {
          battery = batObj.level <= 1 ? Math.round(batObj.level * 100) : Math.round(batObj.level);
        }
        charging = Boolean(batObj.is_charging);
        bgSource = '24h Nativo (Traccar)';
      }
      // Format B: OwnTracks JSON ({ _type: 'location', lat, lon, acc, vel, cog, batt, bs })
      else if (rawBody._type === 'location' || (rawBody.lat !== undefined && rawBody.lon !== undefined)) {
        lat = Number(rawBody.lat);
        lng = Number(rawBody.lon);
        if (typeof rawBody.acc === 'number') accuracy = Math.max(1, Math.round(rawBody.acc));
        if (typeof rawBody.vel === 'number' && rawBody.vel > 0) speedKmh = Math.round(rawBody.vel);
        if (typeof rawBody.cog === 'number') heading = Math.round(rawBody.cog);
        if (typeof rawBody.batt === 'number') battery = Math.round(rawBody.batt);
        charging = rawBody.bs === 2 || rawBody.bs === 3;
        bgSource = '24h Nativo (OwnTracks)';
      }
      // Format C: Geo360 Native APK / iOS Shortcuts / Query Params (?lat=...&lon=... or { lat, lng })
      else {
        const pLat = rawBody.lat ?? q.get('lat') ?? q.get('latitude');
        const pLng = rawBody.lng ?? rawBody.lon ?? q.get('lon') ?? q.get('lng') ?? q.get('longitude');
        if (pLat !== null && pLat !== undefined && pLng !== null && pLng !== undefined) {
          lat = Number(pLat);
          lng = Number(pLng);
        }
        const pAcc = rawBody.accuracy ?? q.get('accuracy') ?? q.get('hdop');
        if (pAcc) accuracy = Math.max(1, Math.round(Number(pAcc)));
        const pSpd = rawBody.speedKmh ?? rawBody.speed ?? q.get('speed');
        if (pSpd && Number(pSpd) > 0) {
          // OsmAnd query speed is knots or m/s; JSON speedKmh is km/h
          speedKmh = rawBody.speedKmh !== undefined ? Math.round(Number(pSpd)) : Math.round(Number(pSpd) * 1.852);
        }
        const pHead = rawBody.heading ?? q.get('bearing');
        if (pHead) heading = Math.round(Number(pHead));
        const pBat = rawBody.battery ?? q.get('batt') ?? q.get('battery');
        if (pBat !== null && pBat !== undefined && pBat !== '') {
          const bVal = Number(pBat);
          battery = bVal <= 1 && bVal > 0 ? Math.round(bVal * 100) : Math.round(bVal);
        }
        const pChg = rawBody.charging ?? q.get('charge');
        charging = pChg === true || pChg === 'true' || pChg === '1';
        bgSource = String(rawBody.source || '24h Segundo Plano');
      }

      // Traccar initial connectivity check (sometimes sends empty ping on toggle ON)
      if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
        return jsonResp(200, { ok: true, status: 'ready_24h' });
      }

      const now = Date.now();
      const prev = circle.members?.[rec.memberId];

      if (prev && speedKmh === 0) {
        const dtHours = (now - (prev.updatedAt || now)) / 3600000;
        const distKm = haversineMeters(prev.lat, prev.lng, lat, lng) / 1000;
        if (dtHours > 0.0003 && distKm > 0.02 && distKm / dtHours < 240) {
          speedKmh = Math.round(distKm / dtHours);
          heading = Math.round(bearingDeg(prev.lat, prev.lng, lat, lng));
        }
      }

      const cleanName = prev?.name || rec.name;
      const trail: TrailPoint[] = Array.isArray(prev?.trail) ? prev.trail : [];

      // If client flushed an offline batch of points collected without internet
      if (Array.isArray(rawBody.batch)) {
        for (const bPt of rawBody.batch) {
          if (typeof bPt?.lat === 'number' && typeof bPt?.lng === 'number') {
            trail.push({
              lat: bPt.lat,
              lng: bPt.lng,
              ts: typeof bPt.ts === 'number' ? bPt.ts : now,
              speedKmh: typeof bPt.speedKmh === 'number' ? bPt.speedKmh : 0
            });
          }
        }
      }

      const lastPt = trail[trail.length - 1];
      if (!lastPt || haversineMeters(lastPt.lat, lastPt.lng, lat, lng) > 15) {
        trail.push({ lat, lng, ts: now, speedKmh });
      }
      while (trail.length > 150) trail.shift();

      const member: Member = {
        ...(prev || {}),
        id: rec.memberId,
        name: cleanName,
        role: prev?.role || rec.role,
        deviceType: rec.deviceType || 'mobile',
        initials: makeInitials(cleanName),
        color: prev?.color || rec.color,
        pictureUrl: prev?.pictureUrl || rec.pictureUrl || null,
        lat,
        lng,
        accuracy,
        calibrated: false,
        speedKmh,
        heading,
        battery: battery ?? prev?.battery ?? null,
        charging: battery !== null ? charging : prev?.charging ?? false,
        address: prev?.address || null,
        sosActive: prev?.sosActive || false,
        mode24h: true,
        bgSource,
        updatedAt: now,
        joinedAt: prev?.joinedAt || now,
        placeSince: prev?.placeSince || now,
        trail
      };

      if (!circle.members) circle.members = {};
      const was24h = Boolean(prev?.mode24h);
      circle.members[member.id] = member;

      if (!prev || !was24h) {
        addCircleEvent(circle, {
          type: 'member_joined',
          memberId: member.id,
          memberName: member.name,
          memberColor: member.color,
          lat,
          lng,
          message: `${member.name} ativou o Rastreamento 24h em Segundo Plano (${bgSource})`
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

      await saveCircle(store, circle);

      // OwnTracks expects a JSON array response
      if (rawBody._type === 'location') {
        return jsonResp(200, []);
      }
      return jsonResp(200, { ok: true, mode24h: true, member });
    }

    if (pathname === '/api/circles/create' && method === 'POST') {
      const authUser = await getUser();
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const name = String(body.name || 'Meu Círculo 360').trim().slice(0, 40) || 'Meu Círculo 360';
      const circle = await createCleanCircle(store, name, authUser?.email || null);

      if (authUser?.email) {
        const accKey = `account/${authUser.email.toLowerCase()}`;
        const acc = (await store.get(accKey, { type: 'json' })) as AccountRecord | null;
        if (acc) {
          acc.circleId = circle.id;
          await store.setJSON(accKey, acc);
        }
      }

      return jsonResp(201, circle);
    }

    if (pathname === '/api/circles/join' && method === 'POST') {
      const authUser = await getUser();
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const norm = normalizeCode(body.inviteCode);
      if (!norm) return jsonResp(400, { error: 'Informe um código válido.' });
      const circleId = await store.get(`code/${norm}`);
      if (!circleId) return jsonResp(404, { error: 'Círculo não encontrado.' });
      const circle = await getCircleById(store, circleId);
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado.' });

      if (authUser?.email) {
        const accKey = `account/${authUser.email.toLowerCase()}`;
        const acc = (await store.get(accKey, { type: 'json' })) as AccountRecord | null;
        if (acc) {
          acc.circleId = circle.id;
          await store.setJSON(accKey, acc);
        }
      }

      return jsonResp(200, circle);
    }

    if (pathname.startsWith('/api/circles/') && method === 'GET') {
      const idOrCode = decodeURIComponent(pathname.replace('/api/circles/', ''));
      let circle = await getCircleById(store, idOrCode);
      if (!circle) {
        const mappedId = await store.get(`code/${normalizeCode(idOrCode)}`);
        if (mappedId) circle = await getCircleById(store, mappedId);
      }
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado' });
      return jsonResp(200, circle);
    }

    if (pathname === '/api/location' && method === 'POST') {
      const authUser = await getUser();
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const circle = await getCircleById(store, String(body.circleId || ''));
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado' });
      if (!body.memberId || typeof body.lat !== 'number' || typeof body.lng !== 'number') {
        return jsonResp(400, { error: 'Coordenadas inválidas' });
      }

      const now = Date.now();
      const memberId = String(body.memberId);
      const prev = circle.members?.[memberId];

      let computedSpeed =
        typeof body.speedKmh === 'number' && !Number.isNaN(body.speedKmh)
          ? Math.max(0, Math.round(body.speedKmh))
          : 0;
      let computedHeading =
        typeof body.heading === 'number' && !Number.isNaN(body.heading)
          ? Math.round(body.heading)
          : prev?.heading || 0;

      if (prev && (!body.speedKmh || body.speedKmh === 0)) {
        const dtHours = (now - (prev.updatedAt || now)) / 3600000;
        const distKm = haversineMeters(prev.lat, prev.lng, body.lat, body.lng) / 1000;
        if (dtHours > 0.0003 && distKm > 0.015 && distKm / dtHours < 240) {
          computedSpeed = Math.round(distKm / dtHours);
          computedHeading = Math.round(bearingDeg(prev.lat, prev.lng, body.lat, body.lng));
        }
      }

      const cleanName = String(body.name || prev?.name || authUser?.name || 'Dispositivo').trim().slice(0, 32);
      const member: Member = {
        ...(prev || {}),
        id: memberId,
        userId: authUser?.id || prev?.userId || null,
        email: authUser?.email || prev?.email || null,
        pictureUrl: (body.pictureUrl as string) || authUser?.pictureUrl || prev?.pictureUrl || null,
        name: cleanName,
        role: String(body.role || prev?.role || '').trim().slice(0, 28),
        deviceType: String(body.deviceType || prev?.deviceType || 'mobile'),
        initials: makeInitials(cleanName),
        color: String(body.color || prev?.color || '#0b57d0'),
        lat: body.lat,
        lng: body.lng,
        accuracy: typeof body.accuracy === 'number' ? Math.max(1, Math.round(body.accuracy)) : 15,
        calibrated: Boolean(body.calibrated),
        speedKmh: computedSpeed,
        heading: computedHeading,
        battery: typeof body.battery === 'number' ? Math.round(body.battery) : prev?.battery ?? null,
        charging: typeof body.charging === 'boolean' ? body.charging : prev?.charging ?? false,
        address: (body.address as string) || prev?.address || null,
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

      if (!circle.members) circle.members = {};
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
      await saveCircle(store, circle);
      return jsonResp(200, { ok: true, member, circle });
    }

    if (pathname.startsWith('/api/members/') && method === 'DELETE') {
      const memberId = decodeURIComponent(pathname.replace('/api/members/', ''));
      const circle = await getCircleById(store, url.searchParams.get('circleId') || '');
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado' });
      if (circle.members && circle.members[memberId]) {
        const removedName = circle.members[memberId].name;
        delete circle.members[memberId];
        addCircleEvent(circle, {
          type: 'member_left',
          memberName: removedName,
          memberColor: '#5f6368',
          message: `${removedName} foi desconectado do círculo`
        });
        await saveCircle(store, circle);
      }
      return jsonResp(200, { ok: true, circle });
    }

    if (pathname === '/api/places' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const circle = await getCircleById(store, String(body.circleId || ''));
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado' });
      const place: Place = {
        id: 'place-' + crypto.randomUUID().slice(0, 8),
        name: String(body.name || 'Local').trim().slice(0, 40),
        icon: String(body.icon || 'location_on'),
        color: String(body.color || '#0b57d0'),
        lat: Number(body.lat),
        lng: Number(body.lng),
        radius: Math.min(2000, Math.max(50, Number(body.radius) || 150))
      };
      if (!Array.isArray(circle.places)) circle.places = [];
      circle.places.push(place);
      for (const m of Object.values(circle.members || {})) evaluateGeofences(circle, m);
      addCircleEvent(circle, {
        type: 'place_added',
        memberName: String(body.authorName || 'Membro'),
        memberColor: place.color,
        placeName: place.name,
        lat: place.lat,
        lng: place.lng,
        message: `Cerca virtual "${place.name}" (${place.radius}m) criada`
      });
      await saveCircle(store, circle);
      return jsonResp(201, { place, circle });
    }

    if (pathname.startsWith('/api/places/') && method === 'DELETE') {
      const placeId = decodeURIComponent(pathname.replace('/api/places/', ''));
      const circle = await getCircleById(store, url.searchParams.get('circleId') || '');
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado' });
      circle.places = (circle.places || []).filter((p) => p.id !== placeId);
      for (const m of Object.values(circle.members || {})) evaluateGeofences(circle, m);
      await saveCircle(store, circle);
      return jsonResp(200, { ok: true, circle });
    }

    if (pathname === '/api/events' && method === 'POST') {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const circle = await getCircleById(store, String(body.circleId || ''));
      if (!circle) return jsonResp(404, { error: 'Círculo não encontrado' });
      const memberId = String(body.memberId || '');
      const member = circle.members?.[memberId];
      const memberName = String(body.memberName || member?.name || 'Dispositivo');
      const memberColor = String(body.memberColor || member?.color || '#0b57d0');

      if (body.type === 'sos_start') {
        if (member) member.sosActive = true;
        const evt = addCircleEvent(circle, {
          type: 'sos_start',
          memberId,
          memberName,
          memberColor: '#b3261e',
          lat: body.lat ?? member?.lat,
          lng: body.lng ?? member?.lng,
          message: `ALERTA SOS: ${memberName} acionou ajuda de emergência!`
        });
        await saveCircle(store, circle);
        return jsonResp(200, { evt, circle });
      }

      if (body.type === 'sos_cancel') {
        if (member) member.sosActive = false;
        const evt = addCircleEvent(circle, {
          type: 'sos_cancel',
          memberId,
          memberName,
          memberColor: '#146c2e',
          message: `${memberName} informou que está em segurança (SOS encerrado)`
        });
        await saveCircle(store, circle);
        return jsonResp(200, { evt, circle });
      }

      if (body.type === 'checkin') {
        const placeLabel = member?.currentPlaceName || (body.address as string) || 'localização atual';
        const note = body.note ? ` — "${body.note}"` : '';
        const evt = addCircleEvent(circle, {
          type: 'checkin',
          memberId,
          memberName,
          memberColor,
          lat: body.lat ?? member?.lat,
          lng: body.lng ?? member?.lng,
          message: `${memberName} fez check-in em ${placeLabel}${note}`
        });
        await saveCircle(store, circle);
        return jsonResp(200, { evt, circle });
      }

      if (body.type === 'ping_device') {
        const targetId = String(body.targetMemberId || '');
        const target = circle.members?.[targetId];
        const targetName = target?.name || 'Dispositivo';
        const ringSignal = {
          id: crypto.randomUUID(),
          targetMemberId: targetId,
          fromMemberId: memberId,
          fromName: memberName,
          ts: Date.now()
        };
        circle.rings = (circle.rings || []).filter((r) => Date.now() - r.ts < 30000);
        circle.rings.push(ringSignal);
        const evt = addCircleEvent(circle, {
          type: 'ping_device',
          memberId,
          targetMemberId: targetId,
          memberName,
          memberColor,
          message: `${memberName} acionou alerta sonoro no aparelho de ${targetName}`
        });
        await saveCircle(store, circle);
        return jsonResp(200, { evt, ringSignal, circle });
      }
    }

    return jsonResp(404, { error: `Rota não encontrada: ${pathname}` });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno';
    return jsonResp(500, { error: message });
  }
};

export const config = {
  path: '/api/*'
};
