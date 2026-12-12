const EU_VIES_COUNTRY_CODES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'EL', 'ES',
  'FI', 'FR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT',
  'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK', 'XI',
]);

/**
 * Validates an EU VAT ID live against the official European Commission VIES REST API.
 * Never throws; returns structured status ('VALID' | 'INVALID' | 'UNAVAILABLE' | 'UNSUPPORTED' | 'SKIPPED').
 */
export async function validateEuVat(vatId, timeoutMs = 10000) {
  if (!vatId) {
    return {
      viesStatus: 'SKIPPED',
      viesValid: null,
      viesCompanyName: null,
      viesAddress: null,
      viesError: null,
    };
  }

  const normalized = String(vatId).replace(/[\s.-]/g, '').toUpperCase();
  const countryCode = normalized.slice(0, 2);
  const vatNumber = normalized.slice(2);

  if (!EU_VIES_COUNTRY_CODES.has(countryCode) || vatNumber.length < 4) {
    return {
      viesStatus: 'UNSUPPORTED',
      viesValid: null,
      viesCompanyName: null,
      viesAddress: null,
      viesError: `Country prefix ${countryCode} is outside EU VIES scope`,
    };
  }

  const endpoint = `https://ec.europa.eu/taxation_customs/vies/rest-api/ms/${countryCode}/vat/${encodeURIComponent(vatNumber)}`;

  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'eu-impressum-compliance-intel/1.0',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      return {
        viesStatus: 'UNAVAILABLE',
        viesValid: null,
        viesCompanyName: null,
        viesAddress: null,
        viesError: `HTTP ${res.status}`,
      };
    }

    const data = await res.json();
    if (data.userError === 'VALID' || data.isValid === true) {
      return {
        viesStatus: 'VALID',
        viesValid: true,
        viesCompanyName: data.name && data.name !== '---' ? data.name.trim() : null,
        viesAddress: data.address && data.address !== '---' ? data.address.replace(/\s+/g, ' ').trim() : null,
        viesError: null,
      };
    }

    if (data.userError === 'INVALID' || data.isValid === false) {
      // Check if VIES reported transient member-state unavailability instead of true invalidity
      const err = String(data.userError || '');
      if (err.includes('UNAVAILABLE') || err.includes('TIMEOUT') || err.includes('BUSY')) {
        return {
          viesStatus: 'UNAVAILABLE',
          viesValid: null,
          viesCompanyName: null,
          viesAddress: null,
          viesError: err,
        };
      }
      return {
        viesStatus: 'INVALID',
        viesValid: false,
        viesCompanyName: null,
        viesAddress: null,
        viesError: err || 'INVALID',
      };
    }

    return {
      viesStatus: 'UNAVAILABLE',
      viesValid: null,
      viesCompanyName: null,
      viesAddress: null,
      viesError: data.userError || 'UNKNOWN_VIES_RESPONSE',
    };
  } catch (err) {
    return {
      viesStatus: 'UNAVAILABLE',
      viesValid: null,
      viesCompanyName: null,
      viesAddress: null,
      viesError: err?.message || 'VIES request failed',
    };
  }
}
