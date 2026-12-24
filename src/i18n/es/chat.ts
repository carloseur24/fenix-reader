/**
 * Spanish messages — `chat` surface.
 * Keys keep their `chat.` prefix; merged by `./index`.
 */
export const chat = {
  'chat.conversation': 'Conversación',

  'chat.stopped': 'Detenido.',

  'chat.openSettings': 'Abrir ajustes',

  'chat.retry': 'Reintentar',

  'chat.retryProxy': 'Reintentar mediante el proxy local',

  'chat.clearConfirm': 'Confirmar el borrado de esta conversación',

  'chat.startNew': 'Empezar una conversación nueva',

  'chat.clear': '¿Borrar?',

  'chat.new': 'Nueva',

  'chat.settingsAria': 'Ajustes del chat',

  'chat.dismissError': 'Descartar el error',

  'chat.replying': 'El acompañante está respondiendo.',

  'chat.inputLabel': 'Escribe al acompañante de lectura',

  'chat.openingChat': 'Abriendo el chat…',

  'chat.openingConversation': 'Abriendo esta conversación…',

  'chat.addKeyToSend': 'Añade una clave en ajustes para enviar',

  'chat.sendHint': '⌘/Ctrl + ↵ para enviar',

  'chat.sendHintSuffix': 'para enviar',

  'chat.stop': 'Detener',

  'chat.send': 'Enviar',

  'chat.openSettingsAria': 'Abrir ajustes para añadir una clave',

  'chat.sendMessageAria': 'Enviar mensaje',

  'chat.emptyKicker': 'Acompañante de estudio',

  'chat.askAboutTitle': 'Pregunta sobre «{title}»',

  'chat.askAboutReading': 'Pregunta sobre tu lectura',

  'chat.byokLede':
    'Trae tu propia clave de OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter o un Ollama local. La clave se queda en este dispositivo, cifrada.',

  'chat.answersLede':
    'Las respuestas vienen del modelo que elijas. Pide una explicación, un cuestionario o una forma de aplicar la idea hoy.',

  'chat.addProviderKey': 'Añadir clave de proveedor',

  'chat.tryAsking': 'Prueba a preguntar',

  'chat.promptArgue': '¿Qué defiende realmente «{title}»?',

  'chat.promptReadNext': '¿Qué debería leer después?',

  'chat.promptExplainChapter':
    'Explícame el capítulo en el que estoy con palabras sencillas.',

  'chat.promptQuiz':
    'Hazme un cuestionario de lo que acabo de leer: cinco preguntas, respuestas ocultas.',

  'chat.promptAction': 'Convierte esta sección en una acción de 10 minutos.',

  'chat.composerPlaceholder': 'Pregunta sobre este libro…',

  'chat.composerPlaceholderBook': 'Pregunta sobre «{title}»…',

  'chat.composerReading': 'Pregunta sobre tu lectura…',

  'chat.companion': 'Acompañante',

  'chat.you': 'Tú',

  'chat.waiting': 'Esperando la respuesta',

  'chat.copied': 'Copiado',

  'chat.copy': 'Copiar',

  'chat.copyMessage': 'Copiar mensaje',

  'chat.copyFailed': 'No se pudo copiar',

  'chat.readAloud': 'Leer en voz alta',

  'chat.readAloudPause': 'Pausar',

  'chat.readAloudStop': 'Detener',

  'chat.readAloudAria': 'Leer en voz alta: {label}',

  'chat.readAloudPauseAria': 'Pausar la lectura: {label}',

  'chat.readAloudStopAria': 'Detener la lectura: {label}',

  'chat.voiceLanguage': 'Voz: {language}',

  'chat.dictationStart': 'Dictar mensaje',

  'chat.dictationStop': 'Detener el dictado',

  'chat.dictationListening': 'Escuchando…',

  'chat.regenerate': 'Regenerar',

  'chat.regenerateAria': 'Regenerar esta respuesta',

  'chat.showEarlier': 'Mostrar {count} {messages} anteriores',

  'chat.showEarlierOne': 'Mostrar {count} mensaje anterior',

  'chat.messageSingular': 'mensaje',

  'chat.messagePlural': 'mensajes',

  'chat.longThreadLoading': 'Abriendo esta conversación…',

  'chat.groundedIn': 'Basado en',

  'chat.sources': 'Fuentes',

  'chat.sourcesAria': 'Fuentes de esta respuesta',

  'chat.note': 'Nota',

  'chat.bookmark': 'Marcador',

  'chat.mark': 'Marca',

  'chat.deletedMark': 'Marca eliminada',

  'chat.refDeleted': 'Esta nota o marcador se eliminó',

  'chat.refOpenBook': 'Abre el libro para ir a esta marca.',

  'chat.refOpenThisBook': 'Abre este libro para ir a la marca.',

  'chat.refOpenAt': 'Abrir {kind} en {label}',

  'chat.refInvalid': 'La posición de esta marca ya no es válida.',

  'chat.refNoPosition': 'Esta marca no tiene una posición guardada.',

  'chat.citedChapter': 'cap. {chapter} · {title}',

  'chat.citedPage': 'Página {page}',

  'chat.jumpToPage': 'Ir a la página {page}',

  'chat.jumpToChapter': 'Ir a {title}',

  'chat.openChapterToJump': 'Abre el libro para ir a este capítulo',

  'chat.saveAsNote': 'Guardar como nota',

  'chat.savedAsNote': 'Guardado como nota',

  'chat.savedToNotes': 'Guardado en notas',

  'chat.modelsFromProviderOne': '{count} modelo del proveedor.',

  'chat.savingNote': 'Guardando la nota',

  'chat.saveAnswerAria': 'Guardar esta respuesta como nota',

  'chat.openBookToSaveNote': 'Abre un libro para guardar una nota',

  'chat.saveFailed': 'No se pudo guardar; reintentar',

  'chat.keyRemoveFailed': 'No se pudo quitar la clave.',

  'chat.conversationLoadFailed':
    'No se pudo leer esta conversación en este dispositivo. El chat sigue funcionando; no se guardará.',

  'chat.answerEmpty': 'Esta respuesta no tiene texto que guardar.',

  'chat.marksReadFailed':
    'No se pudieron leer las marcas de este libro. Inténtalo de nuevo.',

  'chat.providerSubject': 'El proveedor',

  'chat.promptQuizPages':
    'Hazme un cuestionario de las páginas {start}–{end}: cinco preguntas con las respuestas ocultas.',

  'chat.promptArguePages':
    '¿Cuál es el argumento a lo largo de las páginas {start}–{end}?',

  'chat.promptLookForPage':
    '¿Qué debería buscar en la página {page}?',

  'chat.promptLastPageAction':
    'Convierte la última página en una acción de 10 minutos.',

  'chat.promptQuizChapter':
    'Hazme un cuestionario sobre «{chapter}»: cinco preguntas con las respuestas ocultas.',

  'chat.promptChapterRelation':
    '¿De qué trata «{next}» y por qué sigue a «{here}»?',

  'chat.promptExplainChapterNamed':
    'Explica «{chapter}» en lenguaje sencillo.',

  'chat.promptActionChapter':
    'Convierte «{chapter}» en una acción de 10 minutos.',

  'chat.thisChapter': 'este capítulo',

  'chat.modelsDiscoveryCanceled': 'Se canceló la búsqueda de modelos.',

  'chat.modelsUnknownProvider':
    'Proveedor «{provider}» desconocido. Abre los ajustes de Chat y elige uno de nuevo.',

  'chat.modelsNeedBaseUrl':
    'Añade la URL base de {provider} en Ajustes para cargar su lista de modelos.',

  'chat.modelsKeyUnreadable':
    'La clave guardada de {provider} no se puede descifrar en este dispositivo. Sustitúyela en Ajustes.',

  'chat.modelsNeedKey':
    'Añade una clave de {provider} para cargar la lista de modelos en vivo.',

  'chat.modelsEmpty':
    '{provider} devolvió una lista de modelos vacía; se muestra la lista integrada.',

  'chat.modelsWebPage':
    '{provider} devolvió una página web en lugar de una lista de modelos. Revisa la URL base en Ajustes.',

  'chat.modelsMalformed':
    '{provider} devolvió datos de modelos mal formados; se muestra la lista integrada.',

  'chat.modelsNone':
    '{provider} no devolvió modelos compatibles con chat; se muestra la lista integrada.',

  'chat.modelsTimeout':
    '{provider} tardó demasiado en responder; se muestra la lista integrada. Prueba Actualizar.',

  'chat.modelsFailed':
    'Falló la búsqueda de modelos de {provider}; se muestra la lista integrada.',

  'chat.modelsNoList':
    '{provider} no devolvió una lista de modelos. Revisa la clave y la URL base.',

  'chat.connectedModelsOne': 'Conectado. Se encontró {count} modelo de chat.',

  'chat.connectedModelsMany': 'Conectado. Se encontraron {count} modelos de chat.',
} as const;
