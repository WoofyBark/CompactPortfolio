# Portable server statistics

The portfolio frontend is static-hosting friendly. It requests a read-only JSON endpoint at
`/api/stats` by default. On GitHub Pages or any other static host without a backend, the
section safely reports that metrics are unavailable; it never fabricates numbers.

## Optional Node.js stats agent

Requirements: Node.js 18+ on the machine/container whose resources you want to display.

Run the included agent on that same machine:

```sh
node server/stats-server.js
```

It listens on `127.0.0.1:8787` by default. Keep it private and reverse-proxy
`/api/stats` from your website's existing web server to
`http://127.0.0.1:8787/api/stats`. For example, with Nginx inside the relevant
`server` block:

```nginx
location = /api/stats {
    proxy_pass http://127.0.0.1:8787/api/stats;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
}
```

Start it with your process manager (systemd, PM2, Docker, or your hosting panel) so it
restarts automatically. Do not expose the agent's port directly to the public internet.
The endpoint only returns read-only aggregate telemetry, but public metrics can still
reveal operational details.

### Configuration

- `STATS_HOST`: bind address; defaults to `127.0.0.1`. Only change this if you know
  your hosting network requires it.
- `STATS_PORT`: listen port; defaults to `8787`.
- `STATS_DISK_PATH`: filesystem path whose capacity should be reported; defaults to
  the agent's working directory.
- `STATS_ALLOWED_ORIGIN`: optional exact browser origin (for example
  `https://example.com`) if the API is hosted on a separate origin and called directly.
  Same-origin reverse proxying needs no CORS setting.

If the endpoint lives on a different origin, set this before the portfolio's main script:

```html
<script>window.SERVER_STATS_ENDPOINT = 'https://stats.example.com/api/stats';</script>
```

The stats agent will need `STATS_ALLOWED_ORIGIN=https://your-portfolio.example` in that
case. Use HTTPS for the public website and stats endpoint.

## What is measured

- CPU utilisation sampled from the operating system.
- Memory usage, preferring the container's cgroup limit when available.
- Disk usage for the configured filesystem.
- Cumulative received/sent bytes from Linux network interfaces (loopback excluded).
- Host uptime and basic platform identification.

Some platforms do not expose network counters or cgroup limits; those fields may be
unavailable or reflect the environment visible to the process. In a container, this is
container/namespace telemetry where supported, not necessarily the physical host's
complete resource usage.

## Hosting compatibility

- GitHub Pages, Netlify static, Cloudflare Pages static: frontend works, but live host
  metrics require a separately hosted stats agent/API. Static hosts do not expose their
  underlying machine metrics to client-side JavaScript.
- VPS, Docker, or Node-capable hosting: run the agent on the same host/container and
  reverse-proxy `/api/stats`.
- Other server runtimes: implement the same read-only `GET /api/stats` JSON contract
  described in `stats-server.js`; the frontend does not depend on Node being the site's
  web server.
