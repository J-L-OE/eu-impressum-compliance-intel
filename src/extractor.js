import * as cheerio from 'cheerio';

const IMPRESSUM_TERMS = [
  { term: 'impressum', score: 100 },
  { term: 'imprint', score: 95 },
  { term: 'anbieterkennzeichnung', score: 95 },
  { term: 'legal-notice', score: 90 },
  { term: 'legal_notice', score: 90 },
  { term: 'legal notice', score: 90 },
  { term: 'mentions-legales', score: 90 },
  { term: 'mentions_legales', score: 90 },
  { term: 'mentions légales', score: 90 },
  { term: 'note-legali', score: 90 },
  { term: 'aviso-legal', score: 90 },
  { term: 'colofon', score: 85 },
  { term: 'rechtliches', score: 80 },
  { term: 'rechtliche hinweise', score: 80 },
  { term: 'legal', score: 60 },
  { term: 'about', score: 25 },
  { term: 'kontakt', score: 20 },
  { term: 'contact', score: 15 },
];

export const FALLBACK_IMPRESSUM_PATHS = [
  '/impressum',
  '/impressum.html',
  '/imprint',
  '/imprint.html',
  '/legal',
  '/legal-notice',
  '/mentions-legales',
  '/de/impressum',
  '/en/imprint',
];

const LEGAL_FORM_PATTERNS = [
  /GmbH\s*&\s*Co\.\s*KG/i,
  /UG\s*\(haftungsbeschr[äa]nkt\)/i,
  /GmbH/i,
  /AG\b/,
  /SE\b/,
  /KGaA\b/,
  /PartG\s*mbB/i,
  /PartG\b/i,
  /e\.?\s*K\.?/i,
  /e\.?\s*V\.?/i,
  /OHG\b/,
  /KG\b/,
  /GbR\b/,
  /B\.V\./i,
  /N\.V\./i,
  /S\.A\.S\.?/i,
  /S\.A\.R\.L\.?/i,
  /S\.r\.l\.?/i,
  /S\.L\.?/i,
  /Ltd\.?/i,
  /Limited\b/i,
  /Inc\.?/i,
  /LLC\b/i,
];

const EU_VAT_REGEX = /\b(AT\s*U\d{8}|BE\s*0?\d{9,10}|BG\s*\d{9,10}|CY\s*\d{8}[A-Z]|CZ\s*\d{8,10}|DE(?:\s*\d){9}|DK(?:\s*\d){8}|EE\s*\d{9}|EL\s*\d{9}|ES\s*[A-Z0-9]\d{7}[A-Z0-9]|FI\s*\d{8}|FR\s*[A-HJ-NP-Z0-9]{2}\s*\d{9}|HR\s*\d{11}|HU\s*\d{8}|IE\s*\d[A-Z0-9+*]\d{5}[A-Z]{1,2}|IT\s*\d{11}|LT\s*(?:\d{9}|\d{12})|LU\s*\d{8}|LV\s*\d{11}|MT\s*\d{8}|NL\s*\d{9}B\d{2}|PL\s*\d{10}|PT\s*\d{9}|RO\s*\d{2,10}|SE\s*\d{12}|SI\s*\d{8}|SK\s*\d{10}|CHE[-\s]?\d{3}\.?\d{3}\.?\d{3}(?:\s*MWST)?)\b/gi;

const REGISTER_REGEX = /\b((?:HRB|HRA|GnR|PR|VR)\s*\d+(?:\s*[A-Z])?|FN\s*\d+\s*[a-z]|CHE-\d{3}\.\d{3}\.\d{3})\b/gi;

const COURT_REGEX = /\b(?:Amtsgericht|Handelsgericht|Landesgericht|Registergericht)\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß.\-\s]{1,40}?)(?=[,\n;|.]|\s+(?:HRB|HRA|VR|PR|GnR|USt|Steuer)|$)/i;

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_REGEX = /(?:\+|00)\d{1,3}[\s./-]?\(?\d{1,5}\)?[\s./-]?\d{2,5}(?:[\s./-]?\d{2,6}){1,3}|\b0\d{2,4}[\s./-]\d{3,8}(?:[\s./-]\d{1,5})?\b/g;

