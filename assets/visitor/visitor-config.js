export const VISITOR_CONFIG = {
  // Deployed Cloudflare Pages Functions endpoint for IP-derived visitor stats.
  endpoint: 'https://jiaqi-visitor-ingress.pages.dev',

  // Only send live POST /visit requests when hosted on these production domains.
  // Local previews (127.0.0.1 / localhost) stay read-only so reloads never inflate stats.
  allowedHosts: ['screatorx.github.io'],

  // Refresh aggregated statistics periodically while the page remains open.
  refreshIntervalMs: 5 * 60 * 1000,

  // Shown only in local preview or before `endpoint` is configured.
  previewSnapshot: {
    totalVisits: 154,
    updatedAt: null,
    locations: [
      { city: 'Beijing', country: 'China', lat: 39.9042, lng: 116.4074, count: 42 },
      { city: 'Shanghai', country: 'China', lat: 31.2304, lng: 121.4737, count: 28 },
      { city: 'Singapore', country: 'Singapore', lat: 1.3521, lng: 103.8198, count: 24 },
      { city: 'San Francisco', country: 'United States', lat: 37.7749, lng: -122.4194, count: 19 },
      { city: 'Tokyo', country: 'Japan', lat: 35.6762, lng: 139.6503, count: 15 },
      { city: 'London', country: 'United Kingdom', lat: 51.5074, lng: -0.1278, count: 11 },
      { city: 'Hong Kong', country: 'Hong Kong', lat: 22.3193, lng: 114.1694, count: 9 },
      { city: 'Zurich', country: 'Switzerland', lat: 47.3769, lng: 8.5417, count: 6 },
    ],
  },
};
