/**
 * Spanish messages — `editor` surface.
 * Keys keep their `editor.` prefix; merged by `./index`.
 */
export const editor = {
  'editor.kicker': 'Editor de Markdown',

  'editor.action': 'Editar Markdown',

  'editor.wordCount': 'Palabras: {count}',

  'editor.noChanges': 'Sin cambios',

  'editor.unsaved': 'Cambios sin guardar',

  'editor.download': 'Descargar .md',

  'editor.viewLabel': 'Vista del editor',

  'editor.sourceTab': 'Código',

  'editor.previewTab': 'Vista previa',

  'editor.sourceLabel': 'Código Markdown',

  'editor.previewLabel': 'Vista previa de Markdown',

  'editor.previewEmpty': 'Todavía no hay nada que previsualizar.',

  'editor.hint':
    'Sin guardado automático. Si cierras con cambios sin guardar, se pregunta antes de descartarlos.',

  'editor.saveHint':
    'Cmd/Ctrl+S guarda. Tab cambia el foco; escribe dos espacios para sangrar.',

  'editor.savedReloading': 'Guardado. Reabriendo el libro…',

  'editor.unsavedTitle': '¿Descartar los cambios?',

  'editor.unsavedBody':
    'Tus cambios no se han guardado. Si los descartas, se cierra el editor y se conserva la última versión guardada del libro.',

  'editor.keepEditing': 'Seguir editando',

  'editor.discard': 'Descartar cambios',

  'editor.error.empty': 'Escribe algo antes de guardar.',

  'editor.error.tooLarge':
    'Este Markdown supera el límite de edición de 8 MiB.',

  'editor.error.tooManyHeadings':
    'Este Markdown tiene demasiados encabezados para reconstruirlo como libro.',

  'editor.error.invalid': 'Este Markdown no se puede guardar.',

  'editor.error.missingBook': 'Este libro ya no está en tu biblioteca.',

  'editor.error.notMarkdown': 'Solo se pueden editar los libros Markdown.',

  'editor.error.hashCollision':
    'Otro libro de tu biblioteca ya contiene este Markdown: {title}.',

  'editor.error.rebuild':
    'No se pudo reconstruir el libro a partir del Markdown editado.',

  'editor.error.save': 'No se pudo guardar el libro editado.',

  'editor.error.generic':
    'Algo falló al guardar. Tu texto sigue aquí.',

  'editor.error.downloadUnavailable':
    'No se pudo recuperar el Markdown original para descargarlo.',
} as const;
