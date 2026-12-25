/**
 * Spanish messages — `mvh` surface (local-first Minimum Viable Habit).
 * Keys keep their `mvh.` prefix; merged by `./index`.
 */
export const mvh = {
  'mvh.kicker': 'Hábito mínimo viable',

  'mvh.onboardingTitle': 'Protege tu cadena de lectura',

  'mvh.onboardingBody':
    'Elige un piso que puedas mantener incluso en un día cansado. fenixReader cuenta páginas reales, nunca minutos, y funciona sin conexión en este dispositivo.',

  'mvh.floorLabel': 'Piso diario',

  'mvh.floorHint': 'El mínimo que mantiene viva la cadena. Cinco es un buen comienzo.',

  'mvh.targetLabel': 'Meta estándar',

  'mvh.targetHint':
    'Una meta diaria cómoda. De 10 a 15 páginas son unos 15 a 20 libros al año.',

  'mvh.reminderLabel': 'Hora de lectura preferida',

  'mvh.reminderHint': 'Se guarda en este dispositivo para futuros recordatorios suaves.',

  'mvh.pagesUnit': 'páginas',

  'mvh.save': 'Guardar hábito',

  'mvh.skip': 'Saltar por ahora',

  'mvh.cancel': 'Cancelar',

  'mvh.editTitle': 'Edita tu MVH',

  'mvh.editBody':
    'Elige un piso que puedas proteger todos los días. Puedes cambiarlo cuando quieras.',

  'mvh.statusLabel': 'Estado MVH',

  'mvh.statusToday': '{pages} / {floor} páginas hoy',

  'mvh.statusFloorMet': 'Piso protegido · {pages} / {floor} páginas',

  'mvh.statusStreak': 'Cadena de {count} días',

  'mvh.statusNoStreak': 'Empieza tu cadena',

  'mvh.statusEdit': 'Editar hábito diario de lectura',

  'mvh.floorMilestoneTitle': '{floor} / {floor} páginas',

  'mvh.floorMilestoneBody': 'Cadena protegida hoy. Racha de {streak} días.',

  'mvh.targetMilestoneTitle': '{target} / {target} páginas',

  'mvh.targetMilestoneBody':
    'Meta estándar alcanzada. Sigue leyendo o descansa en tu piso.',

  'mvh.close': 'Cerrar',

  'mvh.localNote': 'Guardado solo en este dispositivo. No hace falta cuenta.',

  'mvh.shareAction': 'Compartir progreso',

  'mvh.shareTitle': 'Comparte la lectura de hoy',

  'mvh.shareBody':
    'Una tarjeta lista para historias con tus páginas de hoy, tu meta diaria y tu cadena. Todo se queda en este dispositivo hasta que lo compartas.',

  'mvh.sharePreviewAlt': 'Vista previa de tu tarjeta de progreso lector',

  'mvh.shareCaptionLabel': 'Texto para publicar',

  'mvh.sharePrimary': 'Compartir tarjeta',

  'mvh.shareDownload': 'Descargar PNG',

  'mvh.shareCopyCaption': 'Copiar texto',

  'mvh.shareCopied': 'Texto copiado.',

  'mvh.shareDownloaded': 'Imagen descargada.',

  'mvh.shareShared': 'Tarjeta compartida.',

  'mvh.sharePreparing': 'Preparando tarjeta…',

  'mvh.shareError': 'No se pudo crear la tarjeta. Prueba descargarla.',

  'mvh.shareCopyError': 'No se pudo copiar el texto.',

  'mvh.shareCardKicker': 'LECTURA DE HOY',

  'mvh.shareCardMetricLabel': 'páginas leídas · meta diaria',

  'mvh.shareCardGoalLineOne': 'Meta {target} página',

  'mvh.shareCardGoalLineMany': 'Meta {target} páginas',

  'mvh.shareCardGoalMet': 'Meta diaria cumplida',

  'mvh.shareCardFloorMetOne': 'Piso protegido · {floor} página',

  'mvh.shareCardFloorMetMany': 'Piso protegido · {floor} páginas',

  'mvh.shareCardFloorPendingOne': 'Faltan {remaining} para el piso de {floor} página',

  'mvh.shareCardFloorPendingMany': 'Faltan {remaining} para el piso de {floor} páginas',

  'mvh.shareCardChainLabel': 'CADENA DE LECTURA',

  'mvh.shareCardStreakOne': 'Cadena de {count} día',

  'mvh.shareCardStreakMany': 'Cadena de {count} días',

  'mvh.shareCardNoStreak': 'Empieza tu cadena hoy',

  'mvh.shareCardBestOne': 'Mejor: {count} día',

  'mvh.shareCardBestMany': 'Mejor: {count} días',

  'mvh.shareCardTagline': 'Lee más, todos los días.',

  'mvh.shareCardDescription': 'Lector EPUB y PDF sin conexión',

  'mvh.shareCardCta': 'Ábrelo gratis en',

  'mvh.sharePageUnitOne': 'página',

  'mvh.sharePageUnitMany': 'páginas',

  'mvh.shareCaptionGoalOne': 'de mi meta de {target} página',

  'mvh.shareCaptionGoalMany': 'de mi meta de {target} páginas',

  'mvh.shareCaptionStreakOne': ' · cadena de {count} día',

  'mvh.shareCaptionStreakMany': ' · cadena de {count} días',

  'mvh.shareCaption':
    'Hoy leí {pages} {pageUnit} {goal}{streak} en fenixReader. Lee conmigo: {url}',
} as const;
