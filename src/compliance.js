import dns from 'node:dns/promises';

const CORPORATE_FORMS = /(GmbH|UG|AG|SE|KGaA|KG|OHG|PartG|B\.V\.|N\.V\.|S\.A\.S|S\.A\.R\.L|S\.r\.l|Ltd|Limited|Inc|LLC)/i;

/**
 * Computes a § 5 DDG (German Digital Services Act) / EU E-Commerce completeness score (0-100).
 */
export function computeDdgComplianceScore(extracted, hasPrivacyLink) {
  const checks = [
    { key: 'companyName', weight: 20, ok: Boolean(extracted.companyName) },
    { key: 'postalAddress', weight: 20, ok: Boolean(extracted.postalAddress) },
    { key: 'email', weight: 20, ok: Array.isArray(extracted.emails) && extracted.emails.length > 0 },
    { key: 'fastContactPhone', weight: 10, ok: Array.isArray(extracted.phones) && extracted.phones.length > 0 },
    {
      key: 'registerNumber',
      weight: 10,
      // Sole proprietors without HRB are not penalized if no corporate legal form was detected
      ok: Boolean(extracted.registerNumber) || !CORPORATE_FORMS.test(extracted.legalForm || ''),
    },
    { key: 'vatId', weight: 10, ok: Boolean(extracted.vatId) },
    { key: 'privacyPolicy', weight: 10, ok: Boolean(hasPrivacyLink || extracted.privacyPolicyUrl) },
  ];

  let score = 0;
  const missingFields = [];
  for (const c of checks) {
    if (c.ok) {
      score += c.weight;
    } else {
      missingFields.push(c.key);
    }
  }

  return {
    complianceScore: score,
    missingFields,
  };
}

async function checkTextEndpoint(url, timeoutMs) {
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'User-Agent': 'eu-impressum-compliance-intel/1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return false;
    const ct = res.headers.get('content-type') || '';
    const body = await res.text();
    // Avoid false positives from HTML soft-404 pages
    if (ct.includes('text/html') && /<html/i.test(body)) return false;
    return body.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * Audits public DNS email security records (MX, SPF, DMARC) and AI/crawler readiness (robots.txt, llms.txt).
 */
export async function auditDomainHealth(origin, domain, timeoutMs = 8000) {
  let hasMx = false;
  let hasSpf = false;
  let hasDmarc = false;

  const dnsPromises = [
    dns.resolveMx(domain)
      .then((records) => {
        hasMx = Array.isArray(records) && records.length > 0;
      })
      .catch(() => {}),
    dns.resolveTxt(domain)
      .then((records) => {
        const flat = records.map((r) => r.join(''));
        hasSpf = flat.some((txt) => /v=spf1/i.test(txt));
      })
      .catch(() => {}),
    dns.resolveTxt(`_dmarc.${domain}`)
      .then((records) => {
        const flat = records.map((r) => r.join(''));
        hasDmarc = flat.some((txt) => /v=DMARC1/i.test(txt));
      })
      .catch(() => {}),
  ];

  const [hasRobotsTxt, hasLlmsTxt] = await Promise.all([
    checkTextEndpoint(`${origin}/robots.txt`, timeoutMs),
    checkTextEndpoint(`${origin}/llms.txt`, timeoutMs),
    ...dnsPromises,
  ]);

  return {
    usesHttps: origin.startsWith('https://'),
    hasMx,
    hasSpf,
    hasDmarc,
    hasRobotsTxt,
    hasLlmsTxt,
  };
}
