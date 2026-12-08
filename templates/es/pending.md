---
id: PENDING
date: {{date}}
owner: {{owner_yaml}}
---

# Pendientes

Estado al {{date}}. <!-- engkit:date -->

<!--
Revisiones y preguntas abiertas, en un solo archivo. Se agregan con `engkit new pendiente`.
Cada entrada tiene ID (P-01, P-02, ... P-100), tipo (review | question), estado (open | closed) y responsable.
Todo pendiente abierto necesita responsable.
Al resolverse, la respuesta va a un ADR o al diseño vigente y la entrada se borra con `engkit pending close P-xx`:
git guarda su historia y su número no se vuelve a usar.
-->

## Entradas
