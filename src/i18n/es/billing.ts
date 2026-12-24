/**
 * Spanish messages — `billing` surface.
 * Keys keep their `billing.` prefix; every key mirrors `en/billing.ts`.
 *
 * El pago es manual/P2P: una persona revisa cada pago, no hay cobro automático
 * ni formulario de tarjeta. Los nombres y precios de los planes viven en el
 * catálogo y no se traducen aquí.
 */
export const billing = {
  'billing.kicker': 'Planes y pago',

  'billing.title': 'Elige tu plan',

  'billing.lede':
    'Paga por enlace o transferencia y envíanos la referencia. Una persona revisa cada pago antes de abrir Pro.',

  'billing.close': 'Cerrar el pago',

  'billing.back': 'Volver',

  'billing.loading': 'Comprobando tu cuenta…',

  'billing.freeTitle': 'Brasa',

  'billing.freeBody':
    'Lee, toma notas y conserva tu biblioteca. La lectura y las notas siempre son gratis.',

  'billing.freeForever': 'Gratis para siempre',

  'billing.currentPlan': 'Plan actual',

  'billing.choosePlan': 'Elegir {plan}',

  'billing.renewPlan': 'Renovar {plan}',

  'billing.planLlamaBody':
    'Pro mensual: una asignación diaria de IA mucho mayor y el estudio de traducción.',

  'billing.planFenixBody':
    'Pro anual con dos meses gratis: las mismas funciones Pro durante un año.',

  'billing.perMonth': 'al mes',

  'billing.perYear': 'al año',

  'billing.twoMonthsFree': 'Dos meses gratis',

  'billing.amount': 'Monto: {price}',

  'billing.usd': 'Dólares estadounidenses',

  'billing.signInTitle': 'Inicia sesión antes de pagar',

  'billing.signInBody':
    'Tu plan sigue a tu cuenta y soporte necesita tu correo para cruzar el pago. La lectura, las notas y los marcadores siguen en este dispositivo.',

  'billing.signIn': 'Iniciar sesión para continuar',

  'billing.signInLoading': 'Comprobando tu sesión…',

  'billing.accountsUnavailable':
    'Las cuentas no están configuradas en esta versión. Contacta a soporte para acordar un plan.',

  'billing.methodsTitle': '¿Cómo quieres pagar?',

  'billing.methodHelp':
    'Elige un método para ver el enlace o identificador exacto. Si un método no está configurado, soporte te enviará las instrucciones.',

  'billing.method.tropipay': 'Tropipay',

  'billing.method.binance': 'Binance Pay',

  'billing.method.zinli': 'Zinli',

  'billing.method.paypal': 'PayPal',

  'billing.method.zelle': 'Zelle / cuenta de EE. UU.',

  'billing.method.play': 'Google Play',

  'billing.methodSupportOnly': 'Solo con soporte',

  'billing.instructionsTitle': 'Pagar con {method}',

  'billing.instructionsBody':
    'Envía exactamente {price}. Conserva el número de confirmación: lo pediremos en el siguiente paso.',

  'billing.openPaymentLink': 'Abrir {method}',

  'billing.sendTo': 'Enviar a',

  'billing.supportOnlyBody':
    'Este método no está configurado en esta versión. Contacta a soporte y te enviaremos el enlace o identificador vigente. Nunca envíes datos de tarjeta.',

  'billing.reference': 'Referencia del pago',

  'billing.referenceHint':
    'El ID de la transacción, el número de confirmación o los últimos dígitos que muestra tu aplicación de pago.',

  'billing.referencePlaceholder': 'p. ej. TRX-123456 o 4821',

  'billing.note': 'Nota para soporte (opcional)',

  'billing.notePlaceholder': 'Cualquier dato que ayude a cruzar tu pago.',

  'billing.ivePaid': 'Ya pagué',

  'billing.submit': 'Enviar a revisión',

  'billing.submitting': 'Enviando…',

  'billing.requestTitle': 'Confirma tu pago',

  'billing.requestBody':
    'Escribe la referencia de tu pago. Soporte la cruzará con tu cuenta y aprobará el acceso a mano.',

  'billing.requestSentTitle': 'Pago enviado a revisión',

  'billing.requestSentBody':
    'Revisamos los pagos manuales a mano. Pro se abre después de la aprobación; puede tardar unas horas. Mientras tanto puedes seguir leyendo.',

  'billing.requestPendingTitle': 'Ya hay una revisión pendiente',

  'billing.requestPendingBody':
    'Ya tienes un pago manual en espera. Envía el recibo a soporte si necesitas una actualización.',

  'billing.requestFailed':
    'No se pudo enviar la solicitud de pago. Inténtalo de nuevo o contacta a soporte.',

  'billing.referenceRequired': 'Escribe la referencia del pago.',

  'billing.referenceTooLong': 'La referencia debe tener menos de 200 caracteres.',

  'billing.noteTooLong': 'La nota debe tener menos de 1.000 caracteres.',

  'billing.notSignedIn': 'Inicia sesión para enviar una solicitud de pago.',

  'billing.supportTitle': '¿Necesitas ayuda?',

  'billing.supportBody':
    'Envía el recibo y el correo de tu cuenta. Nunca envíes números de tarjeta, contraseñas ni códigos de un solo uso.',

  'billing.supportTelegram': 'Telegram',

  'billing.supportWhatsApp': 'WhatsApp',

  'billing.supportEmail': 'Correo de soporte',

  'billing.supportUnavailable':
    'Los enlaces de soporte no están configurados en esta versión. Inténtalo más tarde.',

  'billing.legalTitle': 'Antes de pagar',

  'billing.legalReview':
    'Cada pago manual lo revisa una persona. La aprobación no es automática.',

  'billing.legalNoAutoRenew':
    'Este es un pago único. No se renueva automáticamente.',

  'billing.legalRefund':
    'Los reembolsos y los impuestos se gestionan con soporte antes o después del pago.',

  'billing.legalNoCard':
    'fenixReader nunca pide datos de tarjeta. Paga dentro de la aplicación o del enlace que elijas.',

  'billing.legalPrice':
    'Los precios están en dólares estadounidenses. Soporte confirma cualquier impuesto aplicable antes de abrir el acceso.',

  'billing.legalPrivacy': 'Política de privacidad',
  'billing.legalTerms': 'Términos de uso',

  'billing.playTitle': 'Pago con Google Play',

  'billing.playBody':
    'Google Play gestiona el pago, el recibo y los reembolsos. fenixReader verifica la compra en el servidor antes de abrir Pro.',

  'billing.playContinue': 'Continuar con Google Play',

  'billing.playBusy': 'Abriendo Google Play…',

  'billing.playUnavailable':
    'El pago con Google Play no está disponible en esta versión. Contacta a soporte.',

  'billing.playCancelled':
    'La compra en Google Play se canceló. No se cobró nada.',

  'billing.playPendingTitle': 'Compra de Google Play recibida',

  'billing.playPendingBody':
    'La compra espera la verificación del servidor. Conserva tu recibo de Google Play; soporte puede ayudar si Pro no se abre.',

  'billing.playVerifiedTitle': 'Compra de Google Play verificada',

  'billing.playVerifiedBody':
    'Pro ya está activo en tu cuenta. Puedes cerrar esta hoja.',

  'billing.playVerifyFailed':
    'La compra aún no se pudo verificar. Conserva tu recibo de Google Play y contacta a soporte.',

  'billing.playNotConfigured':
    'La verificación de Google Play aún no está configurada. Conserva tu recibo de Google Play y contacta a soporte.',

  'billing.playNoProduct':
    'Este plan no tiene un producto de Google Play configurado.',

  'billing.manageTitle': 'Gestionar la suscripción',

  'billing.manageLede': 'Tu plan, la fecha de renovación y el canal de pago.',

  'billing.managePlan': 'Plan',

  'billing.manageStatus': 'Estado',

  'billing.manageChannel': 'Canal de pago',

  'billing.manageAccessUntil': 'Acceso hasta el {date}',

  'billing.manageNoRenewal': 'Pago manual · sin renovación automática',

  'billing.manageRenews': 'Se renueva el {date}',

  'billing.manageEnds': 'Termina el {date}',

  'billing.managePlay': 'Pagado con Google Play',

  'billing.manageManual': 'Pagado manualmente',

  'billing.manageFree': 'Plan gratuito',

  'billing.manageStatusFree': 'Gratis',

  'billing.manageStatusActive': 'Activo',

  'billing.manageStatusPastDue': 'Pago pendiente',

  'billing.manageStatusEnded': 'Terminado',

  'billing.manageRenewTitle': 'Renovar con un pago manual',

  'billing.manageRenewBody':
    'Elige un método, paga el monto exacto y envíanos la referencia. El acceso se extiende después de la aprobación.',

  'billing.manageRenew': 'Renovar {plan}',

  'billing.managePlayTitle': 'Gestionar en Google Play',

  'billing.managePlayBody':
    'Google Play gestiona el método de pago, la renovación y los reembolsos de este plan.',

  'billing.managePlayOpen': 'Abrir suscripciones de Google Play',

  'billing.manageRequestsTitle': 'Solicitudes de pago recientes',

  'billing.manageNoRequests': 'Todavía no hay solicitudes de pago manual.',

  'billing.requestStatus.pending': 'Pendiente de revisión',

  'billing.requestStatus.approved': 'Aprobado',

  'billing.requestStatus.rejected': 'No aprobado',

  'billing.requestRequestedOn': 'Enviado el {date}',

  'billing.requestPlan': '{plan} · {method}',

  'billing.manageSupport':
    '¿Dudas sobre un cobro, reembolso o impuesto? Contacta a soporte.',

  'billing.copyValue': 'Copiar',

  'billing.copied': 'Copiado',

  'billing.step.openLink': 'Abre el enlace de pago y envía el monto exacto.',

  'billing.step.sendHandle': 'Envía el monto exacto a este identificador.',

  'billing.step.sendAmount': 'Envía el monto exacto que aparece arriba.',

  'billing.step.keepReference':
    'Conserva el ID de la transacción o el número de confirmación.',

  'billing.step.submitForm':
    'Vuelve aquí y envía la referencia para revisión.',

  'billing.step.waitReview':
    'Soporte comprueba el pago y abre Pro después de aprobarlo.',

  'billing.step.contactSupport':
    'Contacta a soporte antes de pagar para que te enviemos el enlace o identificador vigente.',

  'billing.step.sendReceipt':
    'Envía el recibo y el correo de tu cuenta a soporte.',

  'billing.step.playCheckout': 'Continúa en la hoja de compra de Google Play.',

  'billing.step.playVerify':
    'fenixReader verifica la compra en el servidor.',

  'billing.step.waitVerify':
    'Espera la verificación. No pagues otra vez mientras está pendiente.',
} as const;
