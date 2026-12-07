import { DurableObject } from 'cloudflare:workers';

// يخدم ملفات الموقع، ويعيد دولة الزائر، ويربط جوال القارئ بشاشة المجلس
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/country') {
      return Response.json(
        { country: request.cf?.country || null },
        { headers: { 'cache-control': 'no-store' } },
      );
    }
    // المجالس التي تقرأ الآن (أول حرفين من اسم المجلس فقط، للخصوصية)
    if (url.pathname === '/api/live') {
      return env.LIVE.get(env.LIVE.idFromName('all')).fetch(request);
    }
    const m = url.pathname.match(/^\/api\/room\/(\d{4})$/);
    if (m) {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      const stub = env.ROOM.get(env.ROOM.idFromName(m[1]));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

// قائمة المجالس التي تقرأ الآن: كل مجلس يرسل نبضة كل دقيقة والميكروفون يعمل، ويُحذف إذا انقطعت
export class Live extends DurableObject {
  // تُحفظ في تخزين الكائن، لأن الذاكرة تُمسح إذا خمل بين النبضات
  async load() {
    if (!this.m) this.m = new Map(Object.entries((await this.ctx.storage.get('m')) || {}));
    return this.m;
  }

  async fetch(request) {
    const m = await this.load(), now = Date.now();
    let changed = false;
    for (const [k, v] of m) if (now - v.t > 150000) { m.delete(k); changed = true; }
    if (request.method === 'POST') {
      const b = await request.json().catch(() => null);
      const id = String(b?.id || '').slice(0, 40);
      if (!id) return new Response('bad request', { status: 400 });
      if (b.off) m.delete(id);
      else {
        const i = String(b.i || '').replace(/[^\p{L} ]/gu, '').trim().slice(0, 5);
        m.delete(id); // الأحدث في آخر القائمة
        m.set(id, { i: i || '•', t: now });
        while (m.size > 300) m.delete(m.keys().next().value);
      }
      changed = true;
    }
    if (changed) await this.ctx.storage.put('m', Object.fromEntries(m));
    const list = [...m.values()].map((v) => v.i);
    return Response.json({ n: list.length, list: list.slice(-40) }, { headers: { 'cache-control': 'no-store' } });
  }
}

// غرفة واحدة لكل رمز: الشاشة تستقبل، وجوال القارئ يرسل موضع الكلمة الحالية
export class Room extends DurableObject {
  async fetch(request) {
    const params = new URL(request.url).searchParams;
    const role = params.get('role') === 'tv' ? 'tv' : 'reader';
    const sid = params.get('sid') || '';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    if (role === 'tv') {
      // نفس الشاشة تعيد الاتصال: نغلق اتصالها القديم بدل اعتبار الرمز مستخدماً
      for (const old of this.ctx.getWebSockets('tv')) {
        if (old.deserializeAttachment()?.sid === sid) { try { old.close(1000, 'replaced'); } catch { /* */ } }
      }
    }
    this.ctx.acceptWebSocket(server, [role]);
    server.serializeAttachment({ sid });
    if (role === 'tv') {
      const others = this.ctx.getWebSockets('tv').filter((w) => w !== server && w.deserializeAttachment()?.sid !== sid);
      if (others.length > 0) {
        server.send(JSON.stringify({ t: 'taken' }));
        server.close(4000, 'taken');
      } else {
        this.broadcast('reader', { t: 'sync' }); // نطلب من القارئ إرسال موضعه الحالي
      }
    } else {
      this.broadcast('tv', { t: 'reader-joined' });
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  broadcast(tag, obj) {
    const msg = typeof obj === 'string' ? obj : JSON.stringify(obj);
    for (const ws of this.ctx.getWebSockets(tag)) {
      try { ws.send(msg); } catch { /* */ }
    }
  }

  webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 2000) return;
    if (this.ctx.getTags(ws).includes('reader')) this.broadcast('tv', message);
  }

  webSocketClose(ws, code) {
    if (this.ctx.getTags(ws).includes('reader') && this.ctx.getWebSockets('reader').length <= 1) {
      this.broadcast('tv', { t: 'reader-left' });
    }
    try { ws.close(code === 1005 ? 1000 : code, 'closed'); } catch { /* */ }
  }

  webSocketError(ws) {
    try { ws.close(1011, 'error'); } catch { /* */ }
  }
}
