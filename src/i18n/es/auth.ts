/**
 * Spanish messages — `auth` surface.
 * Keys keep their `auth.` prefix; every key mirrors `en/auth.ts`.
 */
export const auth = {
  'auth.signIn': 'Iniciar sesión',

  'auth.title': 'Iniciar sesión',

  'auth.askTitle': 'Inicia sesión para preguntar',

  'auth.lede':
    'La lectura, las notas y los marcadores se quedan en este dispositivo. Una cuenta reúne tu plan y los ajustes de cuenta.',

  'auth.askLede':
    'La función Preguntar alojada necesita una cuenta. El libro, las notas y tu posición se quedan en este dispositivo.',

  'auth.google': 'Continuar con Google',

  'auth.googleBusy': 'Abriendo Google…',

  'auth.or': 'o',

  'auth.emailLabel': 'Correo electrónico',

  'auth.emailPlaceholder': 'tu@ejemplo.com',

  'auth.emailSubmit': 'Enviarme un enlace de acceso',

  'auth.emailBusy': 'Enviando el enlace…',

  'auth.emailSent':
    'Revisa {email}. Abre el enlace en este dispositivo para volver aquí.',

  'auth.emailSentTitle': 'Enlace enviado',

  'auth.useDifferentEmail': 'Usar otro correo',

  'auth.invalidEmail': 'Escribe un correo válido.',

  'auth.error': 'No se pudo iniciar sesión. Inténtalo de nuevo.',

  'auth.rateLimited': 'Demasiados intentos. Espera un minuto y vuelve a probar.',

  'auth.emailUnavailable':
    'El acceso por correo no está disponible en esta compilación. Usa Google.',

  'auth.googleUnavailable':
    'El acceso con Google no está configurado en esta compilación. Usa el enlace por correo.',

  'auth.notConfigured': 'El inicio de sesión no está configurado en esta compilación.',

  'auth.privacy':
    'Tu correo se usa solo para iniciar sesión y gestionar tu plan. Nunca se vende ni se usa para anuncios.',

  'auth.privacyLink': 'Política de privacidad',

  'auth.returnNote': 'Volverás a la página en la que estabas.',

  'auth.close': 'Cerrar el inicio de sesión',

  'auth.loading': 'Comprobando tu sesión…',

  'auth.account': 'Cuenta',

  'auth.avatarLabel': 'Menú de la cuenta de {email}',

  'auth.noEmail': 'Sesión iniciada',

  'auth.planBadge': '{plan} · {interval}',

  'auth.freePlan': 'Gratis',

  'auth.perMonth': 'Mensual',

  'auth.perYear': 'Anual',

  'auth.manageSubscription': 'Gestionar la suscripción',

  'auth.manageSoon': 'Pronto',

  'auth.signOut': 'Cerrar sesión',

  'auth.signingOut': 'Cerrando sesión…',

  'auth.signOutFailed': 'No se pudo cerrar sesión. Inténtalo de nuevo.',

  'auth.deleteAccount': 'Solicitar la eliminación de la cuenta',

  'auth.deleteBusy': 'Solicitando…',

  'auth.deleteConfirm':
    '¿Solicitar la eliminación? Tus libros, notas y marcadores se quedan en este dispositivo.',

  'auth.deleteRequested': 'Eliminación solicitada. Te avisaremos por correo cuando esté hecha.',

  'auth.deleteFailed': 'No se pudo solicitar la eliminación. Inténtalo de nuevo.',

  'auth.deleteCancel': 'Conservar la cuenta',
} as const;
