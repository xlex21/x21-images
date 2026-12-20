# X21 Images

App web instalable (PWA) para crear imágenes de marcador de la X21 League. Funciona en Android y en iPhone, también sin internet.

## Archivos

```
x21-images/
├── index.html        página principal
├── styles.css        diseño
├── manifest.json     datos para instalarla como app
├── sw.js             service worker (funciona sin internet)
├── .nojekyll         para que GitHub Pages sirva todo tal cual
├── js/               código (app, dibujo del marcador, base de datos)
├── fonts/            Montserrat (incluida, no se descarga de internet)
└── icons/            iconos con el escudo de X21
```

## 1. Publicar en GitHub Pages

1. Entra en github.com con tu cuenta y pulsa **New** (nuevo repositorio).
2. Ponle de nombre `x21-images`, déjalo en **Public** y pulsa **Create repository**.
3. En la página del repositorio vacío, pulsa **uploading an existing file**.
4. Descomprime el zip en tu PC y arrastra **todo el contenido de la carpeta `x21-images`** (los archivos y las carpetas `js`, `fonts` e `icons`, no la carpeta en sí) a la ventana de GitHub.
5. Abajo pulsa **Commit changes**.
6. Ve a **Settings → Pages**. En *Source* elige **Deploy from a branch**, rama **main**, carpeta **/ (root)**, y pulsa **Save**.
7. Espera 1–2 minutos y recarga esa página. Aparecerá la dirección, algo como:
   `https://TU-USUARIO.github.io/x21-images/`

Importante: `index.html` tiene que quedar en la raíz del repositorio, no dentro de otra carpeta.

### Actualizar la app más adelante

Sube los archivos nuevos encima de los viejos. Cambia también la línea `const VERSION = 'x21-images-v1.0.0';` de `sw.js` (por ejemplo a `v1.0.1`). Al abrir la app saldrá el aviso «Hay una versión nueva → Actualizar».

## 2. Instalar en Android (Chrome)

1. Abre la dirección de GitHub Pages en **Chrome**.
2. Toca el menú **⋮** (arriba a la derecha) → **Instalar aplicación** (o «Añadir a pantalla de inicio»).
3. Confirma con **Instalar**. El icono de X21 aparece en el escritorio y se abre a pantalla completa.

## 3. Instalar en iPhone (Safari)

1. Abre la dirección en **Safari** (tiene que ser Safari).
2. Toca el botón **Compartir** (cuadrado con flecha hacia arriba).
3. Baja y toca **Añadir a pantalla de inicio** → **Añadir**.
4. Ábrela siempre desde ese icono, no desde Safari.

## Uso rápido

1. **Escudos**: elige uno o varios PNG, corrige los nombres, revisa el color propuesto (y añade un secundario si quieres) y pulsa **Guardar**. Si el escudo tiene fondo blanco, pulsa **Quitar fondo blanco**.
2. **Inicio**: elige foto, clubes y escribe los goles, uno por línea: `King 0'`, `Cold 45+2'`. El marcador se calcula solo; si lo cambias a mano, el botón **Automático** lo devuelve a la cuenta de líneas.
3. **Crear** guarda la imagen en el historial. **Guardar** la descarga (en iPhone abre la hoja de compartir: «Guardar imagen» la manda a Fotos). **Compartir** abre la hoja del sistema para Discord, WhatsApp, etc.
4. **Historial**: guardar, compartir, volver a editar o borrar cada imagen.

## Copias de seguridad

Los datos se guardan solo en el móvil (IndexedDB). Safari en iPhone puede borrarlos si no abres la app durante varios días. Usa **Escudos → Exportar copia** de vez en cuando y guarda el archivo `.json` en Archivos, Drive o similar. La app te avisa si pasan más de 7 días sin copia. Para recuperar los datos: **Importar copia** (no borra nada; añade y actualiza).
