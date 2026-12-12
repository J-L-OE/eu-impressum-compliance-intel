import assert from 'node:assert/strict';
import { discoverLegalLinks, extractLegalData, normalizeUrl } from '../src/extractor.js';
import { computeDdgComplianceScore, auditDomainHealth } from '../src/compliance.js';
import { validateEuVat } from '../src/vies.js';

function runUnitTests() {
  console.log('--- Running Unit Tests ---');

  // 1. URL normalization
  const norm = normalizeUrl('www.example-firma.de');
  assert.equal(norm.domain, 'example-firma.de');
  assert.equal(norm.origin, 'https://www.example-firma.de');
  assert.equal(normalizeUrl('javascript:alert(1)'), null);

  // 2. Multi-language Impressum link discovery
  const homeHtml = `
    <html><body>
      <footer>
        <a href="https://twitter.com/example">Twitter</a>
        <a href="/datenschutz">Datenschutzerklärung</a>
        <a href="/rechtliches/impressum">Impressum</a>
      </footer>
    </body></html>
  `;
  const links = discoverLegalLinks('https://example-firma.de/', homeHtml);
  assert.equal(links.impressumUrl, 'https://example-firma.de/rechtliches/impressum');
  assert.equal(links.privacyPolicyUrl, 'https://example-firma.de/datenschutz');

  // 3. German GmbH Impressum extraction + de-obfuscation
  const deImpressumHtml = `
    <html><body>
      <h1>Impressum</h1>
      <p>Angaben gemäß § 5 DDG</p>
      <p>MusterTech Solutions GmbH</p>
      <p>Maximilianstraße 12<br>80539 München</p>
      <p>Vertreten durch: Geschäftsführer: Max Mustermann, Erika Musterfrau</p>
      <p>Kontakt: Tel: +49 89 12345678 | E-Mail: kontakt [at] mustertech.de</p>
      <p>Registergericht: Amtsgericht München, HRB 245678</p>
      <p>USt-IdNr.: DE 123456789</p>
      <a href="/datenschutz">Datenschutz</a>
    </body></html>
  `;
  const extracted = extractLegalData(deImpressumHtml, 'https://example-firma.de/impressum');
  assert.equal(extracted.companyName, 'MusterTech Solutions GmbH');
  assert.equal(extracted.legalForm, 'GmbH');
  assert.equal(extracted.vatId, 'DE123456789');
  assert.equal(extracted.registerNumber, 'HRB 245678');
  assert.ok(extracted.registerCourt.includes('München'));
  assert.deepEqual(extracted.emails, ['kontakt@mustertech.de']);
  assert.ok(extracted.phones.length >= 1);
  assert.ok(extracted.managingDirectors.includes('Max Mustermann'));
  assert.ok(extracted.postalAddress.includes('80539 München'));
  assert.equal(extracted.hasMeaningfulEntity, true);

  const scoreFull = computeDdgComplianceScore(extracted, true);
  assert.equal(scoreFull.complianceScore, 100);
  assert.deepEqual(scoreFull.missingFields, []);

  // 4. Incomplete Impressum compliance scoring
  const incompleteHtml = `<html><body><p>Alpha Studio GmbH</p><p>info@alpha.de</p></body></html>`;
  const incomplete = extractLegalData(incompleteHtml, 'https://alpha.de/impressum');
  const scorePartial = computeDdgComplianceScore(incomplete, false);
  assert.equal(scorePartial.complianceScore, 40);
  assert.ok(scorePartial.missingFields.includes('postalAddress'));
  assert.ok(scorePartial.missingFields.includes('vatId'));
  assert.ok(scorePartial.missingFields.includes('registerNumber'));

  // 5. French Mentions Légales
  const frHtml = `
    <html><body>
      <h2>Mentions légales</h2>
      <p>Éditeur : Lumière Cloud S.A.S.</p>
      <p>10 Rue de Rivoli, 75004 Paris</p>
      <p>Numéro de TVA : FR 40 303265045</p>
      <p>Email: bonjour@lumiere-cloud.fr</p>
    </body></html>
  `;
  const frExtracted = extractLegalData(frHtml, 'https://lumiere-cloud.fr/mentions-legales');
  assert.equal(frExtracted.legalForm, 'S.A.S.');
  assert.equal(frExtracted.vatId, 'FR40303265045');
  assert.deepEqual(frExtracted.emails, ['bonjour@lumiere-cloud.fr']);

  console.log('Unit tests passed!');
}

async function runLiveIntegrationTests() {
  console.log('\n--- Running Live Integration Tests (Public Sites + VIES + DNS) ---');

  const targets = ['https://www.hetzner.com', 'https://www.heise.de'];
  for (const target of targets) {
    const parsed = normalizeUrl(target);
    const homeRes = await fetch(parsed.inputUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EUImpressumComplianceIntel/1.0)' },
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(homeRes.ok, true, `Expected HTTP 200 for ${target}, got ${homeRes.status}`);
    const homeHtml = await homeRes.text();

    const links = discoverLegalLinks(homeRes.url, homeHtml);
    assert.ok(links.impressumUrl, `Expected Impressum URL on ${target}`);

    const impRes = await fetch(links.impressumUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; EUImpressumComplianceIntel/1.0)' },
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(impRes.ok, true, `Expected HTTP 200 for ${links.impressumUrl}`);
    const impHtml = await impRes.text();

    const extracted = extractLegalData(impHtml, impRes.url);
    assert.equal(extracted.hasMeaningfulEntity, true, `Expected meaningful entity on ${target}`);
    assert.ok(extracted.companyName, `Expected companyName on ${target}`);
    assert.ok(extracted.vatId, `Expected vatId on ${target}`);

    const [vies, health] = await Promise.all([
      validateEuVat(extracted.vatId, 10000),
      auditDomainHealth(parsed.origin, parsed.domain, 8000),
    ]);
    const ddg = computeDdgComplianceScore(extracted, Boolean(links.privacyPolicyUrl || extracted.privacyPolicyUrl));

    assert.ok(['VALID', 'INVALID', 'UNAVAILABLE'].includes(vies.viesStatus));
    assert.equal(health.usesHttps, true);
    assert.equal(health.hasMx, true);
    assert.ok(ddg.complianceScore >= 60, `Expected complianceScore >= 60 for ${target}, got ${ddg.complianceScore}`);

    console.log(
      JSON.stringify(
        {
          domain: parsed.domain,
          impressumUrl: impRes.url,
          companyName: extracted.companyName,
          vatId: extracted.vatId,
          viesStatus: vies.viesStatus,
          registerNumber: extracted.registerNumber,
          emails: extracted.emails,
          complianceScore: ddg.complianceScore,
          missingDdgFields: ddg.missingFields,
          domainHealth: health,
        },
        null,
        2
      )
    );
  }
  console.log('\nLive integration tests passed!');
}

runUnitTests();
await runLiveIntegrationTests();