/**
 * Normalizes a raw input URL string and extracts its lowercase hostname without www.
 */
export function normalizeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProto);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const domain = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    return {
      inputUrl: parsed.href,
      origin: parsed.origin,
      domain,
      isLikelyDirectImpressum: IMPRESSUM_TERMS.some(
        (item) => item.score >= 80 && parsed.pathname.toLowerCase().includes(item.term.replace(/\s+/g, '-'))
      ),
    };
  } catch {
    return null;
  }
}

/**
 * Finds the highest-scoring Impressum / legal-notice link and privacy policy link on an HTML page.
 */
export function discoverLegalLinks(baseUrl, html) {
  const $ = cheerio.load(html || '');
  const baseHost = new URL(baseUrl).hostname.replace(/^www\./i, '').toLowerCase();

  let bestImpressum = null;
  let bestScore = -1;
  let privacyPolicyUrl = null;

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
      return;
    }

    let resolved;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }

    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
    const linkHost = resolved.hostname.replace(/^www\./i, '').toLowerCase();
    // Stay on the same domain or subdomain to avoid external social/platform links
    if (linkHost !== baseHost && !linkHost.endsWith(`.${baseHost}`) && !baseHost.endsWith(`.${linkHost}`)) {
      return;
    }

    const text = $(el).text().replace(/\s+/g, ' ').trim().toLowerCase();
    const pathAndQuery = (resolved.pathname + resolved.search).toLowerCase();

    let score = 0;
    if (pathAndQuery.includes('datenschutz') || pathAndQuery.includes('privacy') || text === 'datenschutz' || text === 'datenschutzerklärung' || text === 'privacy policy' || text === 'privacy') {
      // Prefer dedicated legal privacy page over blog articles mentioning the word
      if (!privacyPolicyUrl || pathAndQuery.split('/').filter(Boolean).length <= 2) {
        privacyPolicyUrl = resolved.href;
      }
    }
    for (const entry of IMPRESSUM_TERMS) {
      if (pathAndQuery.includes(entry.term.replace(/\s+/g, '-')) || pathAndQuery.includes(entry.term.replace(/\s+/g, '_'))) {
        score = Math.max(score, entry.score);
      }
      if (text === entry.term) {
        score = Math.max(score, entry.score + 10);
      } else if (text.includes(entry.term)) {
        score = Math.max(score, entry.score);
      }
    }

    // Prefer shorter, cleaner URLs on tie
    if (score > 0) {
      const lengthPenalty = Math.min(10, Math.floor(resolved.pathname.length / 15));
      const finalScore = score - lengthPenalty;
      if (finalScore > bestScore) {
        bestScore = finalScore;
        bestImpressum = resolved.href;
      }
    }
  });

  return {
    impressumUrl: bestImpressum,
    privacyPolicyUrl,
  };
}

