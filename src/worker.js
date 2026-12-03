// يخدم ملفات الموقع، ويعيد دولة الزائر من عنوانه (بلا أي خدمة خارجية)
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/country') {
      return Response.json(
        { country: request.cf?.country || null },
        { headers: { 'cache-control': 'no-store' } },
      );
    }
    return env.ASSETS.fetch(request);
  },
};
