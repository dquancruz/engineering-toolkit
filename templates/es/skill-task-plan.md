---
name: task-plan
description: Planea una tarea que no es trivial antes de tocar el código. Reúne el contexto con engkit, explora sin editar y escribe un spec de una página con engkit new spec. Úsala al empezar una tarea, una feature o un arreglo que toque varios archivos.
---

# Planear una tarea

No edites código en esta skill: el resultado es un spec revisado.

1. **Contexto, sin leer documentos completos.** Ejecuta `engkit pending list` y `engkit log --since 30d`. Revisa el índice de ADR (`docs/DECISIONES.md` o `docs/DECISIONS.md`) y abre solo los ADR que toquen la tarea.
2. **Explora.** Lee el código que cambia y sus pruebas. Si hay que buscar en muchos archivos, usa un subagente de solo lectura para no llenar este contexto.
3. **Escribe el spec.** `engkit new spec "<título>" --ticket <ticket>` y llena, en una página:
   - **Objetivo** y **alcance** (qué queda fuera).
   - **Plan** en pasos pequeños; cada uno deja el proyecto funcionando y se verifica solo.
   - **Verificación**: los comandos o pruebas concretos que demuestran que está terminado.
   - **Preguntas abiertas**: lo que no puedes decidir tú. Las que afectan a todo el proyecto van con `engkit new pendiente`.
4. **Para y pide revisión.** Muestra el spec y espera el visto bueno antes de implementar. En equipo, si el cambio es grande, el spec va primero en su propio pull request.

Después se implementa en una sesión nueva que lea solo el spec, paso por paso, con un commit por paso. Al terminar, usa la skill `task-done`.
