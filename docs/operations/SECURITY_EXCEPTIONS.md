# Dependency security exceptions

The production dependency audit requires a successful report with zero findings.

## Removed React Router exception

React Router `7.18.8` fixes the RSC advisory covered by the former
browser-only exception and includes fixes for later advisories.
[GHSA-qwww-vcr4-c8h2](https://github.com/advisories/GHSA-qwww-vcr4-c8h2)

## Removed DOMPurify exception

On 2026-10-12, the transitive DOMPurify override was updated from `3.4.12`
to `3.4.16`, fixing both `GHSA-55q2-fjhq-7xh7` and
`GHSA-6688-9rhm-gjv2`. The former DOMPurify/jsPDF exception and its exact
version check have been removed. New DOMPurify findings fail the audit.

The same update raises Axios from `1.18.1` to `1.20.0`, resolving its reported
production advisories. No Axios exception is granted. Audit execution errors
also fail the build; they are never treated as accepted advisories.
