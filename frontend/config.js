// Local development: Live Server on port 5500 talks to the API on port 5000.
// Production: serve the frontend and reverse-proxy /api and /socket.io to Node.js
// on the same domain, or set window.GATHER_API_ORIGIN before this file loads.
(() => {
  const localHosts = ["127.0.0.1", "localhost"];
  const isLocal = localHosts.includes(window.location.hostname);
  const backendOrigin = window.GATHER_API_ORIGIN ||
    (isLocal ? "http://127.0.0.1:5000" : window.location.origin);
  const normalizedOrigin = backendOrigin.endsWith("/")
    ? backendOrigin.slice(0, -1)
    : backendOrigin;

  window.API_BASE_URL = `${normalizedOrigin}/api`;
  window.SOCKET_URL = normalizedOrigin;
})();
