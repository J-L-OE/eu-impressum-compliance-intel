# EU Impressum & Compliance Intel (VIES VAT + § 5 DDG + DNS)

Fast, HTTP-only Apify Actor that discovers and parses EU & DACH corporate legal notices (*Impressum*, *Imprint*, *Mentions Légales*, *Note Legali*, *Aviso Legal*, *Colofon*), validates EU VAT IDs live against the **official European Commission VIES REST API**, calculates a **§ 5 DDG completeness score**, and checks domain **MX / SPF / DMARC / HTTPS / `llms.txt`** health.

## Why Use This Actor?

* **Built for DACH & EU B2B Workflows:** Extract verified company names, legal forms (`GmbH`, `AG`, `UG`, `GmbH & Co. KG`, `B.V.`, `S.A.S.`, `S.r.l.`), commercial register numbers (`HRB`, `HRA`, `FN`, `CHE`), register courts, managing directors, postal addresses, phone numbers, and de-obfuscated emails (`[at]` → `@`).
* **Live Official EU VIES Check:** Instantly verifies whether the extracted VAT ID (`USt-IdNr.`) is officially valid in the European Commission VIES database and returns the registered company name/address.
* **§ 5 DDG & Domain Health Audit:** Identifies missing mandatory legal-notice fields (great for web agencies, compliance monitoring, and lead qualification) plus checks DNS `MX`, `SPF`, `DMARC`, `robots.txt`, and `llms.txt`.
* **Ultra-Low Cost & Fast:** Pure HTTP + Cheerio (no slow headless browsers). You are **never charged** for unreachable sites, missing legal notices, or transient VIES outages.

## Transparent Pay-Per-Event Pricing

| Event | Price | Trigger Condition |
| :--- | :--- | :--- |
| `impressum-extracted` | **$0.004** ($4 / 1K) | Only charged when a legal notice is found and meaningful entity data is extracted |
| `vies-vat-check` | **$0.0015** | Optional add-on: only charged when VIES returns a definitive `VALID` or `INVALID` answer |
| `compliance-dns-audit` | **$0.001** | Optional add-on: § 5 DDG score + DNS (`MX`/`SPF`/`DMARC`) + `llms.txt` check |

## Example Output

```json
{
  "inputUrl": "https://www.hetzner.com",
  "domain": "hetzner.com",
  "status": "ok",
  "impressumUrl": "https://www.hetzner.com/de/legal/imprint/",
  "companyName": "Hetzner Online GmbH",
  "legalForm": "GmbH",
  "vatId": "DE812871812",
  "viesStatus": "VALID",
  "viesValid": true,
  "registerNumber": "HRB 6089",
  "registerCourt": "Amtsgericht Ansbach",
  "managingDirectors": ["Martin Hetzner", "Stephan Konvickova", "Günther Müller"],
  "emails": ["info@hetzner.com"],
  "complianceScore": 100,
  "missingDdgFields": [],
  "domainHealth": {
    "usesHttps": true,
    "hasMx": true,
    "hasSpf": true,
    "hasDmarc": true,
    "hasRobotsTxt": true,
    "hasLlmsTxt": false
  }
}
```

## Legal & Compliance Notice

This Actor only reads publicly mandated corporate disclosure pages (`Impressum` / `Legal Notice`), public DNS records, and the official European Commission VIES public REST API. It does not bypass logins, paywalls, or anti-bot challenges.
