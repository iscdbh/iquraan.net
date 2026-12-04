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
    const m = url.pathname.match(/^\/api\/room\/(\d{4})$/);
    if (m) {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      const stub = env.ROOM.get(env.ROOM.idFromName(m[1]));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};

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
