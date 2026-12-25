# ChordBook

Libro de acordes y letras pensado para móvil y tablet, para usarlo en directo.
Es una web estática sin dependencias: las canciones se guardan en el navegador.

## Uso

### Navegación

- **Barra inferior** (al alcance del pulgar): *Canciones*, *Cancioneros*, *Agenda* y *Grupos*.
  Al tocar una pestaña, la pantalla cambia al instante y la marca de la pestaña activa se
  desliza hasta la nueva.
  Cada pestaña tiene su buscador y, al principio de la lista, una **tarjeta para añadir**
  («Nueva canción», «Nuevo cancionero»…; igual en cancioneros, bolos, grupos y calendario, sin
  botones flotantes). La papelera junto al buscador activa el borrado por fila («Hecho» lo cierra).
- **Fondo de color** en las pestañas: un degradado suave (siempre, con o sin cristal).
- **Interfaz de cristal** (Ajustes → Apariencia; se elige en cada navegador, por defecto sí salvo
  con «reducir transparencia»): tarjetas, buscador, botones, ajustes, calendario y el
  reproductor translúcidos con un filo de luz (el play, un disco de cristal claro). Dos ajustes más, por lo que cuestan (en el móvil, de entrada apagados; en el
  ordenador, encendidos):
  - **Cristal en listas y calendario**: cada fila y cada día desenfocan lo de detrás.
  - **Lente en la barra y el reproductor**: la barra de pestañas, el reproductor (suelto o abajo,
    encima de la barra, con el mismo cristal, color y filo de luz que ella) y la cabecera de la
    portada curvan lo que pasa
    por detrás en los bordes, con un leve arcoíris (`js/lens.js`, un filtro SVG). Solo en los
    navegadores basados en Chromium (Chrome, Edge, Samsung Internet…) y sin «reducir
    movimiento»; en Safari (todo el iPhone) y Firefox se queda el cristal esmerilado.
  El navegador no deja «refrescar menos veces» un cristal: lo que se puede hacer para que vaya
  más ligero es apagar estas dos partes. Apagada la interfaz de cristal, todo vuelve a ser liso
  (el fondo de color se queda).
- **Cabecera de la portada**: *Sesión* (unirse o volver a una sesión compartida), el estado de
  la **nube** y **Ajustes** (con un punto si hay solicitudes de administración pendientes).
- **Ajustes** (`#/settings`) reúne lo que antes estaba repartido en menús: cuenta y nube,
  administración, tema (automático / día / noche), notación, sostenidos y bemoles, tamaño de
  letra, interfaz grande, unirse a una sesión, afinador, importar, exportar e instalar la app.
- **Archivos de este dispositivo** (Ajustes → Datos, `#/files`; también en el móvil): lo que
  ChordBook guarda en el navegador y cuánto ocupa (con «Que el navegador no lo borre», que pide
  almacenamiento persistente), las **pistas** de cada canción (qué partes tiene, cuánto ocupan,
  borrar una o todas) y los **modelos de IA** por lo que hacen (separar, acordes, letra, coros y
  los motores; borrarlos, y se vuelven a bajar al usarlos). Y **qué pistas se guardan aquí**:
  *Todas*; *Voz y resto* (dos pistas: la voz y todo lo demás junto, decodificado, sumado y vuelto
  a codificar en Opus con WebCodecs; para cantar con la voz o con el resto sin cambiar a Spotify,
  ocupando un tercio; si el navegador no puede codificar, se quedan la voz y las demás capas por
  separado); *Elegir* (solo las marcadas, incluidas voz principal, coros y el resto) o *Ninguna*
  (no se bajan, ni llegan solas). Vale para las que lleguen de otros dispositivos o del grupo y,
  con «Aplicarlo también a las ya guardadas», para las de antes. Las pistas recortadas llevan en
  la cabecera qué partes tienen (`has`; las demás, sin paquetes) y «el resto» va detrás de todo
  (`rest`, con su configuración de Opus); en este dispositivo se apuntan como recortadas y no se
  ofrecen a los demás (ni a la cuenta ni al grupo), para que nadie reciba pistas a medias.
- **Agenda**: abre en el **mes** (el calendario). «Lista» muestra los bolos y los ensayos de los
  grupos juntos, por fecha (próximos, sin fecha y «Ver anteriores»), y «Nuevo bolo o ensayo» crea un bolo o
  propone un ensayo; «Mes» vuelve al calendario.
- **Cancioneros y bolos** muestran arriba **Empezar** y **Sesión**; el menú ⋮ queda para lo
  menos frecuente (renombrar, grupo, pasillos, afinador, eliminar…).
- **Panel Aa** en el pie del visor, del modo continuo y de la sesión: notación, alteraciones,
  tamaño de letra y día/noche sin salir de la canción.
- Las **ayudas** salen una vez como aviso con «Entendido» y no vuelven a aparecer.
- Cambiar de pantalla usa transiciones suaves del navegador (se desactivan con «reducir
  movimiento»).

### Funciones

- **Biblioteca**: busca, crea, importa (`.json`, `.txt`, `.cho`) y exporta canciones y cancioneros.
- **Cancioneros**: agrupa canciones en listas ordenadas (un concierto, un repertorio…).
  Una misma canción puede estar en varios y cada cancionero decide su tono y qué secciones
  se ven (botón de capas en el visor), sin tocar la canción ni los demás cancioneros. Si no
  se elige un tono en el cancionero, se usa el de la canción. Dentro de un cancionero el
  visor tiene botones de anterior/siguiente. En pantallas grandes (desde ~1100 px: PC, tablet
  grande) la lista del cancionero o bolo se queda a la izquierda y la letra, centrada en el
  hueco que queda (al entrar, la lista se desliza a su sitio y la letra entra por el lado al
  que se va). En el móvil, tocar el título («Cancionero · 3/12 ▾») abre el índice para saltar
  a cualquier canción.
  Desde «Añadir canciones» también se puede crear una canción nueva: al guardarla queda en
  el cancionero (lo mismo en los bolos, como canción suelta).
- **Bolos**: el repertorio de cada actuación, con nombre, fecha y lugar. Se llena con
  cancioneros enteros y canciones sueltas, en el orden que quieras. «Empezar» lo recorre
  todo seguido con anterior/siguiente. Las canciones de un cancionero suenan con el tono y
  las secciones de ese cancionero; las sueltas pueden tener tono y secciones propios en el
  bolo. La lista muestra primero los próximos, luego los que no tienen fecha y al final los
  pasados.
- **Tono por capas**: la canción tiene su tono; el cancionero puede cambiarlo para sí; y el
  bolo puede volver a cambiarlo solo para esa actuación (también en canciones que vienen de un
  cancionero). Por ejemplo: canción en su tono original, en el cancionero +1, en el bolo +2.
  Cada capa que no se toca hereda la de arriba. Se cambia tocando el tono en la lista del
  cancionero o del bolo, en la cabecera de cada canción del modo continuo o con − / + en el
  visor; el diálogo muestra las capas, dónde se guarda el cambio y «Quitar este ajuste» para
  volver a heredar. En la lista del bolo, «tono del bolo» avisa de los que tienen ajuste propio.
- **Modo continuo (teleprompter)**: botón azul de la cabecera de cualquier canción. Sigue
  desde esa canción y desde el punto por el que ibas: en un bolo o cancionero, con todo lo
  que viene detrás como una sola hoja larga (cada canción con su número, tono y cancionero;
  tocar la cabecera la abre sola); en una canción suelta, solo ella. Así se puede volver al
  bolo, saltar a otra canción y seguir en continuo desde allí. ▶ hace que avance solo y que
  cada canción pase en lo que dura; − / + ajustan el ritmo en pasos del 10 % (se recuerda
  en el dispositivo) y la barra espaciadora pausa y sigue; se para solo al final. Mientras
  avanza, tocar la hoja en cualquier sitio (cabeceras de sección y botones de tono incluidos)
  solo pausa: no pliega secciones ni abre nada. Parado, tocar la letra sigue y las cabeceras
  pliegan como siempre.
- **Instrumentales**: una sección puede llevar cuánto dura (`[Solo (0:20)]`, `Instrumental (20s):`
  o, en «Vista previa», el campo ⏸ de la cabecera de la sección). En el visor se ve con su duración; en el
  modo continuo, al llegar su cabecera a la altura de lectura la hoja se para ese tiempo
  (ajustado por el ritmo) con cuenta atrás, y luego sigue. Pausar conserva lo que queda; mover
  la hoja con el dedo deja de esperar. La duración estimada de la canción la incluye. La flecha de volver sale a la canción que estás leyendo, en el mismo punto.
- **Pasillos** (opcionales): en el menú ⋮ de un cancionero o bolo, «Sugerir pasillos». Al final
  de cada canción aparece cómo enlazarla con la siguiente: las dos tonalidades, el último y el
  primer acorde, y hasta tres propuestas (directo, dominante, ii–V, acorde pivote, subida de
  tono/semitono o corte), ya en el tono en que suenan. También en el modo continuo.
- **Tonalidad**: se calcula puntuando todos los acordes contra las 24 tonalidades (con más peso
  el primero y el último). Si no acierta, en el editor se toca el tono y se elige a mano;
  «Automática» vuelve a la calculada. Decide sostenidos/bemoles y los pasillos.
- **Afinador**: Ajustes → «Afinador» (también en el bolo y en el modo continuo, sin salir del
  repertorio). Usa el micrófono: guitarra (estándar, Drop D, medio tono abajo, Open G,
  DADGAD), bajo de 4 y 5 cuerdas, ukelele o cromático. Marca la cuerda, los cents y si hay que
  apretar o aflojar; se puede fijar una cuerda, cambiar el La de referencia (430–450 Hz) y oír
  el tono de cada cuerda. En las cuerdas graves del bajo el micro del móvil va justo: si duda,
  toca el armónico del traste 12.
- **Duración**: cada canción puede llevar su duración (`3:45` en el editor). Si no se
  pone, se estima por la letra (unos 1,5 s por verso más medio segundo por palabra, y un
  compás por acorde en las partes instrumentales) y se muestra con «≈». Los cancioneros y
  bolos muestran el total; si ocultan secciones, la duración se ajusta en proporción.
- **Visor**: secciones plegables, transposición por semitonos, cambio entre notación
  americana (C D E) y latina (Do Re Mi), tamaño de letra y modo día/noche (todo en el panel **Aa** del pie). La pantalla
  no se apaga mientras se muestra una canción.
- **Editor**: pega la canción en texto plano (acordes encima de la letra) o en ChordPro.
  Cada línea se clasifica sola como letra, acordes o sección y se reescribe al formato
  estándar. «Vista previa» enseña la canción como se verá (acordes sobre la letra, secciones)
  con las herramientas dentro: tocar una línea deja cambiar su tipo, ocultarla sin borrarla,
  borrarla o insertar una sección encima; el nombre y la pausa de cada sección se cambian en
  su cabecera, y lo oculto se ve atenuado con un botón para volver a mostrarlo.
