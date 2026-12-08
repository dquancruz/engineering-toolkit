---
id: {{id}}
owner: {{owner_yaml}}
date: {{date}}
ticket: {{ticket_yaml}}
---

# {{title}}

<!--
Documento temporal: guía una tarea mientras dura y se borra al terminar con `engkit spec close {{slug}}`.
Escríbelo corto (una página): quien lo ejecute, persona o agente, empieza una sesión nueva leyendo solo esto.
No copies el ticket: enlázalo. No repitas los ADR: enlázalos.
-->

## Objetivo

TODO: qué cambia, para quién y por qué, en dos o tres frases.

## Alcance

- Incluye: TODO
- Fuera de alcance: TODO

## Plan

<!-- Pasos pequeños; cada uno deja el proyecto funcionando y se puede verificar solo. -->

1. TODO

## Verificación

<!-- Cómo se demuestra que está terminado: pruebas, comandos o criterios que alguien pueda observar. -->

- [ ] TODO

## Preguntas abiertas

<!-- Marca cada una al resolverla y escribe la respuesta. Si afecta a todo el proyecto, pásala a `engkit new pendiente`. -->

- [ ] TODO

## Al cerrar

<!-- Lo que debe sobrevivir al spec. `engkit spec close` no lo borra mientras quede una casilla sin marcar. -->

- [ ] Las decisiones nuevas están en un ADR (`engkit new adr`).
- [ ] Los cambios de componentes o límites están en el diseño vigente.
- [ ] Las preguntas que siguen abiertas están en pendientes (`engkit new pendiente`).
