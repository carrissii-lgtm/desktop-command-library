#!/usr/bin/env node
/**
 * Twice-daily refresh for feeds/clearvamath.json (and the file:// JS fallback).
 *
 * READ-ONLY: only queries Cloudflare GraphQL analytics and writes local snapshot
 * files. Does not change DNS, settings, deployments, or Clear VA Math code.
 *
 * Required env:
 *   CLOUDFLARE_API_TOKEN  Analytics-read token (never put this in the hub page)
 *
 * Optional env:
 *   CF_ZONE_TAG           defaults to the clearvamath.com zone id
 *   HUB_ROOT              defaults to the command-hub folder that contains feeds/
 *
 * Example (from the hub root):
 *   CLOUDFLARE_API_TOKEN=... node scripts/refresh-clearvamath-snapshot.js
 *
 * A twice-daily routine can run that same command around 7:00 AM CT and 7:00 PM CT.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ZONE_TAG = process.env.CF_ZONE_TAG || '807781460bba3343117334f2f55f0347';
const HUB_ROOT = process.env.HUB_ROOT || path.resolve(__dirname, '..');
const TOKEN = process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN;

const QUERY = `query ClearVAMathSnapshot($zoneTag: string!, $start24h: Time!, $end: Time!, $start7dDate: Date!, $endDate: Date!, $start7dTime: Time!) {
  viewer {
    zones(filter: { zoneTag: $zoneTag }) {
      last24hAgg: httpRequests1hGroups(
        limit: 1,
        filter: { datetime_geq: $start24h, datetime_lt: $end }
      ) {
        sum { requests cachedRequests threats }
        uniq { uniques }
      }
      last7dAgg: httpRequests1dGroups(
        limit: 1,
        filter: { date_geq: $start7dDate, date_lt: $endDate }
      ) {
        sum { requests cachedRequests threats }
        uniq { uniques }
      }
      status24h: httpRequestsAdaptiveGroups(
        limit: 50,
        filter: { datetime_geq: $start24h, datetime_lt: $end }
      ) {
        count
        dimensions { edgeResponseStatus }
      }
      status7d: httpRequestsAdaptiveGroups(
        limit: 50,
        filter: { datetime_geq: $start7dTime, datetime_lt: $end }
      ) {
        count
        dimensions { edgeResponseStatus }
      }
    }
  }
}`;

function die(msg) {
  console.error(msg);
  process.exit(1);
}

function formatCT(date) {
  const datePart = date.toLocaleDateString('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
  const timePart = date.toLocaleTimeString('en-US', {
    timeZone: 'America/Chicago',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  });
  return datePart + ', ' + timePart + ' CT';
}

function statusMap(rows) {
  const counts = {};
  let total = 0;
  let sxx = 0;
  for (const row of rows || []) {
    const code = row && row.dimensions && row.dimensions.edgeResponseStatus;
    const count = (row && row.count) || 0;
    if (code == null) continue;
    counts[code] = (counts[code] || 0) + count;
    total += count;
    if (code >= 500) sxx += count;
  }
  return { counts, total, sxx, share: total ? +(sxx / total).toFixed(4) : 0 };
}

async function main() {
  if (!TOKEN) die('CLOUDFLARE_API_TOKEN is required. Do not put a token in the hub page.');

  const now = new Date();
  const end = now.toISOString();
  const start24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const endDate = end.slice(0, 10);
  const start7d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const start7dDate = start7d.toISOString().slice(0, 10);
  const start7dTime = start7dDate + 'T00:00:00Z';

  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + TOKEN,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        zoneTag: ZONE_TAG,
        start24h,
        end,
        start7dDate,
        endDate,
        start7dTime
      }
    })
  });

  const body = await res.json();
  if (!res.ok || body.errors) {
    die('GraphQL query failed: ' + JSON.stringify(body.errors || { status: res.status, body }, null, 2));
  }

  const zone = body.data && body.data.viewer && body.data.viewer.zones && body.data.viewer.zones[0];
  if (!zone) die('No zone data returned for ' + ZONE_TAG);

  const d24 = (zone.last24hAgg && zone.last24hAgg[0]) || {};
  const d7 = (zone.last7dAgg && zone.last7dAgg[0]) || {};
  const s24 = statusMap(zone.status24h);
  const s7 = statusMap(zone.status7d);

  if (d24.uniq == null || d24.sum == null) {
    die('24h uniques/requests missing from analytics response');
  }

  const snapshot = {
    site: 'clearvamath.com',
    title: 'Clear VA Math',
    pagesProject: 'va-calculator',
    zoneName: 'clearvamath.com',
    fetchedAt: end,
    fetchedAtCT: formatCT(now),
    note: 'Snapshot, refreshed about twice a day, not fully live.',
    errorShareThreshold: 0.05,
    errorShareBasis:
      '5xx count / adaptive status-count total in the last-24h window. Opaque no-cors browser checks cannot read HTTP status.',
    windows: {
      last24h: {
        label: 'last 24h',
        start: start24h,
        end,
        uniques: d24.uniq.uniques,
        requests: d24.sum.requests,
        cachedRequests: d24.sum.cachedRequests,
        threats: d24.sum.threats,
        dataset: 'httpRequests1hGroups (uniq.uniques + sum.requests)',
        statusCounts: s24.counts,
        statusDataset: 'httpRequestsAdaptiveGroups (counts may not equal 1h-group request totals)',
        adaptiveTotal: s24.total,
        status5xx: s24.sxx,
        status5xxShare: s24.share
      },
      last7d: {
        label: 'last 7d',
        date_geq: start7dDate,
        date_lt: endDate,
        uniques: d7.uniq && d7.uniq.uniques,
        requests: d7.sum && d7.sum.requests,
        cachedRequests: d7.sum && d7.sum.cachedRequests,
        threats: d7.sum && d7.sum.threats,
        dataset:
          'httpRequests1dGroups aggregated (no date dimension) so uniques are period uniques, not a sum of daily uniques',
        statusCounts: s7.counts,
        statusDataset: 'httpRequestsAdaptiveGroups',
        adaptiveTotal: s7.total,
        status5xx: s7.sxx,
        status5xxShare: s7.share
      }
    },
    analytics: {
      api: 'Cloudflare GraphQL Analytics API POST /graphql',
      zoneTag: ZONE_TAG,
      variablesUsed: { zoneTag: ZONE_TAG, start24h, end, start7dDate, endDate, start7dTime },
      query: QUERY
    }
  };

  const jsonPath = path.join(HUB_ROOT, 'feeds', 'clearvamath.json');
  const jsPath = path.join(HUB_ROOT, 'js', 'cvm-snapshot.js');
  fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
  fs.mkdirSync(path.dirname(jsPath), { recursive: true });
  fs.writeFileSync(jsonPath, JSON.stringify(snapshot, null, 2) + '\n');
  fs.writeFileSync(
    jsPath,
    '/* Auto-copied from feeds/clearvamath.json for file:// fallback. Do not put tokens here. */\n' +
      'window.CVM_SNAPSHOT = ' +
      JSON.stringify(snapshot, null, 2) +
      ';\n'
  );

  console.log(
    'Wrote ' +
      jsonPath +
      ' and ' +
      jsPath +
      ' — last 24h: ' +
      snapshot.windows.last24h.uniques +
      ' unique / ' +
      snapshot.windows.last24h.requests +
      ' requests (' +
      snapshot.fetchedAtCT +
      ')'
  );
}

main().catch((err) => die(err && err.stack ? err.stack : String(err)));
