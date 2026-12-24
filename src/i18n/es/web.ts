/**
 * Spanish messages — `web` import surface.
 * Keys keep their `web.` prefix; merged by `./index`.
 */
export const web = {
  'web.importTitle': 'Importar de la web',

  'web.importSubtitle':
    'Pega la URL de un artículo público. La página se convierte en un libro limpio; su HTML nunca llega al lector.',

  'web.importFromUrl': 'Importar desde URL',

  'web.urlLabel': 'URL del artículo',

  'web.urlPlaceholder': 'https://ejemplo.com/articulo',

  'web.fetch': 'Obtener página',

  'web.fetching': 'Obteniendo…',

  'web.preview': 'Vista previa',

  'web.byline': 'Por {author}',

  'web.site': 'Sitio',

  'web.unknownAuthor': 'Autor desconocido',

  'web.words': '{count} palabras',

  'web.images': '{count} imágenes',

  'web.mode': 'Formato',

  'web.modeText': 'Texto',

  'web.modeTextHint': 'Markdown → EPUB, sin imágenes.',

  'web.modeRich': 'Enriquecido',

  'web.modeRichHint': 'EPUB con hasta {count} imágenes validadas.',

  'web.estimatedCost': 'Coste estimado de la IA: {cost}',

  'web.estimatedSize': 'Descarga estimada: {size}',

  'web.firstWords':
    'La IA limpia las primeras {count} palabras; el resto se conserva como texto legible.',

  'web.useAi': 'Limpiar con IA',

  'web.useAiHint': 'Una llamada envía el texto extraído, nunca la página.',

  'web.aiChecking': 'Comprobando la IA…',

  'web.aiUnavailable': 'La limpieza con IA no está disponible.',

  'web.importWithoutAi': 'Importar sin IA',

  'web.import': 'Importar',

  'web.cancel': 'Cancelar',

  'web.importing': 'Importando…',

  'web.importingProgress': 'Importando {current} de {total} — {phase}…',

  'web.phaseReading': 'leyendo la página',

  'web.phaseCleaning': 'limpiando el texto',

  'web.phaseImages': 'descargando imágenes',

  'web.phaseBuilding': 'construyendo el libro',

  'web.phaseSaving': 'guardando el libro',

  'web.legalNotice':
    'Importa solo páginas públicas que tengas permiso para leer. Uso personal; no redistribuir.',

  'web.robotsNotice':
    'robots.txt es una cortesía de mejor esfuerzo, no una garantía legal.',

  'web.robotsRefused':
    'El robots.txt de este sitio pide no importar esta página; importa una página que tengas permiso para leer.',

  'web.remaining': 'Quedan {count} importaciones web',

  'web.remainingUnlimited': 'Importaciones web disponibles',

  'web.errorInvalidUrl':
    'Introduce una URL pública http o https sin usuario ni contraseña.',

  'web.errorBlocked': 'Esa dirección es privada o reservada y no se puede importar.',

  'web.errorRobots':
    'El robots.txt de este sitio pide no importar esta página; importa una página que tengas permiso para leer.',

  'web.errorEmpty':
    'Esta página tiene muy poco texto para importarla. Puede ser un muro de pago o de inicio de sesión.',

  'web.errorTooLarge': 'Esa página es demasiado grande para importarla.',

  'web.errorUnsupported': 'Esa dirección no devolvió una página HTML legible.',

  'web.errorNetwork': 'No se pudo alcanzar la página. Inténtalo de nuevo.',

  'web.errorTimeout': 'La página tardó demasiado en responder. Inténtalo de nuevo.',

  'web.errorRateLimited':
    'Demasiadas peticiones de páginas. Espera un minuto e inténtalo de nuevo.',

  'web.errorCost': 'La estimación supera el límite de importación. Importa sin IA.',

  'web.errorBuild': 'No se pudo importar el artículo. Inténtalo de nuevo.',

  'web.errorAi': 'La limpieza con IA falló, así que se usó la importación heurística.',

  'web.errorImages': 'Algunas imágenes no se pudieron importar; se conservó el texto.',

  'web.imported': 'Se importó “{title}”.',
} as const;