- **Grupos**: pestaña «Grupos» de la portada. La página del grupo empieza por sus **próximos
  ensayos y bolos** por fecha (ensayos confirmados o por votar, bolos sin fecha al final), con
  «Calendario» y «Proponer ensayo»; en los grupos online, una línea con tus ausencias y «Editar
  mis ausencias». Abajo, los **integrantes**: cada tarjeta lleva el color y el emoji (posterizado
  en ese color, detrás de un cristal que curva en el borde) de su instrumento principal (el
  primero que no es voz; si solo canta o no tiene nada, voz). En PC son tarjetas; en el móvil,
  filas con una bola de cristal. En la rueda (Ajustes del grupo) están sus **instrumentos y
  voces** (los nuevos empiezan con Guitarra, Bajo, Batería y Voz; se añaden, renombran o quitan
  tocándolos; cada uno con su emoji, elegible o el que toca por su nombre) y qué ve cada uno: *Acordes*, *Notas del bajo* (`B♭sus9` → `B♭`; en `D/F♯`,
  `F♯`), *Solo letra* o *Voz*. Cada integrante tiene uno o varios roles y, si canta, su **voz
  habitual** (Voz 1, Voz 2…). Un bolo se asocia a un grupo (en «Nombre, fecha, lugar y grupo»;
  los nuevos toman el del último bolo), y un cancionero también (menú ⋮ → «Grupo…»). Con «Ver
  como» (en el bolo, el cancionero, el visor y el modo continuo) cada uno ve la canción a su
  manera; quien toca y canta ve sus acordes y su parte de la letra realzada.
- **Voces**: «Voces» en el visor abre el subrayador. Las voces son **de la canción** (Voz 1,
  Voz 2… Voz N, con «+» para añadir más) y se marcan una sola vez: valen para cualquier grupo,
  cancionero o bolo. Se eligen una o varias voces (para las partes en las que entra todo el
  coro) y se toca o arrastra en horizontal sobre las palabras para subrayarlas para todas las
  elegidas (si todas ya las tienen, se quitan; también hay goma). Con «Línea» en lugar de «Palabra», tocar una
  palabra subraya o quita la línea entera. Las voces, la goma, «Palabra/Línea» y «Hecho» van
  en una barra fija abajo (no se van al desplazar la hoja); arriba quedan la voz principal,
  quién canta y los colores. Lo que cantan varias voces
  se ve con una franja de cada color. La canción dice también cuál es la **voz principal**:
  quien la canta no ve marcas en la letra (la canta entera), solo «Cantas Voz 1» arriba. Los
  demás ven lo suyo en su **color de realce** (en bloque, con letra oscura: amarillo por
  defecto; en oscuro, un amarillo muy vivo con letra negra), que cada uno elige en
  «Realce», junto a «Cantas»; quien canta sin tocar acordes lo ve **al doble de grande**, y
  quien además toca acordes lo ve **solo subrayado** en ese color, para que los acordes manden.
  Con «Todo» se ven las partes de cada voz (menos la principal) con un subrayado fino, en el
  color de cada voz; los colores de Voz 1, Voz 2… se cambian en el subrayador («Colores»).
  Realce y colores son de cada dispositivo.
  **Quién canta** cada voz va por capas: por defecto, los integrantes con esa voz habitual; el
  **grupo** puede cambiarlo para una canción, el **cancionero** también (y decir quién canta la
  principal en todas sus canciones: botón «Principal» en su lista) y el **bolo** por encima de
  todo. En el subrayador, «Quién canta» muestra cada voz con su cantante y de dónde sale; se
  toca para elegir (varios a la vez, o nadie) y «Como arriba» vuelve a heredar. Los botones
  Grupo / Cancionero / Este bolo dicen dónde se guarda.
  Las marcas van ligadas al texto de cada línea: si se cambia la letra de una línea, esa
  línea pierde sus marcas. Quién eres en cada grupo («Soy yo» en el integrante o «Ver como»)
  es un ajuste de cada dispositivo. Fuera de un bolo o cancionero con grupo, «Ver como» elige
  entre acordes, notas del bajo o solo letra. Lo marcado con la versión anterior (por grupo,
  cancionero o bolo) pasa solo a las canciones, y cada integrante toma como voz habitual la
  que tenía.
