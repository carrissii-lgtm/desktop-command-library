import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { sanitizeText, MODEL_HANDLING_NOTE } = require('../js/sanitizer.js');

const cases = [
  {
    name: 'Strips dashed and spaced SSNs',
    input: 'My SSN is 123-45-6789 and backup 876 54 3210.',
    expected: 'My SSN is [REDACTED:SSN] and backup [REDACTED:SSN].',
    categories: ['SSN']
  },
  {
    name: 'Strips labeled 9-digit SSN without dashes',
    input: 'SSN: 123456789',
    expected: '[REDACTED:SSN]',
    categories: ['SSN_LABELED']
  },
  {
    name: 'Strips VA file numbers and C-file numbers',
    input: 'VA File #12345678 and C-123456789',
    expected: '[REDACTED:VA_FILE] and [REDACTED:VA_FILE]',
    categories: ['VA_FILE']
  },
  {
    name: 'Strips DoD EDIPI / 10-digit ID',
    input: 'EDIPI: 1234567890 and standalone 9876543210.',
    expected: '[REDACTED:DOD_EDIPI] and standalone [REDACTED:DOD_EDIPI].',
    categories: ['EDIPI']
  },
  {
    name: 'Strips email addresses',
    input: 'Reach me at nicholas.bozzi@example.com or test+va@domain.org.',
    expected: 'Reach me at [REDACTED:EMAIL] or [REDACTED:EMAIL].',
    categories: ['EMAIL']
  },
  {
    name: 'Strips US phone numbers',
    input: 'Call (555) 234-5678 or +1-555-867-5309.',
    expected: 'Call [REDACTED:PHONE] or [REDACTED:PHONE].',
    categories: ['PHONE']
  },
  {
    name: 'Strips labeled DOB and numeric DOB-style dates',
    input: 'DOB: 03/14/1988, also check 11/24/1990.',
    expected: '[REDACTED:DOB], also check [REDACTED:DATE_DOB].',
    categories: ['DOB_LABELED', 'DOB_DATE']
  },
  {
    name: 'Leaves normal GI Bill math / non-PII text intact',
    input: 'Calculate Rate of Pursuit for 7 credits out of 12 full-time credits.',
    expected: 'Calculate Rate of Pursuit for 7 credits out of 12 full-time credits.',
    categories: []
  }
];

let passed = 0;
for (const tc of cases) {
  const res = sanitizeText(tc.input);
  assert.equal(res.sanitized, tc.expected, `Failed "${tc.name}": got "${res.sanitized}"`);
  for (const cat of tc.categories) {
    assert.ok(res.categories.includes(cat), `Expected category ${cat} in "${tc.name}"`);
  }
  assert.equal(res.modified, tc.categories.length > 0);
  passed += 1;
}

assert.ok(MODEL_HANDLING_NOTE.includes('model/system-prompt level'));
console.log(`PASS: ${passed}/${cases.length} sanitizer tests passed.`);
