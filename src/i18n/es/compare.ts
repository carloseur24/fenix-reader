/**
 * Spanish messages — `compare` surface.
 * Keys keep their `compare.` prefix; merged by `./index`.
 */
export const compare = {
  'compare.kicker': 'Comparar',

  'compare.title': 'Fuentes en paralelo',

  'compare.paneCount': '{count} de 3 libros',

  'compare.linkMovement': 'Movimiento vinculado',

  'compare.linkHint':
    'Con el vínculo activo, cada panel que sigue mantiene el mismo progreso relativo. Desactívalo para mover cada libro por separado.',

  'compare.paneListLabel': 'Libros de esta comparación',

  'compare.kindEpub': 'EPUB',

  'compare.kindPdf': 'PDF',

  'compare.mainBook': 'Libro principal',

  'compare.source': 'Fuente',

  'compare.sourceAnnounce': 'El movimiento vinculado ahora sigue a {title}.',

  'compare.follow': 'Seguir',

  'compare.followPane': 'Seguir el movimiento de {title}',

  'compare.removePane': 'Quitar {title}',

  'compare.addPane': 'Añadir un libro',

  'compare.addHint': 'Elige otro libro de tu biblioteca.',

  'compare.paneLimit': 'El máximo es tres libros.',

  'compare.close': 'Volver al libro único',

  'compare.details': 'Gestionar libros',

  'compare.detailsHide': 'Ocultar libros',

  'compare.tabsLabel': 'Libros de esta comparación',

  'compare.tabLoading': 'Abriendo…',

  'compare.tabError': 'No disponible',

  'compare.tabEmpty': 'No disponible',

  'compare.progress': '{percent}% leído',

  'compare.paneRegion': 'Panel de lectura: {title}',

  'compare.loading': 'Abriendo {title}…',

  'compare.paneErrorTitle': 'No se pudo abrir {title}',

  'compare.paneMissingTitle': 'No se pudo abrir este libro',

  'compare.paneErrorBody':
    'Puede que se haya eliminado de este dispositivo o que el archivo esté dañado.',

  'compare.retry': 'Reintentar',

  'compare.paneEmptyTitle': 'Este libro no está disponible',

  'compare.paneEmptyBody': 'Puede que se haya eliminado de este dispositivo.',

  'compare.openSingle': 'Abrir solo este libro',

  'compare.backToLibrary': 'Volver a la biblioteca',

  'compare.emptyTitle': 'No hay nada que comparar',

  'compare.emptyBody':
    'Este enlace de comparación no nombra dos o tres libros de este dispositivo.',

  'compare.onlyPrimaryBody':
    'Solo uno de los libros de este enlace está disponible en este dispositivo, así que no hay nada que comparar.',

  'compare.invalidTitle': 'Ese enlace de comparación no es válido',

  'compare.invalidBody':
    'La comparación necesita dos o tres libros. El lector abrió el libro único.',
} as const;
