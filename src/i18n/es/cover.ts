/**
 * Spanish messages — `cover` surface.
 * Typed against the English keys so a missing or extra key fails the build.
 */
import type { CoverMessageKey } from '../en/cover';

export const cover: Record<CoverMessageKey, string> = {
  'cover.title': 'Estudio de portada',

  'cover.change': 'Cambiar portada',

  'cover.sourceLabel': 'Origen de la imagen',

  'cover.sourceUpload': 'Subir',

  'cover.sourceLink': 'Enlace',

  'cover.upload': 'Subir una imagen',

  'cover.link': 'Usar un enlace de imagen',

  'cover.online': 'Open Library',

  'cover.firstPage': 'Página del PDF',

  'cover.generate': 'Generar',

  'cover.chooseImage': 'Elegir una imagen',

  'cover.dropImage': 'Arrastra una imagen aquí o elige una de tu dispositivo',

  'cover.acceptedTypes': 'JPEG, PNG, WebP, GIF o AVIF · hasta 12 MB',

  'cover.urlLabel': 'Dirección de la imagen',

  'cover.urlPlaceholder': 'https://ejemplo.com/portada.jpg',

  'cover.load': 'Cargar imagen',

  'cover.loading': 'Cargando imagen…',

  'cover.searchLabel': 'Buscar en Open Library',

  'cover.search': 'Buscar',

  'cover.searching': 'Buscando…',

  'cover.noResults': 'No se encontraron portadas.',

  'cover.resultsCount': 'Resultados: {count}',

  'cover.attribution': 'Portadas de Open Library',

  'cover.useFirstPage': 'Usar la primera página de este PDF',

  'cover.generating': 'Generando…',

  'cover.shuffle': 'Cambiar estilo',

  'cover.preview': 'Vista previa',

  'cover.zoom': 'Zoom',

  'cover.rotate': 'Girar',

  'cover.reset': 'Restablecer',

  'cover.brightness': 'Brillo',

  'cover.contrast': 'Contraste',

  'cover.saturation': 'Saturación',

  'cover.highlights': 'Altas luces',

  'cover.shadows': 'Sombras',

  'cover.sharpen': 'Nitidez',

  'cover.vignette': 'Viñeta',

  'cover.save': 'Guardar portada',

  'cover.saving': 'Guardando…',

  'cover.saved': 'Portada guardada.',

  'cover.noSource': 'Elige o enlaza una imagen para ver la vista previa.',

  'cover.imageInfo': '{width} × {height} px · {type}',

  'cover.replace': 'Cambiar imagen',

  'cover.close': 'Cerrar',

  'cover.closeStudio': 'Cerrar el estudio de portada',

  'cover.warningLowRes':
    'La imagen mide solo {width} × {height} px; puede verse borrosa al tamaño de la portada.',

  'cover.warningWide':
    'La imagen es muy ancha; se recortarán los lados al formato 2:3 de la portada.',

  'cover.warningTall':
    'La imagen es muy alta; se recortarán arriba y abajo al formato 2:3 de la portada.',

  'cover.errorUrlEmpty': 'Escribe la dirección de una imagen.',

  'cover.errorUrlInvalid': 'Esa dirección no es una URL válida.',

  'cover.errorUrlScheme': 'Solo se admiten direcciones http y https.',

  'cover.errorUrlCredentials':
    'No se permiten direcciones con nombre de usuario o contraseña.',

  'cover.errorUrlInsecure': 'Esta página es segura, así que la imagen debe usar https.',

  'cover.errorNetwork':
    'No se pudo descargar la imagen. Es probable que el sitio no permita descargas desde otras páginas (CORS). Guarda la imagen y súbela desde tu dispositivo.',

  'cover.errorStatus': 'El sitio respondió con HTTP {status}.',

  'cover.errorTimeout': 'La descarga tardó demasiado. Inténtalo de nuevo.',

  'cover.errorNotImage': 'Ese archivo no es una imagen compatible.',

  'cover.errorSvg': 'Los SVG no son compatibles. Usa JPEG, PNG, WebP, GIF o AVIF.',

  'cover.errorTooLarge': 'Esa imagen es demasiado grande. El límite es 12 MB.',

  'cover.errorPixels': 'Esa imagen tiene demasiados píxeles. Prueba con un archivo más pequeño.',

  'cover.errorDecode':
    'No se pudo leer esa imagen. Puede estar dañada o usar un formato no compatible.',

  'cover.errorCanvas': 'Este navegador no pudo preparar la vista previa de la portada.',

  'cover.errorPdf': 'No se pudo leer la primera página de este PDF.',

  'cover.errorLookup': 'La búsqueda en Open Library falló. Inténtalo de nuevo.',

  'cover.errorEmptyLookup': 'Escribe un título, autor o ISBN para buscar.',

  'cover.errorSave': 'No se pudo guardar la portada. Inténtalo de nuevo.',
};
