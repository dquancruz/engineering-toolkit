---
id: RN-0001
status: confirmed
area: billing
date: 2026-12-01
owner: Jane Doe
evidence:
  - ref: self:src/fee.txt:1-4
    hash: "536e9dd94e46"
questions: []
decision:
---

# RN-0001: Late fee after 30 days

<!--
Estados: draft | confirmed | modified | discarded | disputed.
- confirmed: la regla vale hoy y tiene evidencia.
- modified: el sistema nuevo la cambia a propósito. Exige `decision: ADR-xxxx` y conserva la evidencia del comportamiento viejo.
- discarded: ya no aplica. No borres el archivo.
- disputed: hay una duda abierta; enlaza la pregunta P-xx en `questions`.
La evidencia de código se agrega con `engkit evidence add RN-0001 <raíz>:<ruta>:<líneas>`; la que no es código, con `- source: F-xx`.
No copies código aquí: la referencia y su hash bastan.
-->

## Regla

TODO: una sola regla, en lenguaje del negocio.

## Excepciones

TODO: casos en los que no aplica, o "ninguna conocida".