- **Modo estudio** (pantallas de 900 px o más: tablet, tablet en horizontal, ordenador): con
  el reproductor abierto (auriculares), su botón del mástil añade debajo la **ayuda de
  mástil**, en el panel de la derecha con la canción en **Spotify** arriba. Se activa en
  cada dispositivo y se elige **Guitarra**, **Bajo** o **Solo audio** (quien solo ve la letra
  empieza en este).
  - **Audio (Spotify o YouTube)**: cada canción puede llevar un enlace de Spotify (Compartir →
    Copiar enlace) o, si no está en Spotify, de un vídeo de YouTube; se pone en el editor o
    desde el propio panel («Añadir enlace»). El panel usa el reproductor que toque (el de
    YouTube se ve pequeño: YouTube no deja ocultar el vídeo). Carga la canción que hay en
    pantalla y, con «Seguir con la siguiente», al acabar pasa sola a la siguiente del bolo o
    cancionero (si esa no tiene enlace, se queda en ella) y la hoja va con ella: en el visor cambia
    de canción y en el modo continuo baja hasta ella. Mientras suena se puede leer otra
    canción sin cortar la música; las flechas del reproductor llevan la hoja a la anterior o
    la siguiente. Spotify usa la sesión del navegador: sin ella solo deja oír unos 30 s
    («¿Solo 30 s? Inicia sesión»); en cuanto suena una canción entera se sabe que hay sesión
    y el aviso desaparece (vuelve si Spotify da otra vez una muestra de 30 s). En el móvil Spotify solo da esos 30 s aunque haya sesión
    (es cosa suya: solo da la canción entera a navegadores de ordenador), así que el
    reproductor ofrece «Abrir en Spotify», que la pone en su app; se vuelve a ChordBook
    cambiando de app y la hoja se lleva a mano. Con «Sitio de ordenador» en Chrome sí suena
    entera aquí, con todo; en ese modo la página se dibuja como en un ordenador (diminuta):
    **Ajustes → Interfaz grande** la amplía hasta el ancho de la pantalla y la deja como en el
    móvil (se recuerda en ese dispositivo; en un ordenador solo agranda un poco). Al salir de
    **El reproductor es aparte de las pantallas**: al salir de la lista (o de sus canciones)
    sigue sonando, suelto (una tarjeta encima de las pestañas, centrada con ellas y de su mismo
    ancho, en el ordenador y en el móvil), y pasa de canción él solo dentro de su lista. Solo lo cierra su ✕
    o abrir otra lista (otro bolo o cancionero: lo de antes para y toma la nueva); abrir una
    canción suelta no le quita su lista. Se recuerda en el navegador: al volver a abrir la app
    reaparece con su lista y por donde iba.
    **Entre dispositivos** (con la copia en la nube conectada): el estado del reproductor (abierto
    o cerrado, la lista, la canción y por dónde va) va con la copia de la nube, así que al abrir
    la app en otro dispositivo de la misma cuenta sigue por ahí, sin darle al play. Se sube solo
    cuando cambia de verdad (otra canción, una pausa, al cerrarlo o al salir de la app), no cada
    segundo; manda lo último que se hizo en cualquiera de ellos. Si en un dispositivo está
    sonando algo, no se lo cambia otro.
    **Un solo reproductor por cuenta** (con la nube de ChordBook en Google; `js/remote.js`):
    `users/{uid}/data/live` guarda el estado del reproductor de la cuenta (qué lista y canción,
    abierto o cerrado, si suena, por dónde va con la hora de ese momento y en qué dispositivo).
    Todos los dispositivos conectados ven lo mismo. **Al abrir la app, primero se mira qué
    había**: el reproductor se pone igual (lista, canción, punto) y, si no está sonando en otro
    sitio, este se queda el control. **Manda el último que lo toca**: dar al play (o al ▶ de una
    canción) en un dispositivo hace que suene en él, y en el que sonaba se calla («Sigue sonando
    en el ordenador»). Mientras suena en otro, aquí la cabecera enseña su canción («2/3 · Sonando
    en el ordenador», el progreso se calcula) y el play, anterior y siguiente lo manejan allí; la
    franja de arriba lleva **«Escuchar aquí»** (allí se para y aquí sigue por donde iba). Sin el
    reproductor abierto, una barra suelta con sus botones. En una pantalla con su hoja (una
    canción, el modo continuo), el reproductor parado sigue a lo que se lee sin cambiar el de los
    demás; al salir, vuelve al de la cuenta. Por dónde va no se manda cada segundo: al dar al play
    o a la pausa, al cambiar de canción o al saltar, y cada 2 min mientras suena (sin señales en
    5 min, se da por ido; al cerrar la pestaña queda en pausa). Las órdenes a quien suena van a
    `…/live/cmds/{id}` y solo valen 30 s. **Conectado / Por libre** (en el pie del reproductor,
    solo en ese dispositivo y sin subir nada): por libre, va a su aire y no toca el de la cuenta;
    al volver a conectarse, mira qué había y se pone igual (si estaba sonando aquí, manda lo de
    aquí).
    **Seguir en…** (el icono de ondas en el pie del reproductor, con su desplegable): manda lo
    que suena aquí a otro de tus dispositivos que esté conectado (aunque allí no suene nada:
    cada pestaña conectada dice que está ahí, en `…/live/devices/{id}`, cada 2 min). Allí se abre el
    reproductor con la misma lista, canción y punto, y suena; aquí sigue sonando hasta que
    allí suene de verdad y entonces se para. Si en 12 s no ha sonado (el navegador de allí
    puede pedir un toque), avisa y aquí no se corta.
    **Nombre**: en Ajustes → «Nombre de este dispositivo» (vale para todas sus pestañas;
    «Sonando en Pixel de Diego»). Sin nombre, el modelo si el navegador lo dice (Chrome en
    Android) y, si no, «el móvil», «la tableta» o «el ordenador»: lo que se toca con el dedo y
    no tiene ratón es un móvil o una tableta (por el tamaño de la pantalla) aunque el navegador
    diga que es un ordenador («Sitio de ordenador»).
    Pasa a la siguiente solo cuando el reproductor avisa de que la canción ha acabado (Spotify
    se para al final, o se para y vuelve al principio justo al acabar; YouTube avisa de que ha
    terminado): ni por tiempo ni por suposiciones. Lo que llega en los 3 primeros segundos tras
    cargar una canción se ignora, porque aún pueden ser avisos de la anterior.
    Si el primer «play» se pierde y el reproductor dice que sigue parado,
    insiste unos segundos. Si aun así falla, `chordbookPlayerLog()` en la consola del navegador
    enseña lo que ha pasado (avisos, finales, cargas, pestaña visible u oculta).
    Con Spotify, la ventana del reproductor se tiñe (de cristal) del color de la portada de la
    canción, como el propio widget: se saca de la portada (la da el oEmbed de Spotify) como lo
    hace Spotify (lo más vivo aunque sea poco o, si no hay nada vivo, lo que más hay, llevado a la
    misma oscuridad que su widget) y se recuerda en el dispositivo. Si no se puede leer, se queda como siempre.
    En el tema claro se usa lo análogo: el mismo color aclarado igual que Spotify lo oscurece
    (sumando lo mismo a los tres canales, hasta un pastel luminoso), para que no quede apagado.
    Y todo va a juego: en el claro, el acento (el complementario) es lo más clarito que se lee
    (contraste 3, con letra blanca u oscura encima según se lea mejor) y el fondo usa pasteles
    del color y de su complementario.
    La **barra de pestañas** se tiñe del mismo color. Mientras suena, el **acento de toda la app** pasa a ser el complementario de ese color (tono
    opuesto, claro en tema oscuro y oscuro en el claro, siempre legible) y el **degradado del
    fondo** de las listas usa los dos: el de la canción a la izquierda y el complementario a la
    derecha. Al cerrar el reproductor o con una canción sin color (YouTube, sin enlace), todo
    vuelve a los colores de siempre.
    **Volumen**: una barra en el reproductor, solo para la música (se recuerda en el
    dispositivo); con YouTube. El reproductor de Spotify incrustado no deja cambiar el
    volumen desde fuera, así que con Spotify no sale.
  - **Escuchar** (auriculares, en la barra de arriba de las listas de bolos y cancioneros, del
    visor y del modo continuo): abre el reproductor sin el mástil, también en pantallas
    estrechas (abajo); si el panel está abierto, lo cierra. En la lista, cada canción lleva
    su ▶ y la que suena se resalta; sigue con la siguiente al acabar y no se corta al abrir
    una canción. El reproductor tiene su propio botón ▶/pausa (además del de Spotify o
    YouTube), redondo y más fácil de tocar en el móvil, y ∨ para plegarlo: queda solo esa
    barra con una línea de progreso (la música sigue y se recuerda plegado). YouTube tiene
    que verse para sonar: con un vídeo el reproductor se despliega solo, y al volver a una
    canción de Spotify se pliega otra vez si estaba plegado. Se recuerda qué canción tenía y por dónde iba:
    al recargar o volver a abrir la app, la lista del bolo o cancionero vuelve a esa canción y
    el ▶ sigue desde ahí («sigue en 1:05»). En una hoja (visor o modo continuo) solo sigue si
    se está leyendo esa misma canción: abrir el reproductor nunca mueve la hoja a otra. No
    arranca sola: el navegador pide un toque.
  - **Mezclador** (el icono de deslizadores en el pie del reproductor; Chrome o Edge en el ordenador): abre una
    pestaña aparte (`mixer.html`; en Chrome se pone al lado de ChordBook con «Añadir pestaña a la
    vista dividida», y la primera vez lo recuerda; si sale una versión nueva de ChordBook mientras
    está abierta, arriba lo dice y **Actualizar** la recarga con ella), con los colores de la app (día o noche, según
    Ajustes → Tema, y si se cambia, cambia también; el mapa de frecuencias va siempre en oscuro,
    como una pantalla; con una canción de Spotify sonando, el acento es el de su portada, como en
    el reproductor). Tiene tres pestañas. **De la canción a la hoja** (la de entrada) saca
    de la canción la letra con acordes y la línea de bajo, en pasos numerados, cada uno con su
    estado (pendiente, listo, en marcha, hecho ✓) y un resumen, y desplegable (al cambiar de
    canción se abre el primero que falta): **1 Separar en capas** (grabar la canción al sonar y
    separarla con IA; ver «Pistas IA»), **2 Acordes y línea de bajo** (los acordes con IA de las
    capas sin batería ni voz y las notas del bajo de la suya, con un solo botón; se corrigen como
    texto), **3 Letra** (Whisper, de la capa de voz; cada 30 s de canción tardan un rato, así que dice
    por dónde va, el tiempo que lleva y lo que va entendiendo; **sin letra**: con **Es instrumental**
    se marca a mano, y al sacarla, si la voz separada casi no suena —menos del 2 % de tramos de
    50 ms por encima de −36 dB— o Whisper no oye nada, se toma como instrumental sin descargar el
    modelo; la hoja se monta entonces solo con los acordes, de cuatro en cuatro por línea, y
    «Sacarlo todo» llega al final igual), **4 Letra con acordes** (se monta sola en
    cuanto hay acordes —sin letra aún, solo con ellos: la progresión, de cuatro en cuatro— y,
    al llegar la letra, otra vez con ella, y se vuelve a montar si cambian, mientras no se corrija a
    mano; con **Ajustar los cambios de acorde a los golpes del bajo**, de entrada, cada cambio va
    al ataque de la nota del bajo más cercana a menos de 0,25 s que sea su bajo o su raíz, o a la
    más cercana a menos de 0,1 s: más justo que lo que da el modelo), **5 Revisar** (la **hoja**,
    con los acordes encima de la letra, resalta la línea que suena y va siguiendo a la canción;
    tocar una línea lleva la canción allí; en **Texto**, el ChordPro para corregir; «Ya la he
    repasado» la marca) y **6 Guardar y exportar** (**Guardar en ChordBook**, tras confirmarlo,
    cambia la letra y los acordes de la canción por estos; **Abrir en el editor**, sin guardar;
    copiarla en ChordPro; y la **Partitura**: el cifrado y el ritmo de la letra en un pentagrama
    —las alturas de la voz, más adelante— y la línea de bajo en clave de fa, con figuras,
    ligaduras, silencios y barras de unión, vista con OpenSheetMusicDisplay, para **descargar en
    MusicXML** (que abren MuseScore, Sibelius, Dorico o Guitar Pro) o en **PDF** (en páginas A4,
    con el diálogo de imprimir: «Guardar como PDF»; el archivo se llama como la canción). Si la
    hoja se ha corregido a mano, va con lo corregido (acordes y letra): cada palabra toma el tiempo
    de la que entendió Whisper en esa línea y cada acorde, el de la palabra en la que cae. Va sobre los tiempos de
    verdad: el pulso se saca de la batería y el bajo separados (o de lo escuchado), y el compás y
    dónde cae el 1, de dónde cambian los acordes; se puede elegir 4/4 o 3/4 y mover el 1 un
    tiempo. Ver `js/score.js`; el visor, [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org)
    1.9.9, BSD-3, en `js/vendor/`, 1,2 MB que solo se cargan al abrir la partitura). **Sacarlo todo** hace los pasos que falten, uno
    tras otro (para dejarlo trabajando); lo montado, lo corregido, si está repasada y cuándo se
    guardó se quedan en el navegador, por canción. **Toda la lista** hace lo mismo con todas las
    canciones de la lista que suena (el bolo o cancionero; con una canción suelta, toda la
    biblioteca), para dejarlo trabajando y repasarlas luego: se elige qué sacar (**Separar en
    capas** las que falten, **Acordes y línea de bajo**, **Letra**), si **Rehacer lo ya sacado**
    (si no, solo lo que falte; lo corregido a mano en la hoja no se toca nunca), **Sin sonido
    mientras trabaja** (de entrada: los altavoces del mezclador se callan y ChordBook también,
    porque se captura; se graba igual) y **Subir las capas a la nube**. **Procesar la lista**
    primero separa las que falten (ChordBook las pone una a una, enteras: ver «Separar toda la
    lista» más abajo) y luego, una a una con sus capas, saca acordes, bajo y letra y monta su
    hoja. Si separa la tarjeta gráfica, no espera a que estén todas: cada canción, en cuanto está
    separada, pasa a acordes, bajo y letra (van con el procesador, que está libre); voz principal y
    coros va en una tarjeta libre o, si solo hay una y está separando, al final. **Con qué va cada
    cosa**: arriba se ve lo que tiene el equipo (las tarjetas gráficas, por su nombre, y los hilos
    del procesador); cada paso lleva debajo de su título con qué se hace («Tarjeta gráfica NVIDIA»,
    «Procesador (11 hilos)»; con un punto, lo que está en marcha), y la tabla de la lista lo dice en
    cada columna y en lo que se está separando («separando… · Intel»). Una tabla dice de cada canción qué tiene (capas, acordes, bajo, letra y la hoja: por
    repasar, repasada o guardada), qué se está haciendo y **cuánto le queda**: a cada paso, a cada
    canción (y a qué hora estará) y a la lista entera, con la hora a la que acabaría (para saber
    a qué hora volver). Lo calcula con lo que dura cada canción (lo oído en el reproductor, lo
    guardado o, si no, lo que calcula ChordBook por la letra) y con lo que tarda cada paso por
    minuto de canción **en este ordenador**: lo mide al hacerlo y se afina solo (hasta medirlo,
    lo dice: «aproximado»); mientras trabaja, se corrige con lo que lleva; **Repasar** la pone en el reproductor
    de ChordBook (sin sonar) y abre sus pasos, y en ellos sale **Siguiente de la lista por
    repasar**, para ir una tras otra. **Frecuencias** (avanzado) es lo de antes:
    el mapa del sonido, con un selector de **capa** (todo o una sola: voz, bajo, batería…) si la
    canción está separada, y los **acordes al oído**. Con él se puede oír solo la voz,
    solo el bajo, quitar la voz, un lado… sin IA. El mapa
    va en una **cuadrícula fija**: de dónde viene (la posición estéreo) y su
    frecuencia (de 30 Hz a 16 kHz, en escala logarítmica). La posición va como una brújula: el
    centro al norte, la izquierda al oeste, la derecha al este y los extremos al sur, en 16
    columnas (dos por rumbo; más marcados los bordes de cada rumbo). La frecuencia va por notas:
    una línea cada 3 semitonos (Do, Mi♭, Fa♯, La), más gruesa y con su nombre en cada Do
    (cambio de octava), en la notación de la app (Do Re Mi o C D E). Dos vistas (se recuerda en
    el navegador): **Radar**, de entrada, con la posición como ángulo (los extremos se juntan
    detrás) y la frecuencia como distancia (graves en el centro, agudos fuera), donde cada
    recuadro es un sector; y **Plano**, con la posición a lo ancho y la frecuencia hacia
    arriba. Arriba a la izquierda se ve qué hay debajo del ratón (rumbo, notas y Hz) o lo que
    se está marcando. **Capas**: el sonido de cada sitio se parte en **directo** (lo que suena
    igual en los dos lados: cada instrumento en su sitio) y **ambiente** (ecos, reverberación y
    sonidos abiertos, que suenan distinto en cada lado; también en su posición), y aparte, en
    **golpes** (batería y ataques: lo que dura poco y suena en muchas frecuencias a la vez) y lo
    que se sostiene (separación armónico-percusiva: la mediana de cada frecuencia en el tiempo
    frente a la de cada momento a lo largo de las frecuencias; para eso el motor mira unos 70 ms
    hacia delante). Encima del mapa se elige qué capa se ve (**Directo**, de entrada;
    **Ambiente**; **Golpes**; **Todo**; se recuerda en el navegador), y las zonas que se marcan
    cogen esa misma capa: con el mapa de golpes se marca la batería aunque esté por todas
    partes, y con el de ambiente, los ecos. Cada zona lleva en su botón lo que coge
    (directo, ambiente, golpes, sin golpes o todo); al pulsarlo sale un menú para cambiarlo,
    también en las zonas ya hechas. En el mapa solo se ven (y se tocan) las zonas de la capa que
    se está viendo, más las que la cogen entera (todo; sin golpes, en lo directo y el ambiente); las
    demás siguen sonando, con su chip apagado, y al pasar el ratón por él se ve su contorno. **Proponer zonas** (tras unos 20 s escuchando la canción en la ventana):
    busca los grupos de sonido que suben y bajan a la vez y hace una zona con cada uno («Grupo 1»,
    «Golpes 1», «Ambiente 1»…, sin elegir, para ir probándolas). El motor manda cada tramo (unos
    85 ms) la energía de celdas gruesas (directo sostenido, ambiente sostenido y golpes × 9
    octavas × 16 columnas) y la ventana hace con lo escuchado una factorización no negativa
    (NMF, `js/groups.js`): cada componente es una huella que se enciende a la vez en el tiempo,
    así que un instrumento sale entero aunque cambie de nota o esté repartido (dos guitarras a
    los lados, la batería por todas partes). Se busca en cada capa por separado (lo directo, el
    ambiente y los golpes): cada propuesta es de una capa, con recuadros de lo que suena en ella,
    así que la voz y su eco salen aparte y el bombo y los platos, si van a su aire, también.
    Cuántos grupos hay en cada capa se decide por lo que mejora el encaje al añadir uno (si
    apenas mejora, sería un trozo de otro); los que suben y bajan igual se juntan y lo que no se
    mueve en el tiempo (el fondo) no se propone. Sus recuadros son las celdas en las que es lo
    principal (cada mancha que llena al menos la mitad de lo que ocupa, un recuadro; los restos
    sueltos, fuera). Son puntos de partida, no instrumentos perfectos: se renombran, se
    retocan o se quitan; al volver a proponer, las propuestas sin renombrar se cambian por las
    nuevas. **Acordes**: abre un panel que saca los **acordes** de lo que suena (lo elegido, o
    toda la canción sin nada elegido), como texto corregible, una línea por acorde («0:01.5  Am  2»:
    minuto, acorde, duración), en el tono en que se ve la canción. Lo corregido a mano ya no sigue
    a lo que se oye («Volver a lo sacado» lo deshace); **▶ Tocar** lo toca sintetizado, desde donde va
