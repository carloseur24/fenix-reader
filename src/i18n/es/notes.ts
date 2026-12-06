/**
 * Spanish messages — `notes` surface.
 * Keys keep their `notes.` prefix; merged by `./index`.
 */
export const notes = {
  'notes.title': 'Notas',

  'notes.newNote': 'Nueva nota',

  'notes.editNote': 'Editar nota',

  'notes.searchLabel': 'Buscar notas',

  'notes.searchPlaceholder': 'Buscar notas',

  'notes.filterLabel': 'Filtrar notas',

  'notes.filterAll': 'Todas',

  'notes.filterLinked': 'Vinculadas',

  'notes.filterStandalone': 'Sueltas',

  'notes.filterChapter': 'Este capítulo',

  'notes.countZero': '0 notas',

  'notes.countOne': '1 nota',

  'notes.countMany': '{count} notas',

  'notes.studyNotes': 'Estudiar estas notas',

  'notes.studyNoMatches': 'No hay notas para estudiar en esta vista.',

  'notes.loading': 'Cargando notas…',

  'notes.readError': 'No se pudieron leer las notas.',

  'notes.noBook': 'Abre un libro para escribir una nota.',

  'notes.empty': 'Aún no hay notas. Empieza con una idea.',

  'notes.noMatches': 'Ninguna nota coincide con «{query}».',

  'notes.noFilter': 'No hay notas en este filtro.',

  'notes.noteSaved': 'Nota guardada.',

  'notes.noteUpdated': 'Nota actualizada.',

  'notes.noteDeleted': 'Nota eliminada.',

  'notes.savedWithDropsOne':
    'Nota guardada. 1 marcador vinculado no estaba disponible y se omitió.',

  'notes.savedWithDropsMany':
    'Nota guardada. {count} marcadores vinculados no estaban disponibles y se omitieron.',

  'notes.updatedWithDropsOne':
    'Nota actualizada. 1 marcador vinculado no estaba disponible y se omitió.',

  'notes.updatedWithDropsMany':
    'Nota actualizada. {count} marcadores vinculados no estaban disponibles y se omitieron.',

  'notes.linksUpdateFailed':
    'La nota se guardó, pero no se pudieron comprobar sus marcadores.',

  'notes.saveFailed': 'No se pudo guardar la nota. Tu texto sigue aquí.',

  'notes.updateFailed': 'No se pudo actualizar la nota. Tu texto sigue aquí.',

  'notes.deleteFailed': 'No se pudo eliminar la nota.',

  'notes.noteMissing': 'Esta nota ya no está aquí.',

  'notes.bookmarkMissing': 'Ese marcador ya no está disponible.',

  'notes.deleteConfirm': '¿Eliminar esta nota?',

  'notes.askAbout': 'Preguntar por esta nota',

  'notes.fromAsk': 'Desde Preguntar',

  'notes.edited': 'editada',

  'notes.emptyNote': 'Nota vacía',

  'notes.noAnchor': 'Sin posición guardada',

  'notes.savedPlace': 'Lugar guardado',

  'notes.pageLabel': 'Página {page}',

  'notes.currentPosition': 'tu posición actual',

  'notes.atAnchor': 'En {anchor}',

  'notes.jumpToNote': 'Ir a la nota en {anchor}',

  'notes.jumpToBookmark': 'Ir al marcador: {label}',

  'notes.bookmarkFallback': 'Marcador',

  'notes.unavailableBookmark': 'Marcador no disponible',

  'notes.noteInvalid': 'Esta nota no tiene una página accesible en este libro.',

  'notes.bookmarkInvalid': 'Este marcador no tiene una página accesible en este libro.',

  'notes.bookOpening': 'El libro aún se está abriendo. Inténtalo de nuevo en un momento.',

  'notes.back': 'Volver a las notas',

  'notes.selectedText': 'Texto seleccionado',

  'notes.removeQuote': 'Quitar cita',

  'notes.bodyLabel': 'Texto de la nota',

  'notes.bodyPlaceholder': '¿Qué quieres recordar?',

  'notes.saveNote': 'Guardar nota',

  'notes.saveChanges': 'Guardar cambios',

  'notes.linkBookmarks': 'Vincular marcadores',

  'notes.linkBookmarksCount': 'Vincular marcadores ({count})',

  'notes.linkLimit': 'Una nota puede vincular hasta 32 marcadores.',

  'notes.selectedLinks': 'Marcadores vinculados',

  'notes.pickerLabel': 'Marcadores para vincular',

  'notes.pickerSearch': 'Buscar marcadores',

  'notes.pickerHint': 'Elige los marcadores a los que pertenece esta nota.',

  'notes.pickerEmpty': 'Aún no hay marcadores.',

  'notes.pickerNoMatch': 'Ningún marcador coincide con «{query}».',

  'notes.linkedNotesOne': '1 nota',

  'notes.linkedNotesMany': '{count} notas',

  'notes.removeBookmarkLink': 'Quitar {label}',
} as const;
