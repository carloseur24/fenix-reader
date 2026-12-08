/**
 * Spanish messages — `shelf` surface.
 * Keys keep their `shelf.` prefix; merged by `./index`.
 */
export const shelf = {
  'shelf.title': 'Biblioteca',

  'shelf.kicker': 'Tu biblioteca',

  'shelf.emptyTitle': 'Aquí todavía no hay nada.',

  'shelf.emptyBody':
    'Arrastra un EPUB o un PDF a cualquier parte de esta página, o elige un archivo. Los libros se quedan en este navegador: no se sube nada.',

  'shelf.chooseFiles': 'Elegir archivos',

  'shelf.allBooks': 'Todos los libros',

  'shelf.titleCount': '{count} {titles}',

  'shelf.bookCount': '{count} {books}',

  'shelf.bookCountSize': '{count} {books} · {size}',

  'shelf.opening': 'Abriendo tu biblioteca…',

  'shelf.unavailable': 'Biblioteca no disponible',

  'shelf.unavailableTitle': 'No se pudieron abrir tus libros',

  'shelf.addBooks': 'Añadir libros',

  'shelf.importing': 'Importando…',

  'shelf.importingProgress': 'Importando {current} de {total} · {phase} — {name}…',

  'shelf.phaseReading': 'leyendo el archivo',

  'shelf.phaseParsing': 'analizando el EPUB',

  'shelf.phaseSaving': 'guardando en este navegador',

  'shelf.dropToAdd': 'Suelta para añadir a tu biblioteca',

  'shelf.acceptedFormats': '.epub · .pdf',

  'shelf.removeBook': 'Quitar libro',

  'shelf.removeConfirmTitle': '¿Quitar «{title}»?',

  'shelf.removeConfirmBody':
    'Esto elimina el archivo del libro, tu progreso, los marcadores, las notas y el chat asociados. No se puede deshacer.',

  'shelf.remove': 'Quitar',

  'shelf.removing': 'Quitando…',

  'shelf.noBooksYet': 'Aún no hay libros',

  'shelf.added': 'Se añadió «{title}»{chapters}.',

  'shelf.addedChapters': ' · {count} {chapters}',

  'shelf.duplicate': '«{title}» ya estaba en tu biblioteca; se movió al principio.',

  'shelf.removed': 'Se quitó «{title}».',

  'shelf.removedWithItems': 'Se quitó «{title}» y {count} {items} guardados.',

  'shelf.importSkipped': '{count} {files}: solo se pueden importar .epub y .pdf.',

  'shelf.importAlreadyRunning': 'Ya hay una importación en curso. Espera a que termine.',

  'shelf.importMoreFailed': 'No se pudieron importar {count} archivos más.',

  'shelf.removeFailed': 'No se pudo quitar «{title}»: {reason}',

  'shelf.dragOverlay': 'Suelta para añadir a tu biblioteca',

  'shelf.continueReading': 'Seguir leyendo',

  'shelf.startReading': 'Empezar a leer',

  'shelf.readAgain': 'Volver a leer',

  'shelf.finished': 'Terminado',

  'shelf.progressRead': '{percent}% leído',

  'shelf.progressLeft': '{percent}% · quedan ~{duration}',

  'shelf.progressAlmostDone': '{percent}% · casi terminas',

  'shelf.notStarted': 'Sin empezar',

  'shelf.unknownAuthor': 'Autor desconocido',

  'shelf.pdfDocument': 'Documento PDF',

  'shelf.removeFromLibrary': 'Quitar de la biblioteca',

  'shelf.storageLabel': 'Almacenamiento del navegador',

  'shelf.storagePersistent': 'El almacenamiento es persistente en este dispositivo.',

  'shelf.storageBecamePersistent': 'El almacenamiento ahora es persistente en este dispositivo.',

  'shelf.storageUnsupported': 'Este navegador no ofrece almacenamiento persistente.',

  'shelf.storageDeclined':
    'El navegador lo rechazó. Instalar la aplicación en la pantalla de inicio suele hacer que la solicitud funcione.',

  'shelf.storageNeedsHttps':
    'El almacenamiento persistente necesita HTTPS. Esta página se sirve por HTTP simple, así que el navegador no puede registrar un service worker; y sin él no puede instalar la aplicación ni mantener el almacenamiento persistente. Abre la aplicación por HTTPS o en localhost e inténtalo de nuevo.',

  'shelf.storageChecking': 'Comprobando el almacenamiento…',

  'shelf.storageMakePersistent': 'Hacer el almacenamiento persistente',

  'shelf.storageAsking': 'Solicitando…',

  'shelf.storageInBrowser': '{books} en este navegador',

  'shelf.storageUsedOf': '{books} · {used} de {quota} usados',

  'shelf.storageUsed': '{books} · {used} usados',

  'shelf.storageNoUsage': '{books} · este navegador no informa del uso de almacenamiento',

  'shelf.storageUnavailable': '{books} · uso de almacenamiento no disponible',

  'shelf.storageIosNote':
    'Safari en iOS puede borrar el almacenamiento de un sitio tras siete días sin visitas; la solución fiable es mantener la aplicación instalada en uso.',

  'shelf.exportArtifacts': 'Exportar notas y marcadores',

  'shelf.exporting': 'Preparando exportación…',

  'shelf.exportHint':
    'Descarga un archivo Markdown con todos los marcadores y notas de todos los libros.',

  'shelf.exportDone': 'Se exportaron {count} elementos guardados.',

  'shelf.exportEmpty': 'Todavía no hay notas ni marcadores que exportar.',

  'shelf.exportFailed': 'No se pudieron exportar tus notas y marcadores.',

  'shelf.exportMissingBook': 'Libro eliminado',

  'shelf.exportedOn': 'Exportado el {date}',

  'shelf.bookSingular': 'libro',

  'shelf.bookPlural': 'libros',

  'shelf.titleSingular': 'título',

  'shelf.titlePlural': 'títulos',

  'shelf.itemSingular': 'elemento',

  'shelf.itemPlural': 'elementos',

  'shelf.fileSingular': 'archivo omitido',

  'shelf.filePlural': 'archivos omitidos',

  'shelf.bytes': '{value} {unit}',

  'shelf.bytesUnknown': 'desconocido',

  'shelf.durationMinutes': '{minutes} min',

  'shelf.durationHours': '{hours} h',

  'shelf.durationHoursMinutes': '{hours} h {minutes} min',

  'shelf.chapterSingular': 'capítulo',

  'shelf.chapterPlural': 'capítulos',
} as const;