el reproductor (si la canción suena, a la vez que ella: para comprobarlos de oído; parada al principio
o al final, desde el primero). **Mínimo
    por acorde** (libre, 1 tiempo, 2 tiempos, 1 compás o 2 compases; de entrada, 2 tiempos): con
    el **pulso** de la canción, que sale de los golpes de todo lo que suena (lo que sube cada
    frecuencia de un salto al siguiente, cada octava con el mismo peso; el periodo, por
    autocorrelación sumando sus múltiplos, de 60 a 180 por minuto; y los tiempos uno a uno, por
    programación dinámica, siguiendo los golpes sin apartarse mucho del periodo) y se ve en el
    panel (♩ 120), los acordes van por intervalos de ese largo: como mucho uno por intervalo, el que
    mejor encaja con todo lo que suena en él, así que no saltan por cualquier nota de paso.
    Dónde empieza cada intervalo (qué tiempo es el primero) se elige para que encajen con un solo
    acorde. Hasta tener unos segundos de canción, sin pulso, van libres. Los acordes salen del
    croma (la nota de cada frecuencia por cómo gira su fase de un tramo al siguiente), comparado
    con plantillas de mayor, menor, séptima y menor séptima y elegido el camino más probable
    (Viterbi), con la tonalidad por los perfiles de Krumhansl (`js/harmony.js`); **Usar como tono
    original** la guarda como el tono de la canción. Cada selección tiene lo suyo y se suman las
    escuchas (en esta ventana); si la app no dice por dónde va, sale igual con el tiempo que lleva sonando
    aquí (con un aviso). **Al oído | Con IA** (arriba del panel): «Con IA» saca los acordes con
    un modelo entrenado (Large-Vocabulary Chord transcription de Music X Lab, licencia MIT, en
    la conversión a ONNX de [Prisjam](https://huggingface.co/d0d0d9/prisjam-models)), todo en
    el navegador: la primera vez se descargan unos 9 MB (el modelo y su tabla de acordes, con
    comprobación SHA-256; el motor onnxruntime-web es el mismo de las pistas). Distingue unos
    300 acordes (sus, dim, aug, 6, 9, 11, 13, maj7, m7b5…) con el bajo (`D/F#`). Escucha las
    **pistas** sin batería ni voz si la canción está separada; si no, lo **grabado** de ella
    (hace falta haberla puesto entera con «Empezar»; con el modelo de acordes descargado o «Con
    IA» elegido, lo que suena se graba aunque no esté el de separar). Por dentro: el audio a
    22 050 Hz, una CQT de 252 bandas (3 por semitono, desde Fa♯0) hecha octava a octava en
    `js/chords-ai.js` (igual que la de librosa, con la afinación estimada), el modelo en un
    worker (`js/chords-worker.js`) y el camino más probable entre sus 301 acordes (Viterbi con
    penalización por cambio). «Sacar con IA» / «Volver a sacar»; lo sacado se guarda por
    canción en el navegador y se corrige igual que lo de al oído (lo corregido de cada modo va
    aparte). Con la canción separada, debajo se elige **de qué pista**: **Todo** (la armonía sin
    batería ni voz, la de la hoja), **🎸 Guitarra**, **🎹 Piano** u **🎼 Otros**, cada una con sus
    acordes guardados y corregidos aparte (las ya sacadas llevan ✓; las que no se guardaron, al
    guardar solo voz y resto, salen apagadas). **▶ Tocar** los toca sintetizados con el timbre de
    esa pista: la guitarra rasgueada (bajo entre Mi2 y Re♯3, quinta, octava y el resto encima, una
    cuerda tras otra y apagándose con un filtro que se cierra), el piano con el bajo en la mano
    izquierda y el acorde cerrado alrededor del Do central (`voicing` en `js/harmony.js`), y lo
    demás como siempre; con dos o más cosas sacadas, **▶ Todas a la vez** las toca juntas (los
    acordes de cada pista y la línea de bajo, cada una con su timbre). **En el reproductor de
    ChordBook**, debajo de lo que suena, sale la fila **Sintetizado** con lo sacado de esa canción
    (🎶 acordes de todo, 🎸, 🎹, 🎼 y 🎵 bajo; lo corregido a mano, si lo hay) y **Todas**: cada una
    se pone o se quita y suenan a la vez que la canción (el enlace o las pistas), en el tono en que
    se ve, con el volumen del reproductor; lo puesto se recuerda. **Solo sintetizado** (en el pie
    del reproductor, en las canciones con algo sacado): en vez del enlace (o las pistas) suena solo
    lo sintetizado, con su propio reloj (el del audio), su play y pausa y su barra de tiempo, que
    marca dónde hay algo; dura lo que lo sacado y, si no hay nada elegido en la fila, suena todo.
    Sirve también en el móvil, donde Spotify solo da 30 s. Se recuerda; en las canciones sin nada
    sacado, suena el enlace. Por dentro, `ChordSynth` (en
    `js/harmony.js`) programa lo del próximo segundo y medio con el reloj de audio y, si la canción
    salta o el reloj se va más de 0,3 s, corta y vuelve a empezar desde ahí; al sacar o corregir algo
    en el mezclador, avisa al reproductor y se vuelve a leer. **Sin el mezclador** (en el móvil,
    por ejemplo, con las pistas que han llegado de otro dispositivo): si la canción tiene pistas en
    ese dispositivo y falta algo por sacar, la fila lleva **✨ Sacar acordes** (o «Sacar lo que
    falta»): con el procesador, uno tras otro, los acordes de todo, de cada pista que haya y la
    línea de bajo; la primera vez descarga el modelo de acordes y su motor (unos 24 MB); deja la
    pantalla encendida mientras tanto (si el navegador deja) y se para con ■. Con solo voz y resto
    guardados, los acordes salen del resto (y sin bajo, que no está). Lo comparten el mezclador y el
    reproductor en `js/ai-extract.js`. **Bajo** (el tercer modo del panel): la línea de bajo, nota a nota, de la pista de bajo
    (hace falta la canción separada; sin modelo, en `js/bass.js`): la frecuencia de cada tramo de
    10 ms con YIN (a 4 kHz, de 35 a 420 Hz, el primer valle bajo el umbral para no coger la octava
    de abajo), la afinación de la canción (la mediana de lo que se desvía), una mediana de 5 tramos
    contra los saltos sueltos y, dentro de una misma nota, un corte donde el volumen sube de golpe
    (se vuelve a pulsar: las corcheas repetidas salen una a una). Sale en el mismo texto
    corregible (minuto, nota y duración); lo que suena se ve con su octava («La1») y **▶ Tocar**
    toca solo el bajo. Una canción de 4 minutos, en un segundo. **Letra** (al lado de «Acordes»): saca la letra con **Whisper** (large-v3-turbo de
    OpenAI, licencia MIT, en la conversión a ONNX de
    [onnx-community](https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped),
    cuantizado a 4 bits), también en el navegador: la primera vez se descargan unos 760 MB
    (comprobados con SHA-256; «Borrar el modelo» los quita). Escucha la **pista de voz** si la
    canción está separada (si no, lo grabado, que sale peor) y tarda más o menos lo que dura la
    canción, o algo más (se puede parar). El idioma se detecta o se elige. Sale por frases, con su
    minuto («0:12.5  la frase»), corregibles como texto, y debajo va saliendo la que suena. Por
    dentro (`js/lyrics-ai.js`, en `js/lyrics-worker.js`): el espectrograma log-mel de Whisper
    (igual que el de librosa), de 30 en 30 s saltándose los silencios (donde Whisper se inventa
    frases), con sus reglas para los tokens de tiempo, descartando lo que no es voz o se repite en
    bucle, y el tiempo de cada **palabra** de la atención cruzada de sus cabezas de alineado (con
    DTW, como `word_timestamps`); las frases largas o con huecos se parten en líneas. **Montar la
    canción** junta la letra con los acordes (los de IA, o lo corregido de ellos; si no, los de
    al oído) en ChordPro: cada acorde en la palabra en que suena (dentro de ella si cae bien
    entrada: `mun[D]do`), el que viene de antes al principio de la línea y los que suenan sin
    letra (intro, solos) en su propia línea. **Llevar al editor de ChordBook** abre la canción en
    el editor con eso en lugar de lo que tenía, sin guardar: se repasa y se guarda, o se cancela.
    Lo sacado (y lo corregido) se guarda por canción en el navegador. **Zonas**: se recuadran arrastrando en un
    hueco del plano y se les pone nombre al momento («Voz principal», «Guitarra 1 y voz 2»,
    «Batería»…). Cada zona tiene, en su botón de dB, el volumen y una **puerta**
    (de −80 a −10 dB; a la izquierda del todo, sin puerta): donde cubre la zona, lo que no llega
    a ese nivel se calla (con 6 dB de rodilla), para quitar el jaleo flojo; el botón lo marca
    con ⊓. Y **Afinar** (No, Semitonos o Escala; el botón lo marca con ♪): de lo que hay en la
    zona, cada pico del espectro (lo tonal) se lleva con sus frecuencias de alrededor a la nota
    más cercana, con la fase seguida de un tramo al siguiente; lo que no es pico (ruido, soplidos,
    golpes) se quita: suena «autotuneado» y limpio. La afinación de referencia es la del resto de
    la canción (por si no está a La 440); con Escala, la nota más cercana de la escala de su
    tonalidad original (la guardada en ChordBook o, si no, la sacada del audio). Pulsar una zona (su recuadro o su botón de abajo, con su color) la hace sonar o
    callar; las elegidas se suman (sin ninguna, suena todo). Con el **−** de su botón, en cambio,
    **resta**: lo suyo, en su capa, se quita de lo que suena (una zona de todo y otra de golpes
    encima que resta: eso sin la batería); si solo hay zonas que restan, se quitan de todo. Cada
    zona, pues: suena (1), no cuenta (0) o resta (−1); la que resta va rayada en el mapa y
    tachada abajo, y pulsarla la deja en 0. Un recuadro se mueve
    arrastrándolo, se estira por sus bordes y esquinas y se quita sacándolo del plano (o con el
    botón derecho); todo va de casilla en casilla (una como poco). En el radar, lo que se
    marca dando la vuelta por detrás se parte en dos recuadros de la misma zona. **Rumbos**:
    la rosa de botones (NO N NE / O Todo E / SO S SE) marca de una vez un rumbo (o toda la
    vuelta) en las bandas encendidas (**Altos**, del Do8 arriba; **Medios**, del Do4 al Do8;
    **Bajos**, hasta el Do4; siempre alguna): una zona elegida con su nombre («NE», «N ·
    medios», «S · bajos y medios»…); el sur, a los dos lados. Si ya está, se oye o deja de
    oírse; con el + de una zona pulsado, va a esa zona; al pasar por encima, se ve dónde cae.
    Una zona puede tener varios recuadros (el + de su botón: el siguiente que se
    dibuje va a ella, p. ej. las dos guitarras abiertas a los lados); doble clic cambia el
    nombre y × la quita. **Volumen de cada zona** (de −18 a +12 dB, se guarda): el botón de dB
    de la zona abre un deslizador («0 dB» lo deja como estaba) y la rueda del ratón, encima de
    ese botón o de un recuadro, sube o baja de 1 en 1; sirve para sacar lo que está detrás o
    bajar un poco otra cosa. Con alguna zona subida, un limitador a la salida del motor no
    deja que sature (sin subidas no toca nada); donde se pisan zonas con volúmenes distintos,
    cuenta la media. **Juntar**: con dos zonas elegidas o más, las hace una sola (los
    recuadros de todas; el nombre y el volumen de la primera), p. ej. lo de fondo que se ha
    quedado repartido a los dos lados. «Invertir selección» hace sonar todo menos lo elegido
    (sin volúmenes) y «Oír todo» deja de elegir nada. **Aislar / Realzar**: lo no elegido se quita del todo o suena más
    bajo (al 20 %, unos -14 dB; se recuerda en el navegador).
    **Cada canción tiene sus zonas** (en `song.mix`, con su enlace de audio como las marcas de
    secciones: cada zona es un nombre, sus rectángulos `[izq, der, desde Hz, hasta Hz]` y su
    volumen si no es 0 y su capa si no es lo directo (`layer`: `amb`, `perc`, `harm`, `all`);
    también los cortes `fc`/`pc` de la rejilla de ayuda de antes, que ya
    no se usan pero se conservan): se guarda con la canción y se sincroniza; lo
    elegido es de la ventana. Las etiquetas de casillas de la versión anterior se leen como
    zonas (cada casilla, un rectángulo; las de una columna seguidas, juntas). El motor hace con
    los recuadros elegidos cuatro máscaras de frecuencia por posición (1025 × 64: directo
    sostenido, directo golpes, ambiente sostenido, ambiente golpes; cada zona, en las de su
    capa), con bordes suaves (1/6 de octava, 0,06 de posición) que, entre dos recuadros que se tocan, suman
    justo 1: sin agujero. **Mapa de calor**: mientras se escucha, el plano se va tiñendo por
    donde pasa el sonido (como una foto de larga exposición): salen las «manchas» de cada
    instrumento, que es lo que se recuadra. Lo calcula el motor con el mismo reparto que la
    separación, en tres capas (directo, ambiente y golpes) de 128 franjas (unas 14 por octava) por 96 posiciones (en los graves, donde una
    frecuencia de la FFT abarca varias franjas, se reparte entre ellas para que no queden
    vacías), y se guarda **solo en este navegador**, por enlace de audio (`chordbook.heat.…`,
    unos 48 KB: versión del cálculo, segundos escuchados y valores en base64): solo se hace en
    el ordenador y no va con la canción a la nube. Los de antes (dentro de la canción, 40 × 32)
    pasan al navegador al abrir la app, y la canción se sube sin ellos; los de rejillas más
    gruesas o de una sola capa (40 × 32, 64 × 48, 128 × 96) se pasan a la de ahora al leerlos,
    como lo directo.
    Se va juntando con lo de otras escuchas según los segundos de cada una; se guarda al cambiar
    de canción, al parar, al cerrar la ventana y, escuchando, como mucho una vez por minuto.
    «Rehacer mapa» lo borra para hacerlo de nuevo, y si cambia el cálculo (otra versión), el
    guardado no vale y se rehace solo. Al pulsar «Empezar», Chrome pide elegir la pestaña de ChordBook con su
    audio: ChordBook se queda en silencio y suena la ventana del mezclador, filtrado en tiempo
    real (unos 120 ms de retardo); al parar o cerrar la ventana, todo vuelve a sonar como
    siempre. El audio se pide sin los retoques de micrófono (cancelación de eco y ruido): con
    ellos, Chrome lo pasa a mono y chisporrotea; si aun así llega en mono, la ventana avisa.
    Tiene que ser otra ventana: si la pestaña se capturase a sí misma, se acoplaría. La app y la
    ventana se dicen su versión (`MIX_V`): si ChordBook se actualiza con la ventana abierta,
    la ventana se recarga sola para no mezclar formatos (una versión vieja no entiende lo que
    guarda la nueva y lo borraría); si la vieja es la app, la ventana avisa y no guarda nada
    hasta que se recargue. La app escucha a la ventana desde que arranca, así que una ventana
    abierta de antes sigue guardando aunque ChordBook se recargue; contesta solo la pestaña
    con el reproductor abierto. El motor
    (`js/sep.js`, en un AudioWorklet) trocea el audio en 1025 frecuencias 86 veces por
    segundo; en cada una, lo que suena igual (en fase) en los dos lados va a su sitio según el
    volumen de cada canal, y lo abierto (ecos, reverberación) se reparte entre los extremos.
    Sin zonas elegidas sale el audio tal cual. En los móviles y tabletas no hay captura de
    pestañas: el botón no sale; en Firefox o Safari sale apagado y avisa de que se abra en
    Chrome o Edge.
    **Pistas IA** (en la ventana del mezclador): separa la canción en batería, bajo, voz,
    guitarra, piano y otros con un modelo de IA (HTDemucs de 6 pistas, en ONNX, licencia MIT),
    todo en el navegador, sin mandar el audio a ningún sitio. «Descargar el modelo» se trae una
    vez unos 151 MB (el modelo, de Hugging Face, y el motor onnxruntime-web, de jsDelivr) y los
    guarda en la caché del navegador hasta «Borrar el modelo». Con el modelo, lo que suena se
    graba en su sitio de la canción (por dónde va el reproductor; al volver a un trozo, se encaja
    con lo ya grabado aunque la posición llegue unas décimas movida); «Separar lo escuchado»
    pasa lo que falte por el modelo en un worker (en trozos de 7,8 s que se solapan; se puede
    seguir escuchando). Con **tarjeta gráfica** (WebGPU, Chrome o Edge) va con ella, mucho más
    rápido (la primera vez baja su motor, unos 29 MB, el mismo de «voz principal y coros»); el
    modelo hace su iSTFT final en float64, que WebGPU no tiene, así que al cargarlo sus 342
    constantes en float64 se pasan a float32 en el sitio (sin cambiar el tamaño del archivo; da lo
    mismo, a 147 dB). Con dos tarjetas (la integrada y una dedicada, en portátiles), se pide la
    potente (`powerPreference: 'high-performance'`, también para voz y coros) y el aviso dice cuál
    se usa («con la tarjeta gráfica (NVIDIA)»); si aun así sale la integrada, es Windows quien la
    elige: Configuración → Sistema → Pantalla → Gráficos → Chrome/Edge → «Alto rendimiento», y
    reiniciar el navegador. Si el navegador da dos tarjetas distintas (al pedir la potente y la de
    poco consumo, `gpuList`), se usan las dos: en «Toda la lista», mientras una canción se separa en
    la potente, la siguiente ya grabada se separa a la vez en la otra (si falla en esa, vuelve a la
    cola y se sigue con una), y voz principal y coros va en la que esté libre; cada tarjeta mide lo
    suyo para el tiempo estimado («sep» y «sep2»). Si la tarjeta falla o da números inválidos, sigue con el procesador (con
    varios núcleos si la ventana está aislada; si no, uno, y así lo dice; bastante más lento): en
    esa ventana ya no lo vuelve a probar, pero al abrirla de nuevo sí; solo tras tres fallos
    seguidos lo deja con el procesador en ese navegador (y al ir bien con la tarjeta, se olvida). El tiempo estimado de
    «Toda la lista» aprende por separado con una y con otro. Las pistas se guardan en Opus (unos 3 MB por minuto, las 6), por enlace de
    audio, y se borran por canción o todas. «Sonar con las pistas»: donde ya están separadas,
    suenan ellas en vez de lo capturado (al compás del reproductor), cada una con su casilla y
    su volumen (doble clic o Alt: solo esa); las zonas, la afinación y los acordes van encima,
    así que sin batería ni voz los acordes salen más limpios. **Voz principal y coros** (debajo
    de las capas, con la canción ya separada): parte la capa de voz en dos, la principal y los
    coros (segundas voces), con un Mel-Band RoFormer «karaoke» (de aufr33 y viperx; la conversión
    para WebGPU de Project42, MIT, fijada y comprobada con su SHA-256) que va **con la tarjeta
    gráfica** (WebGPU: Chrome o Edge recientes; si no, lo dice y no se puede). Se descarga una vez
    (unos 490 MB a media precisión, o 950 MB si la tarjeta no la tiene) hasta «Borrar el modelo».
    En media precisión (f16), las entradas van con cada trama a la misma escala (el modelo normaliza
    cada banda, así que da lo mismo) para que las sumas de cuadrados no se desborden con una pista
    fuerte ni se queden en 0 en una banda casi en silencio; si aun así esa tarjeta da números
    inválidos (NaN), desde entonces se usa la versión completa (f32) y la ligera se borra.
    Saca la voz principal y los coros son lo demás de la voz; probado con multipistas de verdad
    (voz principal y coros grabados aparte), con los coros casi en el centro, que es cuando lo de
    separar por el estéreo se queda sucio: deja la principal mucho más limpia (unos 12 dB, frente
    a 4 dB por estéreo o 6–7 dB con el modelo de UVR más ligero). Un coro que no se distingue de
    una segunda voz principal (cantando solo, o igual de presente) se puede quedar en la principal.
    Se guardan con las capas (dos pistas más en Opus, detrás de las 6, que las versiones de antes
    no leen): van igual a la nube, a tus dispositivos y a los del grupo. Con ellas, en el
    mezclador y en el reproductor de ChordBook («Pistas») la 🎤 se cambia por **🎤 principal** y
    **🎶 coros**, que se quitan y se ponen como las demás (por ejemplo, la canción con solo los
    coros, o sin la principal para cantarla). En «Toda la lista», la opción **Voz principal y
    coros** lo hace a todas, con su estimación de tiempo. Para usar varios núcleos, la
    ventana del mezclador va aislada (`Document-Isolation-Policy`, que pone el service worker:
    GitHub Pages no deja poner cabeceras); sin eso va con uno solo, unas tres veces más lento.
    **En el móvil (y tus otros dispositivos)**: «Enviar a mis dispositivos» (en la ventana, con
    las pistas de la canción) las sube a tu cuenta de Firebase, de paso: la pestaña de ChordBook
    las sube (hace falta la copia en la nube con «Google (ChordBook)») a
    `users/{uid}/data/stems/items/{enlace}`, en trozos de 900 KB (`…/parts/{i}`), con las
    mismas reglas que la copia de la biblioteca (no hay que publicar nada nuevo). Los demás
    dispositivos de la cuenta se las bajan solos al abrir la app, al volver a ella o al poner
    una canción (como mucho cada 5 minutos) y avisan; a los 7 días, el primero que las ve
    caducadas las borra de la nube. Se asocian solas por el enlace de audio: en el reproductor
    sale **Pistas** (encendido de entrada) y la canción suena con ellas en vez de Spotify o
    YouTube, con su reloj, la barra, las secciones y el paso a la siguiente como siempre; cada
    pista se quita o se pone tocándola (mantenerla pulsada o doble toque: solo esa; otra vez, todas).
    Debajo, una línea de tiempo para moverse por la canción que marca en el color de acento dónde
    suenan las pistas puestas (los coros, por ejemplo, solo a ratos): se mide una vez por canción,
    decodificándolas poco a poco (Opus va a tasa fija: el tamaño de los paquetes no dice nada), y
    se guarda (`chordbook.stems.levels`, las 60 últimas). Los emojis de las pistas, posterizados y
    bañados del color de la canción (el de Spotify, más vivo; sin él, el de acento). Lo que no esté separado suena en silencio. Oírlas vale en cualquier navegador (Safari y Firefox incluidos, también en el
    móvil): si no decodifica Opus con WebCodecs, se usa libopus en WebAssembly
    ([opus-decoder](https://github.com/eshaz/wasm-audio-decoders), MIT, en `js/vendor/`, 88 KB
    que solo se cargan entonces). Solo separarlas necesita Chrome o Edge en el ordenador.
    **Separar toda la lista** (lo que hace «Toda la lista» para separar; separar tarda unas cinco
    veces lo que dura la canción): ChordBook va poniendo, enteras y desde el principio, las
    canciones de la lista que suena (el bolo o cancionero; con una canción suelta, toda la
    biblioteca) que aún no tienen pistas en este navegador, y cada una se separa al acabar, por
    orden; como mucho una grabada espera turno (la siguiente no empieza hasta que haya sitio:
    la memoria); mientras, el mezclador y el reproductor de ChordBook lo dicen («"X" ya está
    grabada y espera a que termine de separarse "Y" (unos N min)»). Mientras, ese dispositivo va por libre (no sigue ni cambia el reproductor de la
    cuenta), la pantalla no se apaga (Wake Lock) y una canción que no llega a sonar en 45 s se
    salta. El final se nota aunque Spotify no avise bien: si ya ha sonado hasta el final y vuelve al
    principio (parada o sonando), o se queda quieta al final, a los pocos segundos se da por acabada. Y como se sabe
    lo que dura, ahí se para sin esperar a Spotify; la ventana del mezclador también la da por
    acabada (y se la para a la app) en cuanto la tiene grabada entera o si pasa de sobra de lo que
    dura, y si la app no ha puesto la canción que pidió, se la vuelve a pedir. Tocar el reproductor de ChordBook (play, pausa, anterior, siguiente, cerrar) o «Parar
    la lista» la para; lo ya grabado se termina de separar. Con **Subir a la nube al terminar
    cada una**, cada canción separada se sube a la cuenta como *disponible* (`avail`: no se la
    bajan todos solos, sino quien la quiera; ver abajo).
    **Entre tus dispositivos (la cuenta)**: con la nube «Google (ChordBook)», cada navegador
    apunta qué pistas tiene en `users/{uid}/data/stems/devs/{dispositivo}` (`{ label, kind,
    audios, kara, at }`; kara: las que tienen la voz en principal y coros, como `kara` en las subidas), renovado cada 4 minutos con la app a la vista). Al poner una canción que aquí
    no tiene pistas (con «Pistas» encendido): si están subidas, se bajan; si no, pero otro de
    tus dispositivos las tiene, se piden en `…/stems/asks/{enlace}` (`{ audio, title, by, label,
    at, done }`): el botón dice «Pistas…» y, en cuanto ChordBook está abierto en el que las
    tiene, las sube (como disponibles) y marca la petición contestada (`done`, `from`); aquí se
    bajan (aunque sea al volver a abrir la app) y la petición se borra. Si en un minuto nadie
    contesta, se avisa de que siguen pedidas. Si aquí ya están pero sin la voz en principal y coros,
    y en la nube o en otro dispositivo están con ellos, se vuelven a bajar (o se piden, con `kara`,
    solo a los que las tienen así); al separar los coros, si se suben a la nube, se suben otra vez y llegarán cuando ChordBook esté abierto allí; las
    peticiones duran 7 días. Lo subido así se queda 7 días para los demás (se lo bajan sin
    pedir). Todo va bajo `users/{uid}/data/`: no hay reglas nuevas que publicar.
    **Con tu grupo (como un torrent)**: con **Ajustes → Compartir pistas con mis grupos**
    (por dispositivo), cada uno dice en sus grupos online qué canciones del grupo tiene
    separadas (`chordbook_groups/{id}/stems/{dispositivo}`, renovado cada 4 minutos con la app
    a la vista: quien lleva más de 6 sin dar señales, no cuenta). Al poner una canción del
    grupo que aquí no está separada, si alguien con la app abierta la tiene, se piden solas y
    él las da sin preguntar: el botón **Pistas** va diciendo el tanto por ciento y, al llegar,
    la canción suena con ellas. Van de un dispositivo a otro por WebRTC (un canal de datos;
    Firestore solo para encontrarse: `…/p2p/{petición}` con la oferta y la respuesta enteras,
    y un servidor STUN de Google); si a los 12 s no avanza (redes que no dejan) o el navegador
    no tiene WebRTC, por la nube en trozos (`…/p2p/{petición}/parts/{i}`), que quien las pidió
    borra al llegar. En un ensayo, con todos en la misma wifi, una canción de 3 minutos (unos
    9 MB) llega en segundos. Hay que publicar las reglas nuevas de `firebase/firestore.rules`.
  - **Secciones en el audio**: con «Secciones» se marca dónde empieza cada sección: con la
    canción sonando, «Marcar» guarda el momento de la sección elegida y pasa a la siguiente;
    luego se afina con − y + (medio segundo), se escucha desde la marca o se quita. Las marcas
    van con la canción y su enlace (si se cambia el enlace, dejan de valer). Con ellas,
    mientras suena: la sección se resalta y la hoja va a ella (si se mueve a mano, espera un
    poco; en el modo continuo, con el teleprompter en marcha manda él); el mástil enseña los
    acordes de esa sección (y la escala si es un instrumental); y las secciones ocultas en la
    canción, el bolo o el cancionero se saltan (si lo que queda está oculto, la canción acaba
    ahí y pasa a la siguiente). Mientras se marca se oye todo.
  - **Ayuda de mástil**: enseña los acordes de **la sección que se está leyendo** (la del centro
  de la pantalla; al principio de la hoja, la primera, y al final, la última), con su nombre
  encima; con el audio marcado por secciones, la que suena. Con guitarra
  muestra un diagrama de cada acorde de esa sección; al tocarlo pasa a otra posición
  (abierta, cejilla, más arriba en el mástil…). Los acordes repetidos salen una sola vez. Con bajo,
  un solo mástil con las notas de todos los acordes de la sección, cada una con el color que
  tiene en la partitura, y tres variantes: *Nota*, *Nota y quinta* y *Arpegio*. Los mástiles
  llevan el número de cada traste. El panel sigue al desplazamiento y
  a la transposición. En las **pausas instrumentales** del modo continuo, quien usa la ayuda
  de guitarra ve la **escala** sobre el mástil en lugar de los acordes; «Escala» la enseña en
  cualquier momento. La escala es **de la canción**: por defecto, la pentatónica de su tono
  (menor o mayor); se cambia tocando su nombre (raíz y tipo: pentatónicas, blues, mayor,
  menor, menor armónica, dórica, mixolidia) y se transpone con la canción.
- **Remix Studio** (en cada canción, el botón «Remix Studio» de la fila de «Ver como»; también en
  `#/remix/<id>`): otra forma de la canción. **Marcas**: «Marcar aquí» pone una donde va la canción
  (sonando o en pausa; tocando la barra se va a cualquier sitio); se numeran por orden de tiempo
  (1, 2, 3…) y se ajustan de medio en medio segundo o se quitan. Las secciones marcadas en el
  reproductor también valen (las repetidas, con su número: «Estribillo 2»). **Versiones**: cada una
  es una lista de tramos, de un punto a otro (el inicio, una marca, una sección o el fin), que se
  suben, bajan, repiten (⧉) o quitan; «Añadir» ofrece los tramos de un punto al siguiente y un
  tramo libre. **Escuchar la versión** la toca seguida, con una barra con sus tramos para saltar.
  **Con las pistas separadas**, si las hay en el dispositivo: dos reproductores de pistas se turnan
  (un tramo cada uno) y en cada cambio se superponen, el que acaba un poco después de su marca y el
  que empieza un poco antes, cruzando los volúmenes (igual potencia) con el reloj del audio, durante
  el **fundido** elegido (de 0 a 6 s, 1,5 por defecto; nunca más de la mitad de un tramo, y sin
  fundido si dos tramos van seguidos en la canción). **Con el enlace** (Spotify o YouTube, en el
  reproductor de ChordBook): salta al tramo siguiente al llegar al final del que suena; con YouTube
  baja y sube el volumen alrededor del salto, con Spotify el salto es seco (no deja cambiar el
  volumen). Si hay las dos cosas, se elige con cuál; se recuerda. Las marcas y las versiones se
  guardan en la canción (`remix`, se sincronizan con ella). La lógica está en `js/remix.js`
  (puntos, tramos, plan con fundidos, volumen en cada momento) y el motor con pistas en
  `js/remix-player.js`.
- **En el coche**. *Botones multimedia* (los del volante por Bluetooth, los de los auriculares y los
  de la pantalla bloqueada): ChordBook le dice al sistema qué suena (título, artista y la lista: «La
  Tregua · 15 de 41», con la barra de tiempo) y qué hacer con cada botón: play y pausa, **siguiente** y
  **anterior** de la lista (anterior, pasados 4 s, vuelve al principio de la canción) y ±10 s. Antes
  los recibía el reproductor de Spotify incrustado y «siguiente» hacía cosas raras: el navegador manda
  los botones al marco donde suena algo, y ahora la página tiene algo sonando (un silencio en bucle,
  mientras suena la canción), así que llegan a ChordBook. Con las pistas separadas o lo sintetizado
  también salen los controles en la pantalla bloqueada. *Modo coche* (🚗 en el reproductor, o Ajustes →
  Modo coche): pantalla completa y oscura con lo que suena, la sección, la siguiente de la lista, la
  barra de tiempo y cinco botones enormes (anterior, −10 s, play/pausa, +10 s, siguiente); con pistas,
  «🎤 Quitar la voz» (para cantar); y «Seguir con la siguiente». En horizontal, lo que suena a la
  izquierda y los botones a la derecha. La pantalla no se apaga mientras está abierto. *Que se abra
  solo* (Ajustes → Modo coche, apagado por defecto): **al enchufar el cargador** (con ChordBook abierto;
  el navegador avisa cuando empieza a cargar) o **al ir en coche** (a más de 20 km/h dos veces seguidas,
  con la ubicación del móvil, solo con ChordBook delante y sin guardarla ni mandarla). Una web no puede
  saber si el móvil está conectado al coche por Bluetooth o a Android Auto, por eso estas dos pistas.
  Si se sale a mano, no se vuelve a abrir solo hasta el próximo enchufe o, por la velocidad, en media
  hora. **Android Auto**: solo admite apps nativas de Android (no webs ni apps instaladas desde el
  navegador); con Android Auto, los botones del volante van a la última app de música compatible (la
  de Spotify, por ejemplo), no a ChordBook. Está en `js/car.js`.
- **Móvil en horizontal**: con poca altura, el reproductor va en una columna a la derecha (de arriba
  abajo, con su propio scroll) y la pantalla sigue a su izquierda; plegado (⌄), vuelve a ser una barra
  abajo y deja todo el ancho. Cabecera, pestañas y botonera más bajas. Con el panel de al lado
  (pantallas de 900 px o más), más ancho y con scroll.
- **Copia de seguridad**: Ajustes → «Exportar copia». Un único `chordbook-AAAA-MM-DD.json`
  con todo: canciones, cancioneros, bolos, grupos y sus ajustes. «Importar…» acepta ese .json y
  deja elegir entre **combinar** (añade lo que falta y actualiza lo que sea más reciente; no
  borra nada) o **reemplazar todo** (con una segunda confirmación que dice qué se borrará).
  También importa canciones `.cho`/`.txt` sueltas y los .zip de copias anteriores.
- **Importar de webs de acordes** (en el PC): Ajustes → Datos tiene un botón «A ChordBook» que
  se arrastra a la barra de marcadores del navegador. En la página de una canción de Ultimate
  Guitar, La Cuerda o Cifra Club, se pulsa el marcador y se abre ChordBook con la canción en el
  editor (título, artista, secciones y acordes) para revisarla y guardarla; si ya la tienes, lo
  dice. En cualquier otra web vale seleccionando antes el texto (acordes y letra). La canción
  viaja en la dirección (`#/import/…`): no pasa por ningún servidor. El código está en
  `js/grab.js`. El editor entiende también «[Intro] G D Em C» (sección con sus acordes).
- **Eliminar**: la papelera junto al buscador en la lista de canciones o de cancioneros (aparece una
  papelera por fila), «Eliminar» en el editor de la canción o en el menú del cancionero.
  Siempre se pide confirmación: al borrar una canción se avisa de en qué cancioneros está
  (se quita de ellos); al borrar un cancionero sus canciones no se borran. Con la copia en
  la nube conectada, el borrado llega también a los demás dispositivos.

Los sostenidos y bemoles se escriben según la armadura de la tonalidad (`Ab` → `G#` en Mi
mayor; `A#` → `Bb` en Fa mayor). El botón `♯♭` del visor y del editor
cambia entre «según la tonalidad», «siempre sostenidos» (`Eb` → `D#`) y «siempre bemoles»
(`F#` → `Gb`); es un ajuste del dispositivo, como la notación. Cada una de las 12 notas tiene su propio color y los
acordes se muestran como chips de ese color (en `D/F#` el bajo lleva el suyo).

## App instalable (PWA)

ChordBook se puede instalar como una app y funciona **sin conexión**: un *service worker*
guarda en el dispositivo todos los archivos de la app (los datos ya viven en el navegador).
Los datos se guardan en IndexedDB, no en `localStorage`: este último tiene ~5 MB por
dominio y se comparte con FinanceApp (mismo `diegoclindsey.github.io`), así que podía decir
«sin espacio» con muy pocas canciones. Lo que hubiera en `localStorage` se migra solo al
abrir la app. Con varias pestañas abiertas, un cambio en una se refleja en las demás.
- **Android / Chrome / Edge**: Ajustes → «Instalar app» (o el aviso del navegador).
- **iPhone / iPad**: en Safari, Compartir → «Añadir a pantalla de inicio» (Ajustes lo
  explica).

Cuando se publica una versión nueva, la app lo avisa arriba con «Actualizar»; no se recarga
sola para no cortar una canción. Si se cierra el aviso, se aplica al volver a abrirla.

## Copia en la nube

Pantalla «Copia en la nube» (icono de nube en la portada). Se conecta **Google
(ChordBook)**, **Dropbox** o **Google Drive** y la biblioteca (canciones, cancioneros, bolos y grupos) se sube sola tras cada cambio,
al abrir la app y cada minuto mientras está abierta. Si se edita en dos dispositivos, se
fusiona canción a canción y cancionero a cancionero (gana la edición más reciente) y los
borrados no resucitan. El tema, la notación y el tamaño de letra son de cada dispositivo; el
reproductor (qué lista, qué canción y por dónde) sigue en todos.

- **Conflictos**: si la misma canción, cancionero o bolo se cambió en los dos sitios desde
  la última sincronización (o se editó en uno y se borró en otro), no se sube ni se aplica
  nada: la pantalla avisa «Hay cambios por decidir» y se abre una comparación con las
  diferencias (campos y líneas de letra, «En este dispositivo» frente a «En la nube») para
  elegir, elemento a elemento, qué versión queda. Lo que no está en conflicto se fusiona
  como siempre.
- **Cargar de la nube / Guardar en la nube**: botones de la misma pantalla para quedarse
  entera con una de las dos fuentes. Antes de aplicar, muestran las diferencias y dejan
  conservar la otra versión en lo que se quiera.

- **Google (ChordBook)**: proyecto de Firebase propio (`chordbook-4b905`, config en
  `CLOUD_CONFIG.firebase`; la *apiKey* de Firebase es pública por diseño, lo que protege son
  las reglas). Solo entran las cuentas de Google de la **lista blanca** (`access/{correo}`);
  a las demás se les avisa «no tiene acceso» (o «solicitud pendiente») y no se conectan.
  Guarda en `users/{uid}/data/chordbook` (troceado en `chordbook_part_N` si pasa de
  ~300 KB). Las subidas son transacciones con comprobación de revisión. La sesión no caduca.
- **Dropbox**: OAuth con PKCE y *refresh token*; la conexión no caduca. Solo ve la
  carpeta de la app (`Aplicaciones/<nombre de la app>/chordbook.json`).
- **Google Drive**: permiso `drive.file` (solo el `ChordBook.json` que crea la app).
  Google da acceso por 1 hora a apps sin servidor; después hay que pulsar «Reconectar».
  Mientras tanto los cambios se guardan en el dispositivo.

Para activar Dropbox o Drive hay que registrar la app en cada servicio una vez y poner su identificador
público en `js/cloud-config.js` (no son secretos).

### Firebase (Google) y administración

Las reglas están en [`firebase/firestore.rules`](firebase/firestore.rules). Puesta en marcha
del proyecto, una vez, en <https://console.firebase.google.com/>:

1. *Authentication → Sign-in method*: activa **Google** (y nada más).
2. *Authentication → Settings → Authorized domains*: añade `diegoclindsey.github.io`
   (`localhost` ya viene).
3. *Firestore Database → Create database* (modo producción, p. ej. `europe-west1`).
4. *Firestore → Rules*: pega `firebase/firestore.rules` y *Publish*.
5. *Firestore → Data*: crea la colección `access` con un documento cuyo ID sea tu correo
   en minúsculas y el campo `admin` (boolean) = `true`. Es el primer administrador.
6. Opcional: en Google Cloud → *Credenciales*, restringe la *Browser key* a
   `https://diegoclindsey.github.io/*` y a las APIs Identity Toolkit, Token Service y
   Cloud Firestore.

Con eso, Ajustes muestra **Administración** a los administradores (con un
punto rojo y el número si hay solicitudes):
- **Solicitudes**: cuentas que han pedido entrar (quién lo pide y para qué grupo). Aceptar
  les da acceso; rechazar borra la solicitud.
- **Con acceso**: dar acceso a un correo (opcionalmente como administrador), hacer o quitar
  administrador y quitar el acceso. Nadie puede quitarse a sí mismo. Quien pierde el acceso
  deja de sincronizar, pero conserva lo que tenga en su dispositivo.

### Grupos online

Con «Google (ChordBook)» conectado, un administrador puede crear un grupo **online**
(«Nuevo grupo» → «Dónde: Online») o pasar a online uno que ya tenga (menú ⋮ del grupo →
«Pasar a online», pide el correo de cada integrante; se puede dejar en blanco y ponerlo
luego en su ficha: sin correo, ese integrante no ve el grupo). Vive en `chordbook_groups/{id}` y
**solo lo ven sus integrantes**: cada uno tiene asociado el correo de su cuenta de Google y,
al entrar con ella, ve el grupo y se ve como su integrante («yo»), sin elegir nada.

- **Admin del grupo**: añade y quita integrantes, cambia instrumentos, nombre y permisos, y
  puede borrar el grupo (desaparece para todos). Siempre queda al menos uno.
- **Integrante con permiso de edición** («Puede editar»): crea, cambia y borra canciones,
  cancioneros y bolos del grupo. **Sin él**, solo los ve (si cambia algo, no se guarda y se
  deshace).
- **Mover cosas al grupo**: un cancionero o bolo cuyo grupo es online pasa al grupo con todo
  lo que lleva (sus canciones; en un bolo, también sus cancioneros). Basta con elegir el grupo
  en el cancionero o el bolo, o crear el bolo desde la página del grupo; al pasar un grupo a
  online se mueven sus bolos y cancioneros. Lo que se añada después a algo del grupo también
  se mueve. Lo movido sale de la copia personal y se marca con el nombre del grupo. Se guarda
  en `chordbook_groups/{id}/items/{id}`; si dos cambian lo mismo, gana el último.
- Al poner un correo sin acceso a ChordBook: si quien lo pone es administrador, se le da
  acceso; si es admin del grupo, se crea una solicitud que aparece en «Administración».
- Los cambios llegan a los demás al momento mientras tienen la app abierta. Sin conexión
  se ve la última copia; al desconectar la cuenta, los grupos online se quitan del dispositivo.
- **Calendario** (la pestaña Agenda, o «Agenda del grupo» en un grupo): cuadrícula del mes con los bolos (ahora con hora opcional) y los ensayos, y debajo lo
  próximo o lo del día que se toque. Se filtra por grupo (se recuerda en el dispositivo).
  Los días se realzan: un **bolo** llena el día de color, un **ensayo** lo bordea en verde (una
  propuesta, en amarillo discontinuo) y una **ausencia** raya el fondo en rosa. Al marcar una
  ausencia, el tramo que eliges va en rojo. La lista de debajo es solo de bolos y ensayos; al tocar
  un día, una línea dice quién no está.
  Al tocar un día (de hoy en adelante) salen **«Marcar ausencia»** y **«Proponer ensayo»**.
- **Ensayos**: quien puede editar propone uno con **varias opciones** de día y hora (más
  lugar, duración, repertorio y nota). Cada integrante marca en cada opción «Puedo» o «No
  puedo» (aunque solo pueda ver); por los que no tienen correo responde quien edita.
  - **Convocados**: por defecto, todo el grupo; al proponerlo o cambiarlo se quita o añade a
    quien haga falta. Solo cuentan sus respuestas.
  - Se **confirma solo** en la primera opción en la que pueden todos los convocados, y vuelve a
    propuesta si alguien deja de poder.
  - **Cerrar a mano**: quien edita puede cerrar cualquier opción aunque no puedan todos («Cerrar
    aquí (pueden 2 de 3)»). Sale confirmado en la agenda y el aviso dice quién no puede o no ha
    respondido. «Reabrir» vuelve a esperar respuestas.
  - **Ausencias**: en el calendario, toca un día → «Marcar ausencia». Ese es el primer día; si
    son varios (vacaciones), toca el último. Abajo se elige a qué **grupos** afecta (por defecto,
    a todos en los que estás: un bolo con un grupo puede ser una ausencia para el otro) y el
    motivo (p. ej. una boda). Cada uno marca las suyas; con un solo grupo elegido, quien edita
    también las de los demás. En la página del grupo, «Editar mis ausencias» las lista (las de
    todos; quitas las tuyas, o todas si editas) y lleva al calendario para marcar otra.
    Salen en el calendario (el día rayado en rosa, todos los días que dura) y en la agenda; al proponer un
    ensayo se avisa de quién no está en esas fechas, y en el ensayo cuentan como «no puede»
    mientras no respondan otra cosa. Van con las respuestas (sin reglas nuevas).
  - **Disponibilidad por integrante**: una tabla con cada convocado y cada opción (✓, ✗ o sin
    responder) y cuántas puede cada uno.
  - Las respuestas van en `chordbook_groups/{id}/votes`.
- Los grupos online y lo que hay en ellos no van en la copia personal. Borrar un grupo
  online borra también lo de dentro.

### Comentarios

En una canción, «Comentarios» (junto a «Ver como») activa el modo comentar: se toca una línea
para comentarla, o «De toda la canción». Cada comentario se ve debajo de su línea (los de
toda la canción, arriba), también en el modo continuo y en el modo sesión. Tocarlo deja
cambiarlo o borrarlo, si se puede.

- **Públicos** (en **azul**): van con la canción y los ve cualquiera que la tenga. Los pone
  quien puede editarla.
- **Del grupo** (en **violeta**, con el nombre del grupo): solo se ven en sus cancioneros, bolos
  y sesiones. En un grupo online los pone **cualquier integrante**, aunque solo pueda ver; cada
  uno cambia los suyos, y quien puede editar también puede borrar los de otros. Van en
  `chordbook_groups/{id}/notes`.

### Modo sesión (teleprompter compartido)

Con «Google (ChordBook)» conectado, un cancionero o un bolo tiene el botón **«Sesión»**
(junto a «Empezar»): abre la hoja continua de todo el repertorio y muestra un **código QR** (y el código
de 6 letras, para compartir o copiar). Los demás se unen escaneándolo o con el botón **Sesión** de la
cabecera de la portada (o Ajustes → «Unirse a una sesión»); no necesitan tener las canciones (van dentro de la sesión
y no se guardan en su biblioteca).

- **Todos a la par**: empezar, pausar, cambiar el ritmo o mover la hoja a mano en cualquier
  dispositivo lo hace en todos. El avance va por el tiempo de cada canción (su duración o la
  estimada), así que cada uno puede tener su tamaño de letra, notación y pantalla y aun así
  van por la misma línea.
- Solo se escribe en Firebase al empezar, pausar, mover o cambiar el ritmo; el avance lo
  calcula cada dispositivo con un reloj común.
- El chip del código muestra cuántos hay conectados. Quien la crea puede, al salir,
  **terminarla para todos** (se borra) o solo salir.
- **Al día**: si alguien cambia una canción de la sesión (acordes, letra, voces, comentarios),
  le llega a todos sin salir y sin perder el sitio. La sube a la sesión quien la abrió o
  cualquier integrante de su grupo que tenga la versión nueva (también desde el editor, si
  fue su última sesión).
- **Volver**: si sales sin terminarla, la portada muestra un aviso «Sesión en marcha · Volver»
  mientras siga abierta, y el botón Sesión también ofrece volver a ella (o elegir otra).
- **Sin sesiones olvidadas**: una sesión que lleva **6 horas** sin que nadie la toque (empezar,
  pausar, mover o ritmo) se da por abandonada. Se borra al intentar entrar en ella, y la app
  borra al abrirse las que abriste tú y quedaron así. Terminarla borra también la lista de
  quién estaba dentro.
- Vive en `chordbook_sessions/{código}`; hace falta tener acceso a ChordBook.

### Menos lecturas y escrituras en Firebase

- La copia personal se guarda en partes estables (cada canción cae siempre en la misma) con
  una huella por parte. La parte 0 lleva solo la cabecera (con el estado del reproductor) y los
  borrados, así que una pausa o un cambio de canción reescribe una parte pequeña. Sincronizar sin cambios lee un solo documento; un cambio escribe solo
  la parte que lo contiene, y otro dispositivo lee solo las partes que no tiene ya guardadas.
  Las versiones anteriores de la app no leen este formato: hay que actualizar la app en todos
  los dispositivos.
- Los grupos online solo descargan lo que ha cambiado desde la última vez (lo borrado deja
  una marca), en lugar de todo el grupo cada vez que se abre la app.
- La comprobación de permisos de administración se hace como mucho cada 10 minutos.
- Las respuestas a ensayos y los comentarios de grupo se escuchan **solo cuando hacen falta**
  (al abrir la agenda, el calendario o una canción del grupo), no desde que se abre la app.
- El aviso de «Sesión en marcha» de la portada consulta la sesión como mucho cada 2 minutos.

### Dropbox

1. <https://www.dropbox.com/developers/apps> → *Create app* → *Scoped access* → *App folder*.
2. Pestaña *Permissions*: marca `files.content.read` y `files.content.write` → *Submit*.
3. Pestaña *Settings*:
   - *OAuth2 → Redirect URIs*: añade `https://diegoclindsey.github.io/ChordBook/`
     (y `http://localhost:8123/` para probar en local).
   - *Allow public clients (Implicit Grant & PKCE)*: *Allow*.
4. Copia el *App key* en `dropboxAppKey`.

Se puede reutilizar la app de Dropbox que ya tengas para FinanceApp: añade la *Redirect URI*,
permite PKCE y usa su *App key*. La copia quedará en la carpeta de esa app, junto a la de
FinanceApp (`chordbook.json`; no se pisan).

### Google Drive

1. <https://console.cloud.google.com/> → crea un proyecto.
2. *APIs y servicios → Biblioteca*: habilita **Google Drive API**.
3. *Google Auth Platform* (pantalla de consentimiento): tipo *Externo*. En *Acceso a datos*
   añade el permiso `.../auth/drive.file`. En *Público*, deja la app en *Prueba* y añade tu
   cuenta como usuario de prueba (o publícala: `drive.file` no exige verificación).
4. *Clientes → Crear cliente → Aplicación web*. En *Orígenes de JavaScript autorizados*:
   `https://diegoclindsey.github.io` (y `http://localhost:8123`). No hacen falta URIs de
   redirección.
5. Copia el *ID de cliente* en `googleClientId`.

## Formato

Se guarda como ChordPro (`[G]Hola mun[D]do`; la duración, con `{duration: 3:45}`), con tres extensiones:

```
{start_of_section: Estribillo}   inicio de sección
{start_of_hidden} … {end_of_hidden}   líneas ocultas
{lyric: Do Re Mi}                fuerza que la línea sea letra
```

## Desarrollo

**Después de cambiar cualquier archivo de la app, ejecuta `npm run sw`**: recalcula la
versión del *service worker* (un resumen del contenido de los archivos) para que los
dispositivos se actualicen. Si se olvida, `npm test` falla. Si se añade un archivo nuevo,
hay que añadirlo también a la lista `FILES` de `sw.js` (la prueba lo comprueba).

Sírvela con cualquier servidor estático (usa módulos ES y no funciona abriendo el archivo
directamente), por ejemplo `python3 -m http.server`. Para las pruebas: `npm test` (Node 20+ y `python3`): analizador, fusión, motor de sincronización y .zip.
