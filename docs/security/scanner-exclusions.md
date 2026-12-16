# Scanner exclusions

The scanners inspect the complete Git history. These exclusions are narrow and documented:

- Gitleaks fingerprints suppress five reviewed historical matches: four are the same public Firebase Web App API key repeated in browser configuration and its build helper; one is a fixed UUID used as a fake Carbon lease token in a unit test. A new occurrence has a different fingerprint and remains detectable.
- TruffleHog skips only five unit-test files that contain deliberate dummy URLs (including fake user/password pairs) and three Firebase client-configuration files containing the public Firebase Web API key. Gitleaks continues to scan every one of these paths, and TruffleHog continues to scan all other files and all other Git history.
- No live private key, service-account JSON, payment secret, bot token, or verified credential was found in these results.

Revisit these exceptions whenever the fixtures or Firebase client configuration change. Never add a fingerprint or path exclusion for an unverified finding until its value and use have been reviewed.
