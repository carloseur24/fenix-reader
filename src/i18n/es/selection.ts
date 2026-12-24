/**
 * Spanish messages — `selection` surface.
 * Keys keep their `selection.` prefix; merged by `./index`.
 */
export const selection = {
  'selection.selectedText': 'Texto seleccionado',

  'selection.announce': 'Texto seleccionado: {text}',

  'selection.note': 'Nota',

  'selection.bookmark': 'Marcador',

  'selection.bookmarking': 'Guardando…',

  'selection.ask': 'Preguntar',

  'selection.translate': 'Traducir',

  'selection.define': 'Definir',

  'selection.copy': 'Copiar',

  'selection.copied': 'Copiado',

  'selection.bookmarkSaved': 'Marcador guardado',

  'selection.bookmarkFailed': 'No se pudo guardar el marcador.',

  'selection.bookmarkNoPage':
    'La página aún se está cargando. Inténtalo de nuevo en un momento.',

  'selection.bookmarkNoPlace':
    'El lector aún se está abriendo. Inténtalo de nuevo en un momento.',

  'selection.highlight': 'Resaltar',

  'selection.highlightSaving': 'Guardando…',

  'selection.highlightColor': 'Color del resaltado',

  'selection.colorAccent': 'Acento',

  'selection.colorAmber': 'Ámbar',

  'selection.colorTeal': 'Verde azulado',

  'selection.highlightSaved': 'Resaltado guardado',

  'selection.highlightAlready': 'Ya está resaltado',

  'selection.highlightUndo': 'Deshacer',

  'selection.highlightSaveFailed': 'No se pudo guardar el resaltado.',

  'selection.highlightCrossPage':
    'El resaltado solo funciona dentro de una misma página.',

  'selection.highlightNoTextLayer':
    'Esta página no tiene texto seleccionable, así que no se puede resaltar.',

  'selection.highlightPageLoading':
    'La página aún se está cargando. Inténtalo de nuevo en un momento.',

  'selection.highlightUnavailable': 'Esta selección no se puede resaltar.',

  'selection.translateResult': 'Traducción',

  'selection.defineResult': 'Significado',

  'selection.resultPending': 'La respuesta rápida aparecerá aquí.',

  'selection.providerSetup':
    'Añade un proveedor de IA en los ajustes de Chat para traducir y definir.',

  'selection.quickLoading': 'Buscando…',

  'selection.quickFailed': 'La respuesta rápida falló. Reintenta o pregunta en Chat.',

  'selection.retry': 'Reintentar',

  'selection.fast': 'Rápida',

  'selection.fastTitle': 'Respondida con una llamada rápida al modelo, sin el agente',

  'selection.cached': 'En caché',

  'selection.latencyTitle': 'Tiempo que tardó esta respuesta',

  'selection.examples': 'Ejemplos',

  'selection.registerNote': 'Uso',

  'selection.uncertain': 'El modelo no está seguro de esta respuesta.',

  'selection.emptyAnswer': 'El modelo no devolvió ninguna respuesta.',

  'selection.saveAsNote': 'Guardar como nota',

  'selection.savedToNotes': 'Guardada en Notas',

  'selection.saveNoteFailed': 'No se pudo guardar esta nota. Inténtalo de nuevo.',

  'selection.saveVocabulary': 'Guardar en vocabulario',

  'selection.vocabSaving': 'Guardando…',

  'selection.vocabSaved': 'Guardado en vocabulario',

  'selection.vocabAlready': 'Ya está en vocabulario',

  'selection.vocabSaveFailed': 'No se pudo guardar esta palabra. La respuesta sigue aquí.',

  'selection.vocabUndo': 'Deshacer',

  'selection.openInAsk': 'Abrir en Preguntar',

  'selection.targetLanguage': 'Idioma de la respuesta',

  'selection.langEnglish': 'EN',

  'selection.langSpanish': 'ES',
} as const;
