---
name: handmade-videos
description: Crear videos y animaciones que se muevan y se vean como animación artesanal y no como generados por IA. Usar siempre que el usuario pida crear un video, animación, caricatura animada, intro, reel o clip.
---

# Videos hechos a mano

En video, lo que más delata a la IA es el movimiento: todo flota suave, entra con fundido y nada pesa. Una animación artesanal tiene pocos cuadros, poses claras, peso y un accidente.

Usa también `handmade-images`, si está instalada, para la técnica visual. Si una skill general de video choca con el look, manda esta. No aplica a editar un video que el usuario ya grabó.

## Proceso

1. **Historia en una frase con giro.** Alguien quiere algo, algo se complica, algo cambia. Ejemplo: "El chompipe le hace la parada al bus, se le pasa de largo y le vuela el sombrero". Hasta un logo de 4 segundos puede tener un tropiezo.
2. **Elige una técnica** y respeta sus límites de principio a fin.
3. **Haz la lista de tiempos**: segundo, qué pasa, qué se oye. Pon al menos una pausa donde casi nada se mueve.
4. **Dibuja de 8 a 16 cuadros clave en una hoja de contacto** y mírala antes del render completo. Si la historia no se entiende sin sonido ni texto, corrige aquí.
5. **Renderiza**, revisa otra hoja de contacto del resultado y entrega.

Duración si no la dicen: 5 a 10 segundos. Formato: vertical para reels, cuadrado u horizontal para lo demás.

## Técnicas

| Técnica | Cadencia | Cómo se mueve |
|---|---|---|
| Papel recortado en stop motion | 12 fps | Las piezas se trasladan y giran, no se deforman. Se corren 1 px a veces, como tocadas por una mano. Sombra corta y real |
| Caricatura clásica pintada | 12 fps, 24 solo en acciones rápidas | Fondo pintado quieto; el personaje actúa con poses fuertes, se estira y se aplasta conservando volumen |
| Boceto a lápiz animado | 12 fps, 3 dibujos en ciclo | El contorno y el achurado se retrazan con otra semilla; quedan líneas de construcción y el fantasma de la pose anterior |
| Línea que hierve | 12 fps, 3 dibujos en ciclo | El mismo dibujo trazado 3 veces; el contorno vibra incluso en pausa |
| Riso o serigrafía animada | 8 a 12 fps | Cada tinta se descuadra distinto cada 2 o 3 cuadros |
| Linóleo animado | 6 a 8 fps | Los surcos cambian entre cuadros; cortes secos, alto contraste |
| Collage de fotocopia | 8 fps | Saltos de pose, recortes que se reemplazan, ruido de tóner |
| Pizarra o carboncillo | 12 fps | Se borra y redibuja; queda el rastro de la pose anterior |
| Títere plano de sombras | 12 fps | Siluetas con articulaciones visibles y fondo de color plano |

## Actuación

- Personajes originales siempre. Si el usuario menciona un estudio, toma el oficio de la animación, no sus personajes ni versiones parecidas.
- **Tres poses clave** cuentan la escena: qué quiere, qué lo interrumpe, cómo reacciona. Resuélvelas antes de los cuadros intermedios.
- **Piensa y luego se mueve**: primero los ojos, después la cabeza, al final el cuerpo.
- **Arcos**: cabeza y manos viajan en curva, no en línea recta.
- **Lo suelto llega tarde**: sombrero, plumas, tela.
- **Exagera el gesto principal.** Un brazo o ala que señala puede alargarse hasta 1.6 veces para que se lea la silueta.
- **Mantén la pose** 8 a 12 cuadros con un detalle vivo (un parpadeo, un pie que golpea).
- Los parpadeos duran 2 a 4 cuadros y tienen motivo.
- Una mirada seca a cámara después del accidente suele ser mejor remate que otro chiste.

## Reglas de movimiento

- **Dibuja a la cadencia de la técnica** y codifica a 24 fps repitiendo cuadros. No interpoles: la suavidad borra lo artesanal.
- **Peso.** Antes de un movimiento grande hay anticipación al lado contrario; al frenar, la parte suelta llega tarde y rebota.
- **No todo a la vez.** Un movimiento principal; lo demás espera o apenas respira.
- **Tiempos disparejos.** Rápido, pausa, rápido. Nunca la misma duración y curva para todo.
- **Cámara quieta** como en una mesa de animación. Si se mueve, que sea por una razón y a saltos de la misma cadencia.
- **Cortes secos** o transiciones del material: una hoja que tapa, una mancha de tinta, un papel que se arranca.
- **Velocidad dibujada.** Usa líneas de velocidad trazadas a mano detrás del objeto, no desenfoque de movimiento: el desenfoque se ve digital.
- **Polvo y humo con borde ondulado**, como nubes de distinto tamaño que crecen rápido y se encogen. Los óvalos lisos parecen huevos.
- **Lo que vuela se queda en cuadro.** Si un sombrero o un bulto sale disparado, diseña su arco dentro de la imagen para que se lea el chiste.
- **Azar con semilla fija** y causa física. Que vibre la pieza que una mano tocó, no la pantalla entera.

## Lo que delata a la IA

Evítalo salvo que lo pidan:

- Zoom lento constante sobre una imagen fija
- Elementos que entran con fundido y suben 20 px, uno tras otro
- Partículas, destellos, neón, degradado morado y brillo
- Desenfoque de movimiento o de lente en dibujos planos
- Objetos que se transforman o derriten entre cuadros
- Texto palabra por palabra con rebote elástico
- Música épica o corporativa genérica
- Cierre con logo centrado que brilla

## Producción

Python con numpy, scipy, Pillow y ffmpeg.

### Papel recortado (probado)

