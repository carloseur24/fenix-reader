/**
 * Spanish messages — `ask` surface.
 * Keys keep their `ask.` prefix; merged by `./index`.
 */
export const ask = {
  'ask.title': 'Preguntar',

  'ask.settings': 'Ajustes de Preguntar',

  'ask.clearFinished': 'Borrar tareas terminadas',

  'ask.clearFinishedConfirm': 'Confirmar el borrado de tareas terminadas',

  'ask.clearedOne': 'Se borró 1 tarea terminada.',

  'ask.clearedMany': 'Se borraron {count} tareas terminadas.',

  'ask.clearFailed': 'No se pudieron borrar las tareas terminadas. Inténtalo de nuevo.',

  'ask.inputLabel': 'Pregunta al agente',

  'ask.placeholder': 'Escribe un objetivo para este libro…',

  'ask.send': 'Enviar',

  'ask.stop': 'Detener',

  'ask.sendHint': '⌘/Ctrl + Enter para enviar',

  'ask.queuedOne': '1 en cola',

  'ask.queuedMany': '{count} en cola',

  'ask.noBook': 'Abre un libro para preguntar al agente.',

  'ask.providerMissing': 'El agente necesita un proveedor antes de ejecutar una tarea.',

  'ask.connectProvider': 'Conectar un proveedor',

  'ask.sendFailed': 'No se pudo iniciar el objetivo. Inténtalo de nuevo.',

  'ask.cancelFailed': 'No se pudo cancelar la tarea. Inténtalo de nuevo.',

  'ask.retryFailed': 'No se pudo reintentar el paso. Inténtalo de nuevo.',

  'ask.loading': 'Abriendo esta conversación…',

  'ask.emptyLine': 'Escribe un objetivo o empieza con una de estas opciones.',

  'ask.suggestionChapter': 'Pregunta sobre este capítulo',

  'ask.suggestionQuiz': 'Cuestionario de mis notas',

  'ask.suggestionChapterGoal': 'Explica el capítulo que estoy leyendo en lenguaje sencillo.',

  'ask.suggestionQuizGoal': 'Hazme un cuestionario sobre mis notas.',

  'ask.quizNoNotes': 'Escribe una nota primero para hacer un cuestionario.',

  'ask.thisPage': 'Esta página',

  'ask.contextLabel': 'Contexto',

  'ask.addContext': 'Añadir contexto',

  'ask.removeChip': 'Quitar {label}',

  'ask.unavailable': 'No disponible',

  'ask.missingChip': 'Esta nota o marcador ya no está disponible.',

  'ask.pickerTitle': 'Añadir contexto',

  'ask.pickerHint': 'Elige notas y marcadores para fundamentar este objetivo.',

  'ask.notesSection': 'Notas',

  'ask.bookmarksSection': 'Marcadores',

  'ask.noNotes': 'Aún no hay notas.',

  'ask.noBookmarks': 'Aún no hay marcadores.',

  'ask.loadingContext': 'Cargando marcas…',

  'ask.contextError': 'No se pudieron leer tus notas y marcadores.',

  'ask.pickerDone': 'Listo',

  'ask.contextCountOne': '1 seleccionada',

  'ask.contextCountMany': '{count} seleccionadas',

  'ask.unavailableCountOne': '1 no disponible',

  'ask.unavailableCountMany': '{count} no disponibles',

  'ask.note': 'Nota',

  'ask.bookmark': 'Marcador',

  'ask.refNote': 'Nota',

  'ask.refBookmark': 'Marcador',

  'ask.refPage': 'Página {page}',

  'ask.refUnavailable': 'Marca no disponible',

  'ask.linkedNotesOne': '1 nota',

  'ask.linkedNotesMany': '{count} notas',

  'ask.planning': 'Planificando los pasos…',

  'ask.planLabel': 'Plan',

  'ask.stepOf': 'Paso {current} de {total}',

  'ask.stepPending': 'En espera',

  'ask.stepRunning': 'Trabajando',

  'ask.stepDone': 'Hecho',

  'ask.stepError': 'Falló',

  'ask.stepSkipped': 'Omitido',

  'ask.stepTime': '{duration}',

  'ask.stepTimeTitle': 'Tiempo que tardó el modelo en terminar esta respuesta',

  'ask.taskTime': 'Total {duration}',

  'ask.taskTimeTitle': 'Tiempo desde el inicio de la tarea hasta la respuesta final',

  'ask.retryStep': 'Reintentar',

  'ask.cancelTask': 'Cancelar',

  'ask.statusPlanning': 'Planificando',

  'ask.statusRunning': 'Trabajando',

  'ask.statusPaused': 'En pausa',

  'ask.statusDone': 'Hecho',

  'ask.statusError': 'Detenido',

  'ask.statusCancelled': 'Cancelado',

  'ask.details': 'Detalles',

  'ask.hideDetails': 'Ocultar detalles',

  'ask.finalAnswer': 'Respuesta',

  'ask.citations': 'Fuentes',

  'ask.proposedNotes': 'Notas propuestas',

  'ask.proposalFrom': 'De {step}',

  'ask.saveNote': 'Guardar',

  'ask.dismissNote': 'Descartar',

  'ask.noteSaved': 'Guardada en Notas',

  'ask.noteAlreadySaved': 'Ya guardada',

  'ask.saveNoteFailed': 'No se pudo guardar esta nota. Inténtalo de nuevo.',

  'ask.continue': 'Continuar',

  'ask.cancelledSentence': 'Esta tarea se canceló. Vuelve a preguntar para empezar de nuevo.',

  'ask.taskError': 'Esta tarea se detuvo antes de responder.',

  'ask.stepErrorSentence': 'Este paso falló. Inténtalo de nuevo.',

  'ask.emptyAnswer': 'Esta tarea no produjo ninguna respuesta.',

  'ask.goalExplainPlace': 'Explica este lugar del libro: {place}.',

  'ask.goalExplainSelected': 'Explica esta marca del libro.',

  'ask.goalQuizNotes': 'Hazme un cuestionario sobre las notas que seleccioné.',

  'ask.openLink': 'Abrir',

  'ask.openLinkAria': 'Abrir {host} en una pestaña nueva',

  'ask.image': '[imagen]',

  'ask.imageWithAlt': '[imagen: {alt}]',

  'ask.modelCited': 'Citado por el modelo (sin verificar)',

  'ask.modelCitedTitle':
    'El modelo citó esta marca. No se verificó y no se guarda como fuente fundamentada.',

  'ask.effectiveHost': 'Host efectivo:',

  'ask.notProviderDefault': 'no es el predeterminado del proveedor; confírmalo antes de guardar.',

  'ask.pasteUrlForHost': 'Pega una URL completa para ver el host efectivo.',

  'ask.confirmHost': 'Confirmar {host}',

  'ask.baseUrlInvalid': 'La URL base de {provider} no es válida.',

  'ask.endpointSaveFailed':
    'No se pudo guardar la confirmación del endpoint. Inténtalo de nuevo.',

  'ask.baseUrlExample': 'https://host/v1',

  'ask.taskCardLabel': 'Tarea del agente',

  'ask.streamLabel': 'El agente está respondiendo.',

  'ask.skillAnswerFromBook': 'Responder desde el libro',

  'ask.skillExplainPassage': 'Explicar el pasaje',

  'ask.skillSummarizeSection': 'Resumir la sección',

  'ask.skillQuiz': 'Cuestionario',

  'ask.skillFindInBook': 'Buscar en el libro',

  'ask.skillConnectIdeas': 'Conectar ideas',

  'ask.skillPlanNext': 'Planificar el siguiente paso',

  'ask.skillComposeNote': 'Redactar una nota',

  'ask.skillUnknown': 'Paso del agente',
} as const;