function htmlToCleanLines(html) {
  const $ = cheerio.load(html || '');
  $('script, style, noscript, svg, template, nav, header').remove();
  // Preserve word boundaries around inline elements like <a>, <span>, <label> so labels don't glue to emails
  $('a, span, label, strong, b, em').each((_, el) => {
    $(el).before(' ').after(' ');
  });
  $('br, p, div, li, h1, h2, h3, h4, h5, tr, td, th, section, footer, address').each((_, el) => {
    $(el).append('\n');
  });
  return $.root()
    .text()
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function extractCompanyAndLegalForm(lines) {
  const noisePrefixes = /^(impressum|imprint|angaben gemäß|verantwortlich|kontakt|registergericht|amtsgericht|umsatzsteuer|geschäftsführer|vertretungsberechtigt|copyright|©|automate|learn more|cookie)/i;

  for (const line of lines) {
    if (line.length < 3 || line.length > 140) continue;
    if (noisePrefixes.test(line)) continue;

    for (const pattern of LEGAL_FORM_PATTERNS) {
      const match = line.match(pattern);
      if (match) {
        // Avoid false positives like "Automate via REST API" matching "SE" inside "REST" or short UI nav strings
        const matchedToken = match[0].trim();
        if (matchedToken.length <= 2 && !new RegExp(`\\b${matchedToken}\\b`).test(line)) continue;
        // Strip leading label like "Firma:" or "Betreiber:"
        let cleaned = line.replace(/^(?:Firma|Unternehmen|Anbieter|Betreiber|Herausgeber|Diensteanbieter|Herausgeberin)\s*:\s*/i, '').trim();
        // If line has trailing comma + address, take the company segment before comma unless it's ", Inc." / ", Ltd."
        const commaParts = cleaned.split(/\s*,\s*/);
        if (commaParts.length > 1 && LEGAL_FORM_PATTERNS.some((p) => p.test(commaParts[0]))) {
          cleaned = commaParts[0].trim();
        }
        // Skip sentences (> 7 words) that only mention a company mid-text
        if (cleaned.split(/\s+/).length > 8) continue;
        if (cleaned.length >= 3 && cleaned.length <= 100) {
          return {
            companyName: cleaned,
            legalForm: matchedToken.replace(/\s+/g, ' ').trim(),
          };
        }
      }
    }
  }
  return { companyName: null, legalForm: null };
}

function extractVatIds(text) {
  const matches = text.match(EU_VAT_REGEX) || [];
  const normalized = [];
  const seen = new Set();
  for (const raw of matches) {
    const clean = raw.replace(/\s+/g, '').replace(/MWST$/i, '').toUpperCase();
    if (!seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
    }
  }
  return normalized;
}

function extractMailtoEmails(html) {
  const $ = cheerio.load(html || '');
  const found = [];
  $('a[href^="mailto:" i]').each((_, el) => {
    const href = ($(el).attr('href') || '').replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
    if (/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(href)) {
      found.push(href);
    }
  });
  return found;
}

function extractEmails(text, mailtoEmails = []) {
  const deobfuscated = text
    .replace(/\s*\[\s*at\s*\]\s*/gi, '@')
    .replace(/\s*\(\s*at\s*\)\s*/gi, '@')
    .replace(/\s*\[\s*dot\s*\]\s*/gi, '.')
    .replace(/\s*\(\s*dot\s*\)\s*/gi, '.');

  const rawMatches = [...mailtoEmails, ...(deobfuscated.match(EMAIL_REGEX) || [])];
  const badExts = /\.(png|jpg|jpeg|gif|svg|webp|css|js|woff2?)$/i;
  const placeholders = /^(example@|test@|your@|name@example)/i;

  const seen = new Set();
  const emails = [];
  for (const m of rawMatches) {
    const email = m.toLowerCase();
    if (badExts.test(email) || placeholders.test(email) || email.length > 80) continue;
    if (!seen.has(email)) {
      seen.add(email);
      emails.push(email);
    }
  }
  return emails.slice(0, 10);
}

function extractPhones(text) {
  const matches = text.match(PHONE_REGEX) || [];
  const seen = new Set();
  const phones = [];
  for (const m of matches) {
    const cleaned = m.replace(/\s+/g, ' ').trim();
    const digitsOnly = cleaned.replace(/\D/g, '');
    if (digitsOnly.length < 7 || digitsOnly.length > 16) continue;
    // Skip dates or register numbers mistaken for phones
    if (/^(19|20)\d{2}/.test(digitsOnly) && digitsOnly.length === 8) continue;
    if (!seen.has(digitsOnly)) {
      seen.add(digitsOnly);
      phones.push(cleaned);
    }
  }
  return phones.slice(0, 6);
}

function extractManagingDirectors(lines) {
  const directors = [];
  const seen = new Set();
  const triggerRegex = /^(?:Geschäftsführer(?:in|innen)?|Vertreten\s+durch|Vertretungsberechtigte(?:r)?(?:\s+Geschäftsführer)?|Vorstand|Inhaber(?:in)?|Managing\s+Director(?:s)?|CEO)\s*[:\-]?\s*(.*)$/i;

  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(triggerRegex);
    if (!match) continue;
    let candidate = (match[1] || '').trim();
    if (!candidate && i + 1 < lines.length) {
      candidate = lines[i + 1].trim();
    }
    candidate = candidate
      .replace(/^(?:Geschäftsführer(?:in|innen)?|Vertreten\s+durch|Vertretungsberechtigte(?:r)?(?:\s+Geschäftsführer)?|Vorstand|Inhaber(?:in)?|Managing\s+Director(?:s)?|CEO)\s*[:\-]?\s*/i, '')
      .replace(/^(?:die\s+Geschäftsführer|Herr|Frau)\s+/i, '')
      .split(/\s*[;|]\s*|\s+(?:USt|Register|Amtsgericht|Tel|E-?Mail)/i)[0]
      .trim();

    if (candidate && candidate.length >= 4 && candidate.length <= 80 && /[A-Za-zÄÖÜäöüß]{2,}/.test(candidate)) {
      for (const part of candidate.split(/\s*,\s*/)) {
        const cleanPart = part.trim();
        if (cleanPart.length >= 4 && cleanPart.split(/\s+/).length <= 5 && !seen.has(cleanPart.toLowerCase())) {
          seen.add(cleanPart.toLowerCase());
          directors.push(cleanPart);
        }
      }
    }
  }
  return directors.slice(0, 6);
}

