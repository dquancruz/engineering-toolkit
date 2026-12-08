---
id: {{id}}
status: draft
date: {{date}}
owner: {{owner_yaml}}
risk: {{risk}}
---

# {{title}}

Estado al {{date}}. Nivel de riesgo: **{{risk_label}}**.

<!--
Diseño de alto nivel (HLD). Todas las secciones se contemplan siempre; lo que cambia según el riesgo es la profundidad.
Si una sección no aplica, escribe una línea que diga por qué, en vez de borrarla.
Cada sección cierra con sus decisiones tomadas y sus preguntas abiertas. Las decisiones difíciles de revertir van en un ADR (engkit new adr).
status: draft | review | approved.
-->

## Nivel de riesgo y salvaguardas

| Nivel | Cuándo aplica | Salvaguardas mínimas |
| --- | --- | --- |
| Bajo (`low`) | Herramienta interna, sin datos sensibles, fácil de revertir | Parámetros configurables, logs básicos, rollback |
| Medio (`medium`) | Reglas de negocio que afectan a usuarios, plazos, permisos | Lo anterior + overrides con rol, motivo y auditoría |
| Alto (`high`) | Dinero, datos personales, cumplimiento legal, cierres irreversibles | Lo anterior + doble aprobación, límites duros, alertas y revisión periódica de excepciones |

## Convenciones de diagramación

Los diagramas se escriben como código (Mermaid, PlantUML) o en BPMN 2.0 y se versionan junto a este documento, para que cambien en el mismo PR que el diseño. Cada diagrama lleva título, una línea que explica qué muestra y una leyenda si usa colores o símbolos.

| Qué se quiere mostrar | Diagrama | Herramienta sugerida | Sección |
| --- | --- | --- | --- |
| El sistema y sus actores externos | Contexto (C4 nivel 1) | Mermaid `C4Context` o `flowchart` | 3 |
| Servicios, bases de datos y quién llama a quién | Contenedores / componentes (C4 nivel 2-3) | Mermaid `flowchart`, Structurizr | 3 |
| Interacción paso a paso entre componentes | Secuencia | Mermaid `sequenceDiagram` | 3, 5 |
| Estados de una entidad y sus transiciones | Máquina de estados | Mermaid `stateDiagram-v2` | 3, 6 |
| Entidades y relaciones | Entidad-relación | Mermaid `erDiagram` | 4 |
| Proceso de negocio con roles, decisiones y aprobaciones | BPMN 2.0 (pools y lanes) | Camunda Modeler, bpmn.io | 2, 7 |
| Infraestructura y despliegue | Despliegue | Mermaid `flowchart`, draw.io con íconos del proveedor cloud | 11 |
| Fases y entregas | Cronograma | Mermaid `gantt` o `timeline` | 11, 14 |

BPMN se reserva para procesos de negocio donde importan los roles y las aprobaciones (por ejemplo, la solicitud y aprobación de una excepción). Para flujos técnicos, Mermaid basta y se lee directo en GitHub, GitLab o Confluence.

<!-- Ejemplo de máquina de estados con plazos y override; reemplázalo por los estados de tu sistema o bórralo. -->

```mermaid
stateDiagram-v2
    [*] --> Abierto
    Abierto --> EnRevision: vence plazo individual (7 días)
    EnRevision --> Cerrado: vence plazo de depto (14 días)
    Abierto --> Extendido: override aprobado
    EnRevision --> Extendido: override aprobado
    Extendido --> EnRevision: vence extensión
    Cerrado --> Reabierto: override con doble aprobación
    Reabierto --> Cerrado: vence reapertura
    Cerrado --> [*]
```

## 1. Contexto y alcance

- [ ] Problema que se resuelve y por qué ahora
- [ ] Objetivos medibles (qué cambia y cómo se sabe que funcionó)
- [ ] Fuera de alcance, explícito
- [ ] Actores: usuarios finales, roles internos (soporte, operaciones, admin) y sistemas externos
- [ ] Supuestos y dependencias

## 2. Requisitos

- [ ] Funcionales: casos de uso del usuario final
- [ ] Funcionales internos: casos de uso de soporte y operaciones (consultar, corregir, extender, reabrir)
- [ ] No funcionales: disponibilidad, latencia, volumen esperado, retención de datos
- [ ] Restricciones: legales, de presupuesto, de stack o de equipo

## 3. Arquitectura propuesta

- [ ] Diagramas de contexto y de contenedores (C4) con quién llama a quién
- [ ] Flujo principal paso a paso, con diagrama de secuencia
- [ ] Flujos de estado: estados de la entidad y transiciones permitidas en un diagrama de estados (incluye las que solo puede hacer un rol interno)
- [ ] Alternativas consideradas y por qué se descartaron

## 4. Modelo de datos

- [ ] Entidades principales y relaciones, con diagrama ER
- [ ] Valor original vs valor efectivo: si algo se puede modificar por excepción, se guarda en un registro aparte, sin sobrescribir el original
- [ ] Campos de trazabilidad: creado por, modificado por, fechas
- [ ] Borrado lógico vs físico y retención

