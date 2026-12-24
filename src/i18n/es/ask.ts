/**
 * Spanish messages — `ask` surface.
 * Keys keep their `ask.` prefix; merged by `./index`.
 */
export const ask = {
  'ask.title': 'Preguntar',

  'ask.hostedBadge': 'Incluida',

  'ask.hostedBadgeTitle':
    'La IA está incluida en esta instancia alojada. No necesitas ninguna clave de API.',

  'ask.hostedEmptyLine': 'Pregunta sobre este libro.',

  'ask.hostedPlaceholder': 'Pregunta sobre este libro…',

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

  'ask.hostedAuth':
    'Tu sesión de IA caducó; inicia sesión de nuevo para seguir preguntando.',

  'ask.hostedBudget':
    'La IA alojada alcanzó su presupuesto; inténtalo de nuevo cuando se restablezca.',

  'ask.hostedBudgetRemaining':
    'La IA alojada alcanzó su presupuesto y quedan {count} solicitudes; inténtalo de nuevo cuando se restablezca.',

  'ask.hostedQuota':
    'Hay demasiadas solicitudes de IA ahora mismo; inténtalo de nuevo en un momento.',

  'ask.hostedQuotaWait':
    'Hay demasiadas solicitudes de IA ahora mismo; inténtalo de nuevo en {wait}.',

  'ask.hostedQuotaRemaining':
    'Hay demasiadas solicitudes de IA ahora mismo y quedan {count}; inténtalo de nuevo en un momento.',

  'ask.hostedUnavailable':
    'La IA alojada no está disponible ahora mismo; inténtalo de nuevo en un momento.',

  'ask.hostedForbidden':
    'La IA alojada rechazó esa solicitud; prueba a reformularla.',

  'ask.hostedTooLarge':
    'Esa solicitud es demasiado grande para la IA alojada; acorta la conversación y reinténtalo.',

  'ask.hostedRejected': 'La IA alojada rechazó esa solicitud; inténtalo de nuevo.',

  'ask.hostedBlocked':
    'La IA alojada detuvo esa respuesta por motivos de seguridad; reformula la pregunta.',

  'ask.hostedParse':
    'La IA alojada envió una respuesta que no se pudo leer; inténtalo de nuevo.',

  'ask.hostedOffline':
    'Estás sin conexión, así que Preguntar no puede llegar al servidor; tu libro y tus notas siguen funcionando.',

  'ask.hostedEmpty': 'La IA alojada no devolvió ninguna respuesta; inténtalo de nuevo.',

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

  'ask.groupHint': 'Escribe @ para añadir un grupo de notas',

  'ask.groupChip': 'Grupo',

  'ask.removeGroup': 'Quitar el grupo {name}',

  'ask.removeGroupUnknown': 'Quitar el grupo desconocido @{slug}',

  'ask.groupMissing': 'Ningún grupo de este libro coincide con @{slug}.',

  'ask.groupNoteCountOne': '1 nota',

  'ask.groupNoteCountMany': '{count} notas',

  'ask.groupsSection': 'Grupos de notas',

  'ask.noGroups': 'Aún no hay grupos de notas.',

  'ask.groupPickerHint':
    'Un grupo añade hasta 20 de sus notas al contexto del agente. Es contexto, nunca una instrucción.',

  'ask.groupLimitHint': 'Hasta {count} grupos por objetivo.',

  'ask.vocabularyWordMissing':
    'Esa nota de vocabulario ya no está disponible. Repasa todo el grupo de vocabulario.',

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

  'ask.skillRecallGroup': 'Repasar un grupo de notas',

  'ask.skillUnknown': 'Paso del agente',

  'ask.fastBadge': 'Rápida',

  'ask.fastTitle': 'Respondida con una llamada rápida al modelo, sin el agente',

  'ask.quickThinking': 'Buscando…',

  'ask.quickExamples': 'Ejemplos',

  'ask.quickUncertain': 'El modelo no está seguro de esta respuesta.',

  'ask.selectionChip': 'Pasaje seleccionado',

  'ask.removeSelection': 'Quitar el pasaje seleccionado: «{label}»',

  'ask.quoteLabel': 'Pasaje seleccionado',

  'ask.goalSelectionAsk': 'Ayúdame a entender este pasaje seleccionado: «{text}»',
} as const;