function extractPostalAddress(lines) {
  const postalCityRegex = /\b(?:D-|A-|CH-)?(\d{4,5})\s+([A-ZÄÖÜ][A-Za-zÄÖÜäöüß.\-\s]{2,35})$/;
  const streetHintRegex = /(?:straße|str\.|weg|allee|platz|gasse|ring|damm|ufer|chaussee|street|st\.|avenue|rue|via|calle)\s+\d+/i;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 100) continue;
    const pcMatch = line.match(postalCityRegex);
    if (pcMatch) {
      const prevLine = i > 0 ? lines[i - 1] : '';
      if (streetHintRegex.test(line)) {
        return line;
      }
      if (prevLine && prevLine.length <= 70 && /\d/.test(prevLine)) {
        return `${prevLine}, ${line}`;
      }
      return line;
    }
  }
  return null;
}

/**
 * Extracts structured legal entity, contact, and registration details from an Impressum/Legal HTML page.
 */
export function extractLegalData(html, pageUrl) {
  const lines = htmlToCleanLines(html);
  const fullText = lines.join('\n');

  const { companyName, legalForm } = extractCompanyAndLegalForm(lines);
  const vatIds = extractVatIds(fullText);
  const registerMatches = fullText.match(REGISTER_REGEX) || [];
  const registerNumber = registerMatches.length > 0 ? registerMatches[0].replace(/\s+/g, ' ').trim() : null;
  const courtMatch = fullText.match(COURT_REGEX);
  const registerCourt = courtMatch ? courtMatch[0].replace(/\s+/g, ' ').trim() : null;

  const mailtoEmails = extractMailtoEmails(html);
  const emails = extractEmails(fullText, mailtoEmails);
  const phones = extractPhones(fullText);
  const managingDirectors = extractManagingDirectors(lines);
  const postalAddress = extractPostalAddress(lines);
  const { privacyPolicyUrl } = discoverLegalLinks(pageUrl, html);

  const hasMeaningfulEntity = Boolean(
    companyName || vatIds.length > 0 || registerNumber || (emails.length > 0 && postalAddress)
  );

  return {
    companyName,
    legalForm,
    vatId: vatIds[0] || null,
    vatIds,
    registerNumber,
    registerCourt,
    managingDirectors,
    emails,
    phones,
    postalAddress,
    privacyPolicyUrl,
    hasMeaningfulEntity,
  };
}
