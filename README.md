# ChordBook

Libro de acordes y letras pensado para móvil y tablet, para usarlo en directo.
Es una web estática sin dependencias: las canciones se guardan en el navegador.

## Uso

- **Biblioteca**: busca, crea, importa (`.json`, `.txt`, `.cho`) y exporta canciones y cancioneros.
- **Cancioneros**: agrupa canciones en listas ordenadas (un concierto, un repertorio…).
  Una misma canción puede estar en varios y cada cancionero decide su tono y qué secciones
  se ven (botón de capas en el visor), sin tocar la canción ni los demás cancioneros. Si no
  se elige un tono en el cancionero, se usa el de la canción. Dentro de un cancionero el
  visor tiene botones de anterior/siguiente.
- **Visor**: secciones plegables, transposición por semitonos, cambio entre notación
  americana (C D E) y latina (Do Re Mi), tamaño de letra, modo día/noche. La pantalla
  no se apaga mientras se muestra una canción.
- **Editor**: pega la canción en texto plano (acordes encima de la letra) o en ChordPro.
  Cada línea se clasifica sola como letra, acordes o sección y se reescribe al formato
  estándar. En «Revisar líneas» se corrige el tipo de cada línea, se ocultan líneas o
  secciones enteras sin borrarlas y se insertan secciones.

Los sostenidos y bemoles se escriben según la armadura de la tonalidad (`Ab` → `G#` en Mi
mayor; `A#` → `Bb` en Fa mayor). Cada una de las 12 notas tiene su propio color.

## Formato

Se guarda como ChordPro (`[G]Hola mun[D]do`), con tres extensiones:

```
{start_of_section: Estribillo}   inicio de sección
{start_of_hidden} … {end_of_hidden}   líneas ocultas
{lyric: Do Re Mi}                fuerza que la línea sea letra
```

## Desarrollo

Sírvela con cualquier servidor estático (usa módulos ES y no funciona abriendo el archivo
directamente), por ejemplo `python3 -m http.server`. Para las pruebas: `npm test` (Node 20+).
