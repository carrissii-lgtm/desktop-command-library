/* Auto-copied from feeds/clearvamath.json for file:// fallback. Do not put tokens here. */
window.CVM_SNAPSHOT = {
  "site": "clearvamath.com",
  "title": "Clear VA Math",
  "pagesProject": "va-calculator",
  "zoneName": "clearvamath.com",
  "fetchedAt": "2026-11-25T01:05:29.404Z",
  "fetchedAtCT": "Nov 24, 2026, 7:05 PM CT",
  "note": "Snapshot, refreshed about twice a day, not fully live.",
  "errorShareThreshold": 0.05,
  "errorShareBasis": "5xx count / adaptive status-count total in the last-24h window. Opaque no-cors browser checks cannot read HTTP status.",
  "windows": {
    "last24h": {
      "label": "last 24h",
      "start": "2026-11-24T01:05:29.404Z",
      "end": "2026-11-25T01:05:29.404Z",
      "uniques": 163,
      "requests": 628,
      "cachedRequests": 0,
      "threats": 5,
      "dataset": "httpRequests1hGroups (uniq.uniques + sum.requests)",
      "statusCounts": {
        "200": 594,
        "204": 5,
        "301": 213,
        "403": 6,
        "504": 13
      },
      "statusDataset": "httpRequestsAdaptiveGroups (counts may not equal 1h-group request totals)",
      "adaptiveTotal": 831,
      "status5xx": 13,
      "status5xxShare": 0.0156
    },
    "last7d": {
      "label": "last 7d",
      "date_geq": "2026-11-18",
      "date_lt": "2026-11-25",
      "uniques": 710,
      "requests": 3782,
      "cachedRequests": 2,
      "threats": 56,
      "dataset": "httpRequests1dGroups aggregated (no date dimension) so uniques are period uniques, not a sum of daily uniques",
      "trafficNote": "Traffic present on 2026-11-21 through 2026-11-24. No recorded requests 2026-11-18 through 2026-11-20.",
      "statusCounts": {
        "200": 3131,
        "204": 70,
        "301": 663,
        "403": 60,
        "404": 35,
        "405": 17,
        "504": 206,
        "522": 11,
        "530": 3
      },
      "statusDataset": "httpRequestsAdaptiveGroups",
      "adaptiveTotal": 4196,
      "status5xx": 220,
      "status5xxShare": 0.0524
    }
  },
  "analytics": {
    "api": "Cloudflare GraphQL Analytics API POST /graphql",
    "zoneTag": "807781460bba3343117334f2f55f0347",
    "variablesUsed": {
      "zoneTag": "807781460bba3343117334f2f55f0347",
      "start24h": "2026-11-24T01:05:29.404Z",
      "end": "2026-11-25T01:05:29.404Z",
      "start7dDate": "2026-11-18",
      "endDate": "2026-11-25"
    },
    "query": "query ClearVAMathStats2($zoneTag: string!, $start24h: Time!, $end: Time!, $start7dDate: Date!, $endDate: Date!) {\n  viewer {\n    zones(filter: { zoneTag: $zoneTag }) {\n      last24hAgg: httpRequests1hGroups(\n        limit: 1,\n        filter: { datetime_geq: $start24h, datetime_lt: $end }\n      ) {\n        sum { requests cachedRequests threats }\n        uniq { uniques }\n      }\n      last7dAgg: httpRequests1dGroups(\n        limit: 1,\n        filter: { date_geq: $start7dDate, date_lt: $endDate }\n      ) {\n        sum { requests cachedRequests threats }\n        uniq { uniques }\n      }\n      status24h: httpRequestsAdaptiveGroups(\n        limit: 50,\n        filter: { datetime_geq: $start24h, datetime_lt: $end }\n      ) {\n        count\n        dimensions { edgeResponseStatus }\n      }\n      status7d: httpRequestsAdaptiveGroups(\n        limit: 50,\n        filter: { datetime_geq: \"2026-11-18T00:00:00Z\", datetime_lt: $end }\n      ) {\n        count\n        dimensions { edgeResponseStatus }\n      }\n    }\n  }\n}"
  }
};