1. Dibuja cada pieza como máscara en su posición inicial.
2. Calcula **una sola vez** por pieza su borde irregular, textura y sombra.
3. En cada cuadro, solo traslada las piezas en píxeles enteros y encímalas de atrás hacia adelante. Es rápido y la textura viaja con la pieza, como papel real.
4. Para lo que gira, prepara pocas poses (cada 15 grados) y altérnalas.

Si un objeto tiene varias piezas, dales el mismo desplazamiento y suma un retraso pequeño solo a las sueltas.

### Caricatura (probado)

1. Define el personaje como lista ordenada de formas: nombre, puntos de control, color. Cada forma lleva color plano, una sombra dura y contorno de grosor variable.
2. **Mueve los puntos, no los píxeles.** Agrupa las formas (cuerpo, cabeza, ala, plumas, sombrero) y aplica a cada grupo rotación, estirado e inclinación desde un pivote lógico, con los pies fijos. Al estirar en `y` por `s`, multiplica `x` por `1/sqrt(s)`.
3. Anima cada parámetro con cuadros clave (`key`) y suma rebotes con `spring`. Da a plumas o tela un retraso y un periodo distintos.
4. Párpados: baja o sube su borde inferior. Susto: ojos abiertos y pupilas más chicas.
5. Pinta el fondo y los objetos grandes una sola vez y reutilízalos.
6. Dibuja cada forma solo dentro de su recuadro, no en todo el lienzo: es mucho más rápido.
7. Cambia la semilla del trazo cada 2 cuadros en un ciclo de 3 para que la línea viva apenas.

Para lápiz animado, usa el mismo sistema de puntos y vuelve a trazar contorno y achurado con cada semilla.

### Código

```python
import math, subprocess
import numpy as np

def put(img, piece, dx=0, dy=0):
    # piece = (mascara HxW, textura HxWx3, sombra HxW), todo float32
    H, W = img.shape[:2]; dx, dy = int(round(dx)), int(round(dy))
    if abs(dx) >= W or abs(dy) >= H: return
    a = slice(max(0,dy), min(H,H+dy)), slice(max(0,dx), min(W,W+dx))
    b = slice(max(0,-dy), min(H,H-dy)), slice(max(0,-dx), min(W,W-dx))
    m, t, s = (q[b] for q in piece); r = img[a]
    r *= 1-s[..., None]; r *= 1-m[..., None]; r += t*m[..., None]

def flicker(img, rng):                    # luz de lampara, muy leve; solo papel
    return np.clip(img*(1+rng.normal(0, .006)), 0, 255).astype('u1')

def key(f, ks):                           # ks = [(cuadro, valor), ...]
    if f <= ks[0][0]: return ks[0][1]
    for a, b in zip(ks, ks[1:]):
        if f < b[0]:
            u = (f-a[0])/(b[0]-a[0]); u = u*u*(3-2*u)
            return a[1]+(b[1]-a[1])*u
    return ks[-1][1]

def spring(f, f0, amp, period, decay):    # rebote que arranca en f0
    return 0 if f < f0 else amp*math.exp(-(f-f0)/decay)*math.cos(2*math.pi*(f-f0)/period)

def rot(c, p, deg):                       # gira puntos Nx2 alrededor de p
    a = math.radians(deg); d = c-np.array(p)
    return np.stack([p[0]+d[:,0]*math.cos(a)-d[:,1]*math.sin(a),
                     p[1]+d[:,0]*math.sin(a)+d[:,1]*math.cos(a)], 1)

def puff(x, y, r, seed):                  # nube de polvo con borde ondulado
    t = np.linspace(0, 2*np.pi, 70); q = r*(.82+.3*np.abs(np.sin(t*2.5+seed)))
    return np.stack([x+q*1.35*np.cos(t), y+q*np.sin(t)], 1)

def encode(frames, w, h, fps, out, wav=None):  # w y h pares
    cmd = ['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{w}x{h}','-r',str(fps),'-i','-']
    cmd += ['-i', wav] if wav else []
    cmd += ['-r','24','-c:v','libx264','-crf','17','-pix_fmt','yuv420p']
    cmd += ['-c:a','aac','-b:a','160k'] if wav else []
    p = subprocess.Popen(cmd+['-movflags','+faststart',out], stdin=subprocess.PIPE)
    for f in frames: p.stdin.write(f.tobytes())
    p.stdin.close()
    if p.wait(): raise RuntimeError('ffmpeg failed')
```

**Sonido.** Pocos efectos que coincidan con la acción (paso, golpe, motor, bocina) mejor que una pista de relleno. Se pueden sintetizar con numpy y guardar con `wave`: golpe = seno corto que decae; motor = ruido suavizado más onda grave que sube y baja al pasar; caída = tono que baja. Revisa que no sature y avisa al usuario si no pudiste escucharlo. No uses música con derechos. Si va sin sonido, dilo.

**Texto.** Hecho en la misma técnica, entra como un objeto físico y se queda el tiempo suficiente para leerlo dos veces.

**Con un generador de video conectado**, solo si el usuario lo pide. Describe el proceso físico, la cadencia y una sola acción por toma, con cámara fija.

No animes a personas reales, personajes conocidos ni obras de otros.

## Revisión final

1. ¿Se entiende la historia sin sonido?
2. ¿Hay una pausa, un peso y un accidente?
3. Si congelas cualquier cuadro, ¿parece un dibujo o una foto de la mesa de trabajo?
4. ¿Algo se mueve demasiado suave o sin razón?
5. ¿Algo importante se sale de cuadro o se confunde con otra cosa?
6. ¿Aparece algo de la lista que delata a la IA?

Entrega el video con una línea: técnica y duración. No lo presentes como filmado o hecho a mano de verdad: es un estilo.
