---
name: review-rubric
description: Revisa un cambio con cinco preguntas (coherencia, escala, reutilización, seguridad, pruebas) sin editarlo. Úsala para revisar un branch o un pull request.
---

# Rúbrica de revisión

Lee el diff completo antes de escribir. No edites archivos.

1. **Coherencia:** ¿hace lo que dice su descripción, y solo eso? ¿Otra persona puede seguirlo?
2. **Escala y rendimiento:** ¿qué crece con los datos o el tráfico (consultas en bucles, listas sin límite, falta de timeouts)?
3. **Reutilización:** busca antes en el repositorio. ¿Ya existe una función o un módulo que haga esto?
4. **Seguridad:** ¿se valida la entrada, se comprueba el acceso por recurso, quedan secretos y datos personales fuera del código y los logs?
5. **Pruebas:** ¿cubren el comportamiento nuevo y sus errores? ¿Se borró, omitió o debilitó alguna?

Da archivo y línea de cada hallazgo, di cómo comprobarlo y separa lo que bloquea de las sugerencias. Entrégalos todos de una vez.
