# Privacy audit

**The short version.** We audit Oddboro's own code for what it sends off your computer, and we publish what we find, open items included. Our grade is **A**. The app sends no analytics and creates no ID for you or your computer. It sends error reports only after you turn them on. When a change adds or removes something the app sends, this page changes with it.

Full audit: November 26, 2026. Rechecked: December 4, 2026.

## How we grade it

We read the source code. We don't build it or run it. Every finding points to a file in the open repository, so anyone can check it. The grades:

- **A.** Nothing that tracks you is on until you turn it on. No install or device ID. No analytics library in the app.
- **B.** Nothing that tracks you is on by default, with small caveats, such as an ID made from your hardware or background checks you can't turn off.
- **C.** A careful design held back by fixable gaps, such as tracking that starts before you can say no.
- **D.** Tracking on by default, or an off switch that leaks.
- **F.** Tracking you can't turn off, or reading other apps' sign-ins.

## What the app sends, and when

| What                                                  | When                                                       | Requires Your Approval                                      |
| ----------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------- |
| Error reports, through New Altitude's relay to Sentry | Only after you turn on error reports in Setup and sign in  | Yes                                                         |
| A check for a new version of Oddboro, to GitHub       | When the app opens, then every 4 hours                     | No. Turn it off in Setup. Installing always asks you first. |
| A check for new versions of your AI tools, to npm     | At most every 6 hours, when the office lists your AI tools | No. It names only the tool.                                 |
| The weather, from MET Norway and GeoNames             | When you turn on the weather                               | Yes                                                         |
| Google, AWS, AI providers, tool registries            | When you connect them                                      | Yes                                                         |

Your chats, prompts, files and your Odds' work go only to the services you connect, under your own accounts. The one exception is a New Altitude persona you add as an Odd: your conversations with it go to New Altitude.

## What the app never does

- It ships no analytics library.
- It creates no install, device or hardware ID.
- It never reads other tools' sign-ins: your Claude Code and Codex logins, Keychain items or browser cookies. It keeps your Odds out of them too.
- Its error reports never carry your IP address, computer name, chats, prompts, file contents or your Odds' work. Sentry works out an approximate city and country from the connection, as the [privacy policy](/privacy/) says.
- New code can't quietly add a destination. A check in the code fails the build when a network call isn't on the list of places the app may reach.

## What we're still tracking

1. **The check for new versions of your AI tools has no off switch.** It sends only the tool's name, and the privacy policy describes it.
2. **You can't inspect the error report relay.** New Altitude runs it, and its code isn't in the public repository. The privacy policy says it keeps no report, IP address or account record.

Fixed:

- **November 26, 2026.** The update check got an off switch in Setup, and the app now asks before it installs an update. The privacy policy now describes both checks.

## This website

This page covers the Oddboro app. The website counts visits two ways: PostHog, only after you click Allow, and Cloudflare, without cookies. The [privacy policy](/privacy/) has the details.

## Check it yourself

- The code: [github.com/New-Altitude/Oddboro](https://github.com/New-Altitude/Oddboro)
- Every place the app connects to: [scripts/outbound.ts](https://github.com/New-Altitude/Oddboro/blob/main/scripts/outbound.ts)
- The full audit, with file references: [docs/privacy-audit.md](https://github.com/New-Altitude/Oddboro/blob/main/docs/privacy-audit.md)

Questions or a finding we missed: privacy@oddboro.com.
