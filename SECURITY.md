# Security Policy

## Responsible use

GhostWebSurfer generates real browser traffic. Only run it against systems you own or are explicitly
authorised to test. Load testing third-party sites without permission may be illegal and can harm others.

## Supported versions

Security fixes are applied to the latest released version.

## Reporting a vulnerability

Please do **not** open a public issue for security problems. Use GitHub's private vulnerability
reporting (Security tab → "Report a vulnerability") on https://github.com/fbtravi/GhostWebSurfer, or contact the
maintainer through the address on their GitHub profile. You will get an acknowledgement within a few days.

Please include the affected version, reproduction steps and the potential impact.

## Handling secrets

Credentials passed with `--basic-auth`, `--header`, `--cookie`, `--proxy`, `INFLUX_TOKEN`, etc. are masked in the
printed configuration and in JSON/HTML reports. Prefer environment variables over CLI flags for secrets so they do not
end up in your shell history or process list.
