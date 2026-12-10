// diamond-body-frontend
// - www.thediamondbody.com redirects to thediamondbody.com (one canonical host)
// - /api/* and /uploads/* go to the diamond-body-api Worker unchanged
// - everything else is the React build (Workers assets, SPA fallback)
const CANONICAL_HOST = "thediamondbody.com";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.hostname === `www.${CANONICAL_HOST}`) {
      url.hostname = CANONICAL_HOST;
      return Response.redirect(url.toString(), 301);
    }

    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/uploads/")) {
      return env.API.fetch(request);
    }
    return env.ASSETS.fetch(request);
  },
};
