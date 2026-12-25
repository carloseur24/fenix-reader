/**
 * Spanish messages — `shelf` surface.
 * Keys keep their `shelf.` prefix; merged by `./index`.
 */
export const shelf = {
  'shelf.title': 'Biblioteca',

  'shelf.kicker': 'Tu biblioteca',

  'shelf.emptyTitle': 'Aquí todavía no hay nada.',

  'shelf.emptyBody':
    'Arrastra un EPUB, un PDF o un archivo Markdown a cualquier parte de esta página, o elige un archivo. Los libros se quedan en este navegador: no se sube nada.',

  'shelf.chooseFiles': 'Elegir archivos',

  'shelf.mdHint':
    'El Markdown se convierte en un EPUB, con sus encabezados como índice.',

  'shelf.mdNoTitle':
    'No se encontró ningún encabezado H1, así que el nombre del archivo pasó a ser el título.',

  'shelf.allBooks': 'Todos los libros',

  'shelf.titleCount': '{count} {titles}',

  'shelf.compare': 'Comparar',

  'shelf.comparePickerLabel': 'Libros para comparar',

  'shelf.compareCount': '{count} de {max} seleccionados',

  'shelf.compareHint': 'Elige dos o tres libros para comparar.',

  'shelf.compareNeedMore': 'Elige al menos un libro más.',

  'shelf.compareLimit': 'El máximo es tres libros.',

  'shelf.compareOrderHint': 'El primer libro que elijas se abre como libro principal.',

  'shelf.compareStart': 'Comparar {count} libros',

  'shelf.compareSelect': 'Elegir {title} para comparar',

  'shelf.compareDeselect':
    'Quitar {title} de la comparación (selección {index} de {max})',

  'shelf.compareAdd': 'Añadir a comparar',

  'shelf.compareAddTitle': 'Iniciar una comparación con {title}',

  'shelf.compareRemove': 'Quitar {title} de la comparación',

  'shelf.compareNeedsTwo': 'Necesitas al menos dos libros para comparar.',

  'shelf.bookCount': '{count} {books}',

  'shelf.bookCountSize': '{count} {books} · {size}',

  'shelf.opening': 'Abriendo tu biblioteca…',

  'shelf.unavailable': 'Biblioteca no disponible',

  'shelf.unavailableTitle': 'No se pudieron abrir tus libros',

  'shelf.addBooks': 'Añadir libros',

  'shelf.importing': 'Importando…',

  'shelf.importingProgress': 'Importando {current} de {total} · {phase} — {name}…',

  'shelf.phaseReading': 'leyendo el archivo',

  'shelf.phaseParsing': 'preparando el libro',

  'shelf.phaseSaving': 'guardando en este navegador',

  'shelf.dropToAdd': 'Suelta para añadir a tu biblioteca',

  'shelf.acceptedFormats': '.epub · .pdf · .md',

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

  'shelf.conflictKicker': 'Título duplicado',

  'shelf.conflictTitle': 'Este libro ya está en tu biblioteca',

  'shelf.conflictBody':
    'Estás importando «{file}», que tiene el mismo título y autor que un libro que ya tienes.',

  'shelf.conflictExisting': 'Ya está en tu biblioteca',

  'shelf.conflictIncoming': 'Estás importando',

  'shelf.conflictReplace': 'Reemplazar el libro existente',

  'shelf.conflictReplaceHint':
    'Usa el archivo nuevo. Se eliminan el progreso de lectura y la posición guardada. Las notas, los marcadores y el chat se conservan, pero sus resaltados pueden ya no coincidir con el texto nuevo.',

  'shelf.conflictRename': 'Importar como copia',

  'shelf.conflictRenameHint':
    'Deja el libro existente tal como está y añade el archivo nuevo con un título numerado.',

  'shelf.replaced':
    'Se reemplazó «{title}». El progreso se reinició; las notas y los marcadores se conservaron.',

  'shelf.renamed': 'Se importó como «{title}». El libro existente quedó intacto.',

  'shelf.importCancelled': 'Importación cancelada. No se añadió «{name}».',

  'shelf.removed': 'Se quitó «{title}».',

  'shelf.removedWithItems': 'Se quitó «{title}» y {count} {items} guardados.',

  'shelf.importSkipped': '{count} {files}: solo se pueden importar .epub, .pdf y .md.',

  'shelf.importAlreadyRunning': 'Ya hay una importación en curso. Espera a que termine.',

  'shelf.importMoreFailed': 'No se pudieron importar {count} archivos más.',

  'shelf.shareKicker': 'Compartido con fenixReader',

  'shelf.openKicker': 'Abierto con fenixReader',

  'shelf.sharePromptTitle': '¿Importar el archivo compartido?',

  'shelf.sharePromptTitleMany': '¿Importar los {count} archivos compartidos?',

  'shelf.sharePromptBody':
    'Se queda en este navegador: no se sube nada. La importación usa las mismas comprobaciones que el selector de archivos.',

  'shelf.sharePromptImport': 'Importar archivo',

  'shelf.sharePromptImportMany': 'Importar {count} archivos',

  'shelf.sharePromptDismiss': 'Ahora no',

  'shelf.shareDismissed': 'No se importó nada.',

  'shelf.shareReading': 'Leyendo el archivo compartido…',

  'shelf.shareExpired':
    'Ese archivo compartido ya no está disponible. Compártelo otra vez o elígelo entre tus archivos.',

  'shelf.shareMissingSome': 'Algunos archivos compartidos ya no estaban disponibles.',

  'shelf.shareUnreadable': 'No se pudo leer el archivo compartido. Intenta compartirlo otra vez.',

  'shelf.shareUnsupported':
    'Ese tipo de archivo no se puede importar. Solo se aceptan EPUB, PDF y Markdown.',

  'shelf.shareTooLarge': 'Ese archivo supera los 64 MB y no se importó.',

  'shelf.shareEmpty': 'No llegó ningún archivo con ese uso compartido. Inténtalo otra vez.',

  'shelf.shareSomeSkipped':
    'Se omitieron algunos archivos compartidos. Solo se pueden importar EPUB, PDF y Markdown de hasta 64 MB.',

  'shelf.twaBillingKicker': 'Aplicación de Android',

  'shelf.twaBillingTitle': 'El pago aún no está disponible en la aplicación de Android',

  'shelf.twaBillingBody':
    'Los planes y el pago siguen en la web por ahora. No se cobra ni se compra nada dentro de la aplicación.',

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

  'shelf.markdownDocument': 'Documento Markdown',

  'shelf.markdownBadge': 'MD',

  'shelf.webBadge': 'Web',

  'shelf.translatedBadge': 'Traducido',

  'shelf.translationBadgeTitle': 'Traducción automática · copia privada · {language}',

  'shelf.webDocument': 'Artículo web',

  'shelf.details': 'Detalles',

  'shelf.sourcePage': 'Página de origen',

  'shelf.webFrom': 'De {domain}',

  'shelf.webImagesSkipped': 'Algunas imágenes no se pudieron incluir.',

  'shelf.removeFromLibrary': 'Quitar de la biblioteca',

  'shelf.downloadMarkdown': 'Descargar Markdown',

  'shelf.downloadEpub': 'Descargar EPUB',

  'shelf.downloadPdf': 'Descargar PDF',

  'shelf.downloadFailed': 'No se pudo descargar «{title}».',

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
