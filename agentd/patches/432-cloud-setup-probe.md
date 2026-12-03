# 432 Cloud Workers setup on the newest Engine

Engine v0.1.31-rc1 wraps `cloud setup`'s usage over two lines, so the app missed `--key-file` and
told a new machine on the bundled Engine to upgrade. The probe now reads the wrapped form. Upgrade
copy shows only for an Engine that refuses `help cloud` as an unknown command, as every Engine
before `cloud setup` (v0.1.15) does. A probe that times out or crashes asks for Retry and is not
kept, and a configured account keeps its balance and routing meanwhile. An Engine that answers
without the setup form is pointed to `libraos-core cloud setup` in a terminal.

- `apps/web/src/i18n/translations/*.json` — the terminal setup text in every language.
