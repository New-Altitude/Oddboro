# Privacy and telemetry audit

**Built.** What Oddboro sends off the owner's computer, graded A to F, with
the method, the findings and what is still open. The public page at
oddboro.com/privacy/audit/ (`apps/site/src/content/info/privacy-audit.md`)
says the same in plain words. Change both when a change adds or removes an
outbound call, an ID or a report field.

- **Grade:** A (off until the owner says yes)
- **Full audit:** `0a8b55ec`, November 26, 2026
- **Rechecked:** `d9551d37`, December 4, 2026, after the update consent change (#370)

## Method

Read the source only. Nothing is built, installed or run, and no real file in
anyone's home folder is read. Every finding names the file that shows it.
Where the code sends to a server whose code is not in this repo, say so and
do not guess what that server does.

### Questions

1. What telemetry, analytics, crash reporting, tracing or log upload is on by default, per surface: desktop shell, office server, office page, website?
2. What switches, settings, flags and environment variables turn each one off, and does each stop every send?
3. Is `DO_NOT_TRACK` read, and what does it stop?
4. What still runs, is created or is sent after the owner says no?
5. Is any install, device, machine or hardware ID created, and how is it hashed?
6. Does the app read other tools' sign-ins or home files (`~/.claude.json`, `~/.codex/auth.json`, keychains, `gh auth`, browser cookies), and for what?
7. Every outbound address: reports, updates, catalogs, version checks.
8. Exactly which fields each report carries.
9. How the IP address and location are handled.
10. Are custom model names sent as written?
11. Does the privacy policy, README or Setup text say anything the code contradicts?
12. Search for PostHog, Sentry, Segment, Mixpanel, Amplitude, Statsig, Clearcut, OpenTelemetry exporters, Axiom, Datadog, Bugsnag, Rollbar, Plausible, gtag, machine-id, `IOPlatformUUID` and `MachineGuid`, and confirm what is absent.

### Grades

- **A.** No product telemetry, analytics or crash SDK active, or every one of them off until the user turns it on, with no install ID and no third-party analytics SDK. Ordinary fetches that are not telemetry, and stale docs, do not cost a full grade.
- **B.** Nothing default-on leaves the app, with small caveats: an ID made from the hardware at start, or catalog, update or widget polling with no switch.
- **C.** A careful core held back by fixable things: default-on flags, start-up fetches with no switch, `DO_NOT_TRACK` ignored, beacons before the opt-out applies, or docs the code contradicts.
- **D.** Telemetry on by default or an opt-out that leaks: no switch in the app, IDs made while off, unsalted hashes shared across providers, no IP suppression, model names sent as written.
- **F.** Tracking that cannot be turned off, opt-outs that do nothing, uploads of prompts or code that ignore the opt-out, reading other tools' tokens or cookies, or a "no telemetry" claim the code contradicts.

## Findings

### 1. Default state and opt-out

**Default: off.**

- Office server: Sentry starts only when a report address exists (`apps/office/src/instrumentation.server.ts`). Every send goes through `gated()` in `apps/office/src/lib/server/diagnostics.ts`, which reads `OFFICE_DIAGNOSTICS` on each send. No answer means nothing is sent.
- The packaged app also needs a New Altitude sign-in. Signed out, `reportToken()` returns nothing and the send is dropped.
- Office page: the browser SDK tunnels to the office (`apps/office/src/lib/diagnostics.ts`), never to the internet, and the office applies the same gate (`apps/office/src/routes/api/diagnostics/envelope/+server.ts`).
- Desktop shell: `apps/desktop/src-tauri/src/diagnostics.rs` reads the same `OFFICE_DIAGNOSTICS=yes`.
- Built from source: sends nothing unless the owner names their own Sentry address.

**Opt-out:** one Setup switch, read on the next send with no restart. Signing out also stops reports.

**`DO_NOT_TRACK`:** the app does not read it, because nothing is on to stop. The website honours both Do Not Track and Global Privacy Control (`apps/site/src/lib/analytics.svelte.ts`).

**Not behind the reports switch (ordinary fetches, not telemetry):**

1. Update check: GitHub, as the app opens and every 4 hours (`apps/desktop/src-tauri/src/update.rs`). Setup's "Check for updates on its own" turns it off (`OFFICE_UPDATE_CHECKS=off`). A ready update waits for the owner's Install now, Install tonight or Wait.
2. AI tool version check: `registry.npmjs.org/<package>/latest` for Claude Code, Codex and Gemini CLI, at most every 6 hours, when the office lists the AI tools (`apps/office/src/lib/server/versions.ts`). It sends the package name only. It has no switch.

### 2. Other tools' sign-ins and home files

- None read for telemetry. No `~/.claude/.credentials.json`, `~/.codex/auth.json`, Claude Code Keychain item, `gh auth` or browser cookies.
- Each AI tool runs in a home folder the office owns (`apps/office/src/lib/server/codex.ts`).
- `packages/ledger/src/office-folders.ts` lists `~/.ssh`, `~/.aws`, `~/.claude`, `~/.codex`, keychains and browser profiles as a deny list that keeps Odds out, not a read list.
- Secrets live in the system's secret store under Oddboro's own service name (`packages/ledger/src/secrets.ts`).

### 3. IDs and hashing

- None. No install, device or machine ID, `IOPlatformUUID`, `MachineGuid` or MAC address is created or sent.
- `randomUUID()` names runs, chat turns, sign-in states and sessions only.
- `os.hostname()` and `networkInterfaces()` in `apps/office/src/lib/server/sandbox.ts` keep an Odd's commands off this computer's own addresses. They are never sent.
- Sentry's process and browser sessions are dropped, so the SDK keeps no session ID.

### 4. Outbound addresses

Every call is listed in `scripts/outbound.ts`, and `scripts/check-outbound.ts` fails the lint when a file's calls differ from its entry.

| Address                                                                | When                                         | Owner's yes                                         |
| ---------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------- |
| New Altitude's relay, then Sentry                                      | Error and trace reports                      | Yes: reports on and signed in                       |
| `github.com/New-Altitude/Oddboro/releases/latest/download/latest.json` | App opens, then every 4 hours                | Setup switch, on by default; installing always asks |
| `registry.npmjs.org`                                                   | AI tool versions, at most every 6 hours      | No switch                                           |
| `api.met.no`, `download.geonames.org`                                  | Weather                                      | Yes                                                 |
| GitHub releases (search model, Caddy)                                  | Owner clicks Download or sets up the address | Yes                                                 |
| Google, AWS, the MCP Registry, hosted connectors, the persona door     | Owner connects or adds them                  | Yes                                                 |
| oddboro.com `/ingest`, then PostHog's US cloud                         | Website only, after Allow                    | Yes (visitor)                                       |
| `static.cloudflareinsights.com`                                        | Website only, every visit, no cookies        | No                                                  |

### 5. What a report carries (when on)

- Errors, and about 1 in 10 traces.
- Removed: IP address, computer name, cookies, headers, bodies, query strings, breadcrumbs, console output, local variables, linked error causes, outgoing addresses (a request is named by its method only), and folders under home other than Oddboro's own (`DATA_COLLECTION` and `scrubEvent` in `apps/office/src/lib/diagnostics.ts`).
- Error messages only in fixed shapes: the engine's template, a system error code, a Postgres code with table and column names, or text Oddboro wrote.
- Span containers send `infer_ip: 'never'`.
- No chats, prompts, Odd work, file contents or model names.

**IP and location:** Sentry keeps a city and country worked out from the connection, as the privacy policy says. The website's Worker passes the visitor's IP to PostHog for the country, for visitors who clicked Allow only (`apps/site/worker.ts`).

### 6. Docs against code

No contradictions. The privacy policy matches the report gate, the sign-in rule, the scrub list, the update check and its switch, and the AI tool version check.

### 7. Negative checks

The search in question 12 finds Sentry (office server, office page through the office, desktop shell, all gated as above) and PostHog (website only, after Allow). Nothing else.

## Open

1. **The AI tool version check has no switch.** It names only the tool, and the policy describes it.
2. **The report relay is not in this repo.** New Altitude runs it, so what it keeps cannot be checked here. The privacy policy says it keeps no report, IP address or account record.

## Closed

- **November 26, 2026 (#370).** The update check got a Setup switch, and the app asks before it installs. The privacy policy now describes the update check and the AI tool version check.
