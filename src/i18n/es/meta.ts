/**
 * Spanish messages — `meta` surface.
 * Keys keep their `meta.` prefix; merged by `./index`.
 */
export const meta = {
  'meta.appName': 'fenixReader',

  'meta.defaultTitle': 'Sala de lectura',

  'meta.titleTemplate': '{title} · fenixReader',

  'meta.description':
    'Una sala de lectura offline: tu biblioteca de EPUB y PDF con un panel de estudio.',

  // The section label names the shelf as furniture; `shelf.title` ("Biblioteca")
  // is the collection and the page heading. Same word in both slots is the bug.
  'meta.sectionShelf': 'Estantería',

  'meta.sectionReading': 'Lectura',

  'meta.shelfTitle': 'Biblioteca · fenixReader',

  'meta.readTitle': 'Lectura · fenixReader',

  'meta.notFoundTitle': 'Página no encontrada · fenixReader',

  'meta.notFoundHeading': 'Esta página no está en la biblioteca.',

  'meta.notFoundBody': 'Abre la biblioteca y elige un libro.',

  'meta.notFoundBack': 'Volver a la biblioteca',
} as const;
