---
name: task-done
description: Cierra una tarea que tiene spec. Verifica, pasa lo que debe quedar a ADR, diseño, pendientes o bitácora, corre engkit check y borra el spec con engkit spec close. Úsala cuando la implementación de un spec está lista.
---

# Cerrar una tarea

1. **Verifica.** Ejecuta cada punto de la sección Verificación del spec. Marca una casilla solo cuando lo comprobaste; si algo falla, arréglalo o dilo, no lo marques.
2. **Pasa lo que debe quedar** (la sección "Al cerrar" del spec):
   - Una decisión de arquitectura nueva → `engkit new adr "<título>"` (un ADR aceptado no se edita: se reemplaza con `--supersedes`).
   - Un cambio de componentes o límites → actualiza el diseño vigente.
   - Una pregunta que sigue abierta y afecta a todo el proyecto → `engkit new pendiente "<título>"`.
   - Un pendiente que esta tarea respondió → deja la respuesta en el ADR o el diseño y ciérralo con `engkit pending close <ID>`.
   - Un hecho comprobado fuera del código (un límite de un proveedor, un acuerdo) → `engkit new entrada "<título>"`. Lo que ya dice el commit no va en la bitácora.
3. **Comprueba los documentos.** `engkit check` sin errores.
4. **Borra el spec.** `engkit spec close <spec>`. No uses `--force` sin que una persona lo apruebe.
5. **Resume para el pull request**, separado: qué hizo el agente, qué se verificó y cómo, y qué queda sin verificar.
