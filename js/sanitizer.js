/* ==========================================================================
   NICHOLAS COMMAND HUB — Regex PII Sanitizer (js/sanitizer.js)
   Strips obvious PII before text reaches any resident AI or external model.
   NOTE: Regex handles structured/obvious PII only. Fuzzy personal info
   (nicknames, informal references, context-dependent hints) must be handled
   at the model/system-prompt level, not by regex.
   ========================================================================== */

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HUB_SANITIZER = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const RULES = [
    {
      id: 'SSN',
      label: 'SSN',
      // Matches 123-45-6789 or 123 45 6789 (avoids matching 000/666/9xx area? standard strict 3-2-4)
      pattern: /\b(?!000|666|9\d{2})\d{3}[-\s](?!00)\d{2}[-\s](?!0000)\d{4}\b/g,
      replacement: '[REDACTED:SSN]'
    },
    {
      id: 'SSN_LABELED',
      label: 'SSN (labeled 9-digit)',
      // Matches "SSN: 123456789" or "social security 123456789"
      pattern: /\b(?:ssn|social\s+security(?:\s+number)?)\s*[:#=-]?\s*\d{9}\b/gi,
      replacement: '[REDACTED:SSN]'
    },
    {
      id: 'VA_FILE',
      label: 'VA File Number',
      // Matches "VA file #12345678", "C-12345678", "C-file 123456789", "XC12345678"
      pattern: /\b(?:va\s+file(?:\s+(?:no|number|#))?|c[-\s]?file(?:\s+(?:no|number|#))?)\s*[:#=-]?\s*[A-Z]{0,2}[-\s]?\d{7,9}\b|\b[XC]{1,2}[-\s]?\d{8,9}\b/gi,
      replacement: '[REDACTED:VA_FILE]'
    },
    {
      id: 'EDIPI',
      label: 'DoD EDIPI / 10-digit ID',
      // Matches labeled EDIPI / DoD ID or standalone 10-digit DoD ID numbers
      pattern: /\b(?:edipi|dod\s*id|benefits\s*id)\s*[:#=-]?\s*\d{10}\b|\b(?<!\d)\d{10}(?!\d)\b/gi,
      replacement: '[REDACTED:DOD_EDIPI]'
    },
    {
      id: 'EMAIL',
      label: 'Email Address',
      pattern: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
      replacement: '[REDACTED:EMAIL]'
    },
    {
      id: 'PHONE',
      label: 'Phone Number',
      // Matches US/international phone numbers like (555) 123-4567, 555-123-4567, +1 555 123 4567
      pattern: /(?:\+?1[-.\s]?)?\(?\b\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g,
      replacement: '[REDACTED:PHONE]'
    },
    {
      id: 'DOB_LABELED',
      label: 'Date of Birth (labeled)',
      // Matches "DOB: 01/15/1985", "Date of birth 1985-01-15", "born 1/5/85"
      pattern: /\b(?:dob|date\s+of\s+birth|birth\s*date|born(?:\s+on)?)\s*[:#=-]?\s*(?:\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{2,4})\b/gi,
      replacement: '[REDACTED:DOB]'
    },
    {
      id: 'DOB_DATE',
      label: 'DOB-style Date',
      // Matches numeric MM/DD/YYYY or MM-DD-YYYY dates (1900-2099) that commonly represent DOBs
      pattern: /\b(?:0?[1-9]|1[0-2])[\/\-](?:0?[1-9]|[12]\d|3[01])[\/\-](?:19\d{2}|20[0-2]\d)\b/g,
      replacement: '[REDACTED:DATE_DOB]'
    },
    {
      id: 'CARD_OR_ROUTING',
      label: 'Payment / Account Number',
      // Matches 13-19 digit card/account sequences (with optional spaces/dashes)
      pattern: /\b(?:\d{4}[-\s]?){3}\d{1,4}\b/g,
      replacement: '[REDACTED:ACCOUNT_NUM]'
    }
  ];

  /**
   * Sanitizes input text by stripping obvious structured PII.
   * @param {string} input
   * @returns {{ sanitized: string, redactedCount: number, categories: string[], modified: boolean }}
   */
  function sanitizeText(input) {
    if (input == null) {
      return { sanitized: '', redactedCount: 0, categories: [], modified: false };
    }
    let text = String(input);
    let redactedCount = 0;
    const foundCategories = new Set();

    for (const rule of RULES) {
      rule.pattern.lastIndex = 0;
      text = text.replace(rule.pattern, function () {
        redactedCount += 1;
        foundCategories.add(rule.id);
        return rule.replacement;
      });
    }

    return {
      sanitized: text,
      redactedCount,
      categories: Array.from(foundCategories),
      modified: redactedCount > 0
    };
  }

  return {
    sanitizeText,
    RULES,
    MODEL_HANDLING_NOTE:
      'Fuzzy personal info (nicknames, informal references, and context-specific hints) is handled at the model/system-prompt level, not by regex.'
  };
});
