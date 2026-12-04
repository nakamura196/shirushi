# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub instead:
[Report a vulnerability](https://github.com/nakamura196/shirushi/security/advisories/new)
(the "Security" tab of this repository, then "Report a vulnerability").

If you cannot use GitHub, write to Satoru Nakamura (The University of Tokyo)
at nakamura.satoru@mail.u-tokyo.ac.jp.

Please include:

- what an attacker can do, and what they need first (for example, a signed-in account)
- the steps or a request that reproduces it
- the commit or the date you tested against

We aim to reply within 7 days, and to tell you when a fix is deployed.

## Supported versions

Only the latest commit on `main` is supported. It is what runs at
<https://shirushi.ldas.jp>, which is deployed automatically from `main`.
If you run your own instance, update to the latest `main` to get fixes.

## Known limitations

These are by design and not treated as vulnerabilities:

- The browser, not the server, fetches IIIF manifests when you add images. A very large
  manifest can slow down or crash your own tab; it does not affect the server or other users.
- A project owner can add people to a project without asking them (invites are claimed at
  the person's next sign-in). Any member can leave a project from its members page.
