# Cómo trabajamos

Este proyecto se trabaja entre personas y agentes de código (Claude Code, Codex, Cursor). Este documento es el acuerdo del equipo; las reglas para los agentes están en [{{rules_name}}]({{rules_link}}).

## Documentos

| Qué | Dónde | Vida |
|---|---|---|
| Decisiones de arquitectura | [ADR]({{decisions_link}}) (`engkit new adr`) | Permanentes: un ADR aceptado no se edita, se reemplaza |
| Cómo es el sistema hoy | [Diseño vigente]({{design_link}}) | Se actualiza en el mismo pull request que cambia el sistema |
| El trabajo en curso | Un spec por tarea en `{{specs_dir}}/` (`engkit new spec`) | Se borra al terminar (`engkit spec close`) |
| Preguntas que afectan a todo el proyecto | [Pendientes]({{pending_link}}) (`engkit new pendiente`) | Se borran al responderse (`engkit pending close`) |
| Hechos comprobados fuera del código | [Bitácora]({{log_link}}) (`engkit new entrada`) | Permanentes: una entrada no se edita ni se borra |
| Qué hay que hacer y quién | El tracker del equipo | No se copia al repositorio: se enlaza |

Si algo no cabe en ninguno de estos lugares, no se escribe. Git guarda la historia de lo que se borra.

## El ciclo de una tarea

1. **Planear.** Una tarea que no es trivial empieza con un spec (skill `task-plan` o `engkit new spec`). Una tarea pequeña no necesita spec.
2. **Revisar el plan.** Una persona revisa el spec antes de implementar. Si el cambio es grande, el spec va primero en su propio pull request.
3. **Implementar** en una sesión nueva que lea solo el spec, en pasos pequeños, con un commit por paso.
4. **Verificar** con pruebas y `engkit check`. Lo que no se puede verificar no está terminado.
5. **Cerrar** (skill `task-done`): lo que deba quedar va a un ADR, al diseño, a pendientes o a la bitácora, y el spec se borra.

## Pull requests

- Quien abre el pull request responde por todo su código, lo haya escrito una persona o un agente.
- La descripción separa lo que hizo el agente de lo que se verificó y cómo (ver la plantilla).
- Los cambios a ADR, a {{rules_name}} y a la configuración de los agentes necesitan la aprobación de quien figura en `.github/CODEOWNERS`.
- La CI ejecuta `engkit check --strict` y las pruebas.

## Configuración compartida y personal

- Compartida (en git, se cambia por pull request): {{rules_name}}, `CLAUDE.md`, `.claude/settings.json`, `.agents/`, `.engkit.json`.
- Personal (fuera de git): `CLAUDE.local.md`, `.claude/settings.local.json`, `.engkit.local.json`.

## Contexto y tokens

- Una sesión por tarea; el plan vive en el spec, no en el chat.
- Consulta con el CLI en vez de leer documentos completos: `engkit pending list`, `engkit log --since 30d`, `engkit spec list`.
- Lo que una prueba puede verificar es una prueba, no una regla en {{rules_name}}.