## 5. Interfaces y APIs

- [ ] Endpoints o eventos públicos (usuario final)
- [ ] Endpoints administrativos separados, con su propia autorización y nunca expuestos en la UI del usuario
- [ ] Contratos: entradas, salidas, errores y versionado
- [ ] Integraciones externas y qué pasa si fallan

## 6. Reglas de negocio y políticas configurables

- [ ] Lista de reglas (plazos, límites, montos, estados terminales)
- [ ] Cuáles son parámetros de configuración y cuáles quedan fijos en el código, con la razón
- [ ] Quién puede cambiar la configuración global, cómo se audita y si aplica a casos en curso o solo a nuevos
- [ ] Valores por defecto y rangos válidos de cada parámetro

## 7. Operaciones administrativas y manejo de excepciones

Aquí se define todo lo que el equipo interno puede hacer y el usuario no, para que nadie tenga que tocar el código ni la base de datos directamente.

| Elemento | Qué documentar |
| --- | --- |
| Casos de excepción | Situaciones reales que lo justifican (ej. extender plazo, reabrir un cierre, pausar el conteo) |
| Roles autorizados | Quién puede solicitar y quién puede aprobar; nunca el usuario final |
| Justificación | Motivo obligatorio y número de ticket o caso |
| Límites | Topes duros (ej. máximo +7 días, máximo 2 extensiones por caso) |
| Aprobación | Cuándo se requiere doble aprobación (four-eyes); siempre en acciones irreversibles |
| Vigencia | Si el override expira solo o es permanente |
| Visibilidad | Cómo se marca el registro afectado y a quién se notifica |
| Canal | Consola interna o endpoint admin, separado de la UI del usuario |
| Reversión | Cómo se deshace un override mal aplicado |

- [ ] Procedimiento de breakglass real (acceso de emergencia a infraestructura): quién lo activa, cómo se registra y la revisión posterior obligatoria
- [ ] Proceso de solicitud y aprobación de excepciones en BPMN, con un lane por rol
- [ ] Umbral de alerta: si las excepciones superan cierto número por periodo, se revisa la regla de negocio

## 8. Seguridad y control de acceso

- [ ] Autenticación y autorización (RBAC o ABAC); matriz de rol × acción
- [ ] Mínimo privilegio: cada rol interno solo con lo que necesita
- [ ] Datos sensibles: cifrado en tránsito y en reposo, enmascaramiento en logs y en la consola interna
- [ ] Validación de entradas también en endpoints admin (no confiar en que "solo los usa soporte")
- [ ] Amenazas principales y cómo se mitigan (ver `checklists/es/threat-model.md`)

## 9. Auditoría y observabilidad

- [ ] Log de auditoría inmutable: quién, cuándo, qué acción, valor anterior, valor nuevo, motivo y ticket
- [ ] Retención del log y quién puede consultarlo
- [ ] Logs técnicos, métricas y trazas de los flujos principales
- [ ] Métricas de negocio, incluida la cantidad de overrides por periodo, por rol y por motivo
- [ ] Alertas: qué dispara una alerta y a quién le llega
- [ ] Dashboard o consulta para soporte, que les evite pedir accesos a la base de datos

## 10. Resiliencia y recuperación

- [ ] Modos de falla de cada componente y su efecto en el usuario
- [ ] Reintentos, idempotencia y timeouts
- [ ] Tareas programadas (ej. el cierre automático): qué pasa si fallan o corren dos veces
- [ ] Respaldo, restauración y objetivos de recuperación (RPO y RTO)
- [ ] Runbook para los incidentes más probables

## 11. Despliegue, migración y rollback

- [ ] Estrategia de despliegue (por fases, feature flags, canary)
- [ ] Migraciones de datos y si son reversibles
- [ ] Plan de rollback y en qué condición se activa
- [ ] Configuración por ambiente (dev, QA, prod) y diagrama de despliegue

## 12. Pruebas

- [ ] Unitarias, de integración y end-to-end de los flujos principales
- [ ] Casos límite de las reglas (fechas exactas de vencimiento, cierres, zonas horarias)
- [ ] Pruebas de permisos: un usuario final no puede ejecutar acciones admin
- [ ] Pruebas de los overrides: límites, aprobación y registro en auditoría

## 13. Riesgos y decisiones

| Riesgo | Impacto | Mitigación |
| --- | --- | --- |
| Las excepciones se vuelven la norma | Soporte satura y la regla pierde sentido | Topes, fricción y alerta por volumen |
| Override mal aplicado | Datos incorrectos o reclamos | Reversión, doble aprobación y auditoría |

- [ ] Decisiones de diseño con su razón, o enlace a los ADR
- [ ] Deuda técnica aceptada a sabiendas

## 14. Preguntas abiertas y aprobaciones

- [ ] Preguntas abiertas, cada una con su responsable
- [ ] Revisores: técnico, negocio, seguridad y operaciones o soporte
- [ ] Historial de versiones del documento
