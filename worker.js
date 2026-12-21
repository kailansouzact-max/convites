import { onRequest } from './functions/api.js';
export default { async fetch(request, env) { const url = new URL(request.url); if (url.pathname === '/api') return onRequest({request,env}); if (/^\/c\/[A-Za-z0-9_-]{10,22}$/.test(url.pathname)||url.pathname==='/online') {url.pathname='/convite.html';return env.ASSETS.fetch(new Request(url,request));} return env.ASSETS.fetch(request); } };
