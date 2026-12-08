---
id: CLAUDE
date: {{date}}
owner: {{owner_yaml}}
---

# CLAUDE.md

Reglas para trabajar en este proyecto con Claude Code. Estado al {{date}}. <!-- engkit:date -->

<!--
Escribe solo lo que no se puede deducir del código y que alguien necesitará para decidir.
Enlaza en vez de duplicar: las decisiones viven en los ADR, no aquí.
Lo que una prueba automática puede verificar debe ser una prueba, no una regla en este archivo.
-->

## Reglas

- TODO: reglas que debe seguir quien trabaje en este proyecto.

## Restricciones

- TODO: lo que no se debe hacer o tocar (y por qué, con enlace a la fuente).

## Flujo de trabajo

- Una tarea que no es trivial empieza con `engkit new spec "<título>"`: se trabaja desde ese archivo y, al terminar, lo que deba quedar va a un ADR o al diseño vigente y se cierra con `engkit spec close <spec>`.
- Para ver los pendientes abiertos usa `engkit pending list`, y para la bitácora `engkit log --since 30d`: no leas esos documentos completos.
- Un pendiente resuelto se cierra con `engkit pending close <ID>` después de dejar la respuesta en un ADR o en el diseño vigente.

## Decisiones

Las decisiones de arquitectura están en [el índice de ADR]({{decisions_link}}). Antes de proponer un cambio de diseño, revisa los ADR con estado `accepted`.

## Documentos del proyecto

- [Bitácora]({{log_link}})
- [Glosario]({{glossary_link}})
- [Pendientes]({{pending_link}})
- [Diseño vigente]({{design_link}})
- [AGENTS.md]({{agents_link}}) apunta a este archivo.
