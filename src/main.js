import { Actor, log } from 'apify';
import {
  FALLBACK_IMPRESSUM_PATHS,
  discoverLegalLinks,
  extractLegalData,
  normalizeUrl,
} from './extractor.js';
import { validateEuVat } from './vies.js';
import { auditDomainHealth, computeDdgComplianceScore } from './compliance.js';

const USER_AGENT =
  'Mozilla/5.0 (compatible; EUImpressumComplianceIntel/1.0; +https://apify.com)';

async function fetchHtml(url, timeoutMs) {
  const res = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8,fr;q=0.7',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
    throw new Error(`Non-HTML content-type (${contentType}) for ${url}`);
  }
  return {
    finalUrl: res.url,
    html: await res.text(),
  };
}

async function safeCharge(eventName, count = 1) {
  try {
    const result = await Actor.charge({ eventName, count });
    return Boolean(result?.eventChargeLimitReached);
  } catch (err) {
    // Graceful no-op when running locally without Pay-Per-Event pricing configured
    log.debug(`Charge skipped (${eventName}): ${err.message}`);
    return false;
  }
}

async function processSingleTarget(rawUrl, options) {
  const { enableViesValidation, enableComplianceAudit, timeoutMs } = options;
  const parsed = normalizeUrl(rawUrl);

  if (!parsed) {
    return {
      inputUrl: rawUrl,
      domain: null,
      status: 'invalid_url',
      error: 'Invalid HTTP/HTTPS URL',
    };
  }

  let impressumUrl = null;
  let impressumHtml = null;
  let homepagePrivacyUrl = null;

  try {
    const firstFetch = await fetchHtml(parsed.inputUrl, timeoutMs);

    if (parsed.isLikelyDirectImpressum) {
      impressumUrl = firstFetch.finalUrl;
      impressumHtml = firstFetch.html;
    } else {
      const discovered = discoverLegalLinks(firstFetch.finalUrl, firstFetch.html);
      homepagePrivacyUrl = discovered.privacyPolicyUrl;

      if (discovered.impressumUrl) {
        impressumUrl = discovered.impressumUrl;
        const impFetch = await fetchHtml(impressumUrl, timeoutMs);
        impressumUrl = impFetch.finalUrl;
        impressumHtml = impFetch.html;
      } else {
        // Probe standard EU/DACH paths sequentially until one succeeds
        for (const path of FALLBACK_IMPRESSUM_PATHS) {
          const candidate = `${parsed.origin}${path}`;
          try {
            const probe = await fetchHtml(candidate, Math.min(timeoutMs, 8000));
            const probeExtracted = extractLegalData(probe.html, probe.finalUrl);
            if (probeExtracted.hasMeaningfulEntity) {
              impressumUrl = probe.finalUrl;
              impressumHtml = probe.html;
              break;
            }
          } catch {
            // Try next fallback path
          }
        }
      }
    }

    if (!impressumHtml) {
      return {
        inputUrl: parsed.inputUrl,
        domain: parsed.domain,
        status: 'impressum_not_found',
        impressumUrl: null,
        privacyPolicyUrl: homepagePrivacyUrl,
      };
    }

    const extracted = extractLegalData(impressumHtml, impressumUrl);
    if (!extracted.hasMeaningfulEntity) {
      return {
        inputUrl: parsed.inputUrl,
        domain: parsed.domain,
        status: 'no_entity_data',
        impressumUrl,
        privacyPolicyUrl: extracted.privacyPolicyUrl || homepagePrivacyUrl,
      };
    }

    const privacyUrl = extracted.privacyPolicyUrl || homepagePrivacyUrl;
    const viesPromise =
      enableViesValidation && extracted.vatId
        ? validateEuVat(extracted.vatId, Math.min(timeoutMs, 10000))
        : Promise.resolve({
            viesStatus: 'SKIPPED',
            viesValid: null,
            viesCompanyName: null,
            viesAddress: null,
            viesError: null,
          });

    const auditPromise = enableComplianceAudit
      ? auditDomainHealth(parsed.origin, parsed.domain, Math.min(timeoutMs, 8000))
      : Promise.resolve(null);

    const [vies, domainHealth] = await Promise.all([viesPromise, auditPromise]);
    const ddgScore = enableComplianceAudit
      ? computeDdgComplianceScore(extracted, Boolean(privacyUrl))
      : { complianceScore: null, missingFields: [] };

    return {
      inputUrl: parsed.inputUrl,
      domain: parsed.domain,
      status: 'ok',
      impressumUrl,
      privacyPolicyUrl: privacyUrl,
      companyName: extracted.companyName,
      legalForm: extracted.legalForm,
      vatId: extracted.vatId,
      vatIds: extracted.vatIds,
      viesStatus: vies.viesStatus,
      viesValid: vies.viesValid,
      viesCompanyName: vies.viesCompanyName,
      viesAddress: vies.viesAddress,
      viesError: vies.viesError,
      registerNumber: extracted.registerNumber,
      registerCourt: extracted.registerCourt,
      managingDirectors: extracted.managingDirectors,
      emails: extracted.emails,
      phones: extracted.phones,
      postalAddress: extracted.postalAddress,
      complianceScore: ddgScore.complianceScore,
      missingDdgFields: ddgScore.missingFields,
      domainHealth,
      scrapedAt: new Date().toISOString(),
    };
  } catch (err) {
    return {
      inputUrl: parsed.inputUrl,
      domain: parsed.domain,
      status: 'fetch_error',
      error: err?.message || 'Failed to fetch website',
    };
  }
}

async function runWithConcurrency(items, limit, worker) {
  let index = 0;
  let stopRequested = false;

  async function next() {
    while (!stopRequested && index < items.length) {
      const currentIndex = index++;
      const shouldStop = await worker(items[currentIndex]);
      if (shouldStop) {
        stopRequested = true;
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(workers);
}

await Actor.init();

const input = (await Actor.getInput()) ?? {};
const urls = Array.isArray(input.urls) ? input.urls : [];
const enableViesValidation = input.enableViesValidation !== false;
const enableComplianceAudit = input.enableComplianceAudit !== false;
const maxConcurrency = Math.max(1, Math.min(20, Number(input.maxConcurrency) || 5));
const timeoutMs = Math.max(5000, Math.min(45000, (Number(input.requestTimeoutSecs) || 15) * 1000));

if (urls.length === 0) {
  log.warning('No URLs provided in input.urls — exiting cleanly.');
  await Actor.exit();
}

log.info(`Starting EU Impressum & Compliance Intel for ${urls.length} URL(s)...`);

await runWithConcurrency(urls, maxConcurrency, async (rawUrl) => {
  const result = await processSingleTarget(rawUrl, {
    enableViesValidation,
    enableComplianceAudit,
    timeoutMs,
  });

  await Actor.pushData(result);

  if (result.status === 'ok') {
    if (await safeCharge('impressum-extracted', 1)) return true;

    if (
      enableViesValidation &&
      (result.viesStatus === 'VALID' || result.viesStatus === 'INVALID')
    ) {
      if (await safeCharge('vies-vat-check', 1)) return true;
    }

    if (enableComplianceAudit && result.domainHealth) {
      if (await safeCharge('compliance-dns-audit', 1)) return true;
    }
  }

  return false;
});

log.info('Run completed.');
await Actor.exit();
