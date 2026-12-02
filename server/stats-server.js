#!/usr/bin/env node
'use strict';

// Tiny, dependency-free host metrics endpoint for Claire's portfolio.
// Node.js 18+. Keep this service behind a reverse proxy; it binds to loopback by default.

const http = require('node:http');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const HOST = process.env.STATS_HOST || '127.0.0.1';
const PORT = Number(process.env.STATS_PORT || 8787);
const ALLOWED_ORIGIN = process.env.STATS_ALLOWED_ORIGIN || '';
const DISK_PATH = process.env.STATS_DISK_PATH || process.cwd();

let previousCpu = readCpuTimes();
function readCpuTimes() {
  return os.cpus().reduce((sum, cpu) => {
    for (const value of Object.values(cpu.times)) sum += value;
    return sum;
  }, 0);
}
function cpuUsage() {
  const current = readCpuTimes();
  const delta = current - previousCpu;
  previousCpu = current;
  // CPU time is reported across all logical cores. Normalise to a 0-100% host scale.
  const idle = os.cpus().reduce((sum, cpu) => sum + cpu.times.idle, 0);
  if (!cpuUsage.previousIdle) cpuUsage.previousIdle = idle;
  const idleDelta = idle - cpuUsage.previousIdle;
  cpuUsage.previousIdle = idle;
  return delta > 0 ? Math.max(0, Math.min(100, (1 - idleDelta / delta) * 100)) : 0;
}
function readText(file) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
}
function readMemory() {
  // Prefer cgroup limits so containers report their own allocation rather than host RAM.
  const v2Max = readText('/sys/fs/cgroup/memory.max');
  const v2Current = readText('/sys/fs/cgroup/memory.current');
  const v1Max = readText('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  const v1Current = readText('/sys/fs/cgroup/memory/memory.usage_in_bytes');
  let total = os.totalmem(), used = total - os.freemem();
  if (v2Max && v2Max !== 'max' && Number(v2Max) > 0 && Number(v2Max) < total * 10) {
    total = Number(v2Max); used = Number(v2Current) || used;
  } else if (v1Max && Number(v1Max) > 0 && Number(v1Max) < total * 10) {
    total = Number(v1Max); used = Number(v1Current) || used;
  }
  return { total, used: Math.min(used, total) };
}
function readNetwork() {
  const raw = readText('/proc/net/dev');
  if (!raw) return { received: null, sent: null };
  let received = 0, sent = 0, found = false;
  for (const line of raw.split('\n').slice(2)) {
    const match = line.trim().match(/^([^:]+):\s*(.*)$/);
    if (!match || match[1] === 'lo') continue;
    const values = match[2].trim().split(/\s+/).map(Number);
    if (values.length < 9) continue;
    received += values[0]; sent += values[8]; found = true;
  }
  return found ? { received, sent } : { received: null, sent: null };
}
async function readDisk() {
  try {
    const stats = await fs.promises.statfs(DISK_PATH);
    const total = Number(stats.blocks) * Number(stats.bsize);
    const free = Number(stats.bavail) * Number(stats.bsize);
    return { total, used: Math.max(0, total - free) };
  } catch {
    return { total: null, used: null };
  }
}
async function snapshot() {
  const [disk] = await Promise.all([readDisk()]);
  return {
    status: 'ok',
    timestamp: new Date().toISOString(),
    metrics: {
      cpu: { percent: Number(cpuUsage().toFixed(2)), cores: os.cpus().length },
      memory: readMemory(),
      disk,
      network: readNetwork(),
      uptime: os.uptime(),
      hostname: os.hostname(),
      platform: os.platform() + ' ' + os.arch()
    }
  };
}
const server = http.createServer(async (req, res) => {
  if (ALLOWED_ORIGIN && req.headers.origin === ALLOWED_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'GET' && (req.url === '/api/stats' || req.url === '/health')) {
    try {
      const body = req.url === '/health' ? { status: 'ok' } : await snapshot();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ status: 'error' }));
    }
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ status: 'not_found' }));
});
server.listen(PORT, HOST, () => {
  console.log('Portfolio stats endpoint listening on http://' + HOST + ':' + PORT + '/api/stats');
});
server.on('error', error => {
  console.error('Stats endpoint failed:', error.message);
  process.exitCode = 1;
});
