# fenixReader privacy policy

**Version:** 0.1 · **Last updated:** 2026-12-10
**Status:** Version 0.1 · counsel review pending.
**Applies to:** the fenixReader web app at
`https://fenix-reader.sonderbox.cloud/`, the installable PWA, and the Android
Trusted Web Activity (TWA) published as `io.github.carloseur24.fenixreader`.

> **Not legal advice.** This policy describes the product's data flows so that
> counsel and the release owner can review it. It is not a legal opinion.
> Counsel must review it for Venezuela and for every country where the app is
> offered before this version is treated as final. Operator fields render from
> the production environment; when a value is missing, the bracketed
> placeholder stays visible so the gap is not hidden.

## 1. Who we are

fenixReader is an independent reading app. In this policy, **“fenixReader”**,
**“we”**, **“us”** and **“our”** mean the operator of the app:

- **Operator legal name:** `[OPERATOR: legal name]`
- **Tax ID / RIF:** `[OPERATOR: RIF or tax ID]`
- **Registered address:** `[OPERATOR: registered address, Venezuela]`
- **Jurisdiction:** Bolivarian Republic of Venezuela
- **Support and privacy contact:** carloseur24.fenixreader@gmail.com
- **Production site:** https://fenix-reader.sonderbox.cloud/

Write to the support address with the subject **“Privacy request”** for access,
correction, export or deletion requests. The published policy must use the same
contact details as the website and the Google Play listing. If a separate
privacy address is published later, this section will name it.

For account and payment-request data, the operator is the data controller. For
the local library, you control the data on your device; we do not receive it.

## 2. The short version

- **Reading is local-first and does not require an account.** Books, notes,
  highlights, vocabulary, covers and reading progress stay on your device.
- **We do not store your library on a server.** We cannot read, recover or
  restore books or notes that exist only in your browser.
- **An account is optional.** It provides sign-in, plan status and, where
  enabled, hosted AI and usage limits. Signing in does not upload your library.
- **AI features are user-initiated.** When you use one, the text needed for that
  request is sent to the AI provider. We do not train our own models on your
  text; the provider's terms govern its retention and training.
- **Payments are manual or peer-to-peer.** To review a payment we store the plan,
  method, reference, optional note and status. We do not ask for card numbers,
  CVV/CVC, bank passwords, one-time codes or wallet keys.
- **Web import fetches public pages.** You must have the right to use the page,
  and the fetcher respects robots and legal restrictions. Translations are
  private copies, not a public catalogue.
- **No ads, no third-party analytics and no sale of personal data.**
- **The Android app is reader-only.** It has no in-app purchase, price, plan CTA
  or external-payment link in app mode. Manual payment happens on the web.
- **The app is not directed to children.** Local reading does not require an
  account; an account requires the age required by local law (at least 13, or 16
  where local law sets a higher age).

## 3. What stays on your device

The following is stored in your browser's storage for the fenixReader origin
(IndexedDB, Cache Storage and localStorage), not in a fenixReader library on a
server:

- imported EPUB, PDF and Markdown files, plus their extracted text and covers;
- your shelf, reading progress, bookmarks and reading settings;
- notes, highlights, vocabulary entries and note groups;
- web-imported articles and their source metadata;
- translation jobs, translated chapters and derived translated books;
- AI provider preferences, model choices and custom endpoint URLs;
- bring-your-own-key (BYOK) API keys, encrypted with a non-extractable AES-GCM
  device key before they are written to IndexedDB;
- the Supabase session token, if you sign in;
- drafts you have not submitted, such as an unsent note or form entry.

**We do not persist book files or extracted book text on our servers.** When you
use web import, the fetch function returns the extracted text to your browser.
When you use hosted AI, the gateway forwards the request to the provider; it does
not keep the prompt or book text in the application log.

No account is required to read, import, annotate or export your own notes. The
app works offline after it has loaded, using the files already stored on the
device.

### Android and browser storage

The Android app is a **Trusted Web Activity**: it runs the web app in a
TWA-capable browser (normally Chrome). The library therefore lives in that
browser's storage for the fenixReader origin.

- **Uninstalling the Android app does not delete the library.** The data belongs
  to the browser profile, not to the APK.
- **Clearing the browser's site data for fenixReader deletes the library.**
- If you use another browser or another TWA provider, that browser's storage and
  retention rules apply.
- If browser or device backups are enabled, the library may be included in a
  backup controlled by your browser, device or backup provider. We do not
  control those backups.

The Android shell sets `allowBackup="false"` for its own data. That does not
change the browser's backup behaviour for the origin.

## 4. Optional account and entitlement

Signing in is optional. You can use Google sign-in or an email magic link. Auth
is provided by **Supabase**, which processes account data on our behalf.

When you create an account, we store:

- your email address;
- your Supabase user ID;
- the display name and avatar URL returned by Google, if you use Google
  sign-in;
- your profile display fields;
- your plan/entitlement status, the provider (`manual` or `play`), the period
  end and whether the plan renews (manual plans do not renew automatically);
- a manual payment request: plan, payment method, reference, optional note,
  status and timestamps;
- an account-deletion request, if you make one.

We do **not** store your books, notes, highlights, vocabulary, reading progress
or translated books in the account. Signing in does not sync or upload the
library.

Account tables use **row-level security (RLS)**: a signed-in user can read and
change only their own rows. The public Supabase anon key is designed to be
public; RLS is what protects the data. A service-role key is server-only and is
never shipped to the browser.

The session token is kept in the browser's local storage so you stay signed in.
Signing out removes the local session and attempts to revoke it on the server.
We use your email for sign-in and account notices, not marketing. The email
delivery provider used by Supabase processes your address to send the magic
link. Google processes your Google account data under Google's privacy policy
when you choose Google sign-in.

We do **not** sell account data or use it for targeted advertising.

### Deleting your account

The account menu has a **Delete account** request. It records a request for the
signed-in user. The operator then completes the deletion of the account row and
its associated profile, entitlement and payment-request records, unless a legal,
tax or accounting obligation requires us to keep a particular record.

You can also email the support address. We may need to verify that the request
comes from the account owner.

**Deleting the account does not delete the local library.** To remove local
data, clear the fenixReader site data in the browser. Uninstalling the Android
app alone is not enough.

A manual plan does not renew automatically. Deleting the account can end the
remaining paid period, so contact support before deleting if you still need that
access. If a Google Play purchase is enabled in a future build, manage or cancel
it in Google Play.

## 5. AI features

AI features are optional and run only when you invoke them: Ask, selection
Translate/Define, the translation studio, optional web-import cleanup, and
similar actions. The app sends only the text needed for the request, such as
your question, the selected passage, a bounded set of book context, a chapter
batch for translation, or the extracted article text. It does not upload the
whole library.

### Hosted mode

In hosted mode, requests go to fenixReader's `/api/ai` gateway, hosted on
**Netlify**, and are forwarded to the AI provider configured for the service.
The provider label configured for the build is shown in the app's AI settings;
if no label is configured, the app shows a neutral “AI” label. The operator may
change providers. If the label is empty and you need to know which provider will
receive your text, contact support before sending sensitive material.

Our application-level AI usage log records counts and operational metadata:
mode, token counts, estimated cost, outcome, status, model, latency, a UTC day,
your Supabase user ID if signed in, and a daily key derived from your IP address
(a hash, not the raw address in that log). **It does not record prompt text,
message text, book text, API keys or raw IP addresses.**

Our hosting provider processes standard request metadata (such as IP address,
user agent and timestamps) in its own logs under its terms.

### Bring your own key (BYOK)

In BYOK mode you choose a provider and enter your own API key. The key is
encrypted on the device and decrypted only in memory for a request. Requests
normally go directly from your browser to the provider you chose. For a custom
endpoint configured to use the same-origin relay, the request may pass through
`/api/chat`, which forwards the key once and does not store it.

### What the AI provider sees

The AI provider receives the text needed for the request and, in BYOK mode, your
key. The provider's own privacy policy, retention period, training rules and
cross-border processing apply. **We do not use your text to train our own
models.** We cannot promise that a provider deletes or does not train on a
request. Do not send confidential, sensitive or third-party text unless you
accept the provider's terms and have the right to send it.

AI output can be incomplete or wrong. It is not professional, legal, medical or
financial advice, and a machine translation is not a guarantee of accuracy.
Verify important answers against the book and other sources.

## 6. Manual payments and plans

We offer **Brasa** (free), **Llama** (US$15 per month) and **Fénix** (US$150 per
year). Prices are in US dollars. Manual payment is the default worldwide model;
available methods depend on region, provider availability and the amount, and
may change.

Current manual methods include:

- a **Tropipay** payment link;
- **Binance Pay**;
- **Zinli**;
- **PayPal**;
- **Zelle** or a US account transfer.

Support is available through **Telegram**, **WhatsApp** or email. The app may
show the method, instructions and support links. Pay only through details
published in the app or by support. We are not responsible for a transfer made
to a third party or to details that we did not publish.

When you submit a payment request, we store the plan, payment method, reference,
optional note, status and timestamps, linked to your account. Support reviews
the request and activates access only after approval. A pending request does not
unlock paid features. A manual plan does **not** renew automatically and we do
**not** store a payment method or charge you later.

**We never ask for or store card numbers, CVV/CVC, bank passwords, one-time
codes, wallet seed phrases or private keys.** Payment providers process the
transfer under their own terms and may show us your name, email, amount, date
and reference. We do not control their retention. A provider's payment
confirmation is not a tax receipt; ask support for a receipt.

For manual payments, the operator, not a merchant of record, is responsible for
the sale, applicable taxes and receipts. Refund requests are handled through
support and reviewed individually; if approved, the amount is returned through
the original payment method where possible. Nothing in this section limits a
mandatory consumer right. If you start a chargeback or payment dispute, contact
support first; access may be suspended while the dispute is reviewed.

### Android and Play

The Android app is **reader-only**. It does not contain an in-app purchase, a
subscription purchase, a price, a plan CTA, a manual-payment instruction or an
external-payment link in app mode. Manual payment happens on the web, and the
app-mode guard hides the purchase entry points.

If a future build enables Google Play Billing behind its build flag and the Play
Console products, server verification and notifications are configured, Google
processes the payment under Google Play's terms. We would receive a purchase
token and entitlement status, not card data. The Play listing, this policy and
the terms would be updated before that build ships. Google Pay is not used for
these digital plans.

## 7. Web import

When you import an article from a URL, the URL is sent to fenixReader's
`/api/fetch-page` function on Netlify. The function fetches the public page,
checks the URL and robots/legal restrictions, extracts readable text and returns
it to the app. It does not send your cookies or authorization headers upstream,
and it does not add the URL to a server-side reading history.

You are responsible for importing only content you are allowed to access and
use, and for respecting the source site's terms and `robots.txt`. Do not use web
import to bypass a paywall, login wall, DRM or another technical access control.
The app may show a notice before import; it does not replace your responsibility
to check the source terms. We may refuse or block a URL or domain for legal,
security or abuse reasons.

If you choose AI cleanup, the extracted text is sent to the AI provider through
the same AI path described above. The imported document is then stored locally.
We do not publish imported articles or add them to a public catalogue.

## 8. Translations

The translation studio creates a private derived EPUB from a book you already
imported. The source book is untouched, the derived book and its alignment data
stay in IndexedDB, and there is no public translated catalogue, share link or
export-to-share flow.

Translation involves processing: the chapter text you translate is sent to the
AI provider in bounded batches. The provider's terms apply to that text. We do
not publish the translation or add it to a library.

You must own the source book or have the rights needed to translate it. A
translation does not give you rights you did not already have. Do not
redistribute, share, sell or publish translated text or a derived EPUB. Machine
translation can be wrong; verify it before relying on it.

## 9. Speech and microphone

- **Listen** uses the browser's `speechSynthesis` and the device's speech
  voices. The text being read is handled by the browser and the device speech
  engine. fenixReader does not receive the audio.
- **Dictation** uses the browser's Web Speech recognition service. The browser
  asks for microphone permission; the Android shell itself requests no
  microphone permission. Audio may be processed by the browser's speech
  provider under its terms. fenixReader receives the transcript in the page and
  stores it only where you save it (for example, in a note).

## 10. Analytics, logs and diagnostics

- We do **not** use third-party analytics, advertising SDKs, session recording or
  cross-site tracking in the app.
- We do **not** sell personal data or use it for targeted advertising.
- The app has no advertising ID permission and no access to location, contacts,
  calendar, camera, health data or installed-app lists. A cover image you choose
  through the browser's file picker is handled as local book data, not as access
  to your photo library.
- Google Play collects crash and ANR diagnostics for apps distributed through
  Play and shows them to the developer in **Play vitals**. This is Google's
  platform service, not an analytics SDK embedded by us.
- Our hosting and function providers process standard request metadata in their
  logs for security, reliability and abuse prevention.

If a third-party analytics or crash SDK is added later, this policy and the Play
Data safety form must be updated **before** that build ships.

## 11. When we share data

We share data only with service providers that help operate the app, or when the
law requires it:

| Provider | Purpose | Data |
|---|---|---|
| Supabase | Authentication, account database, entitlement and payment requests | Email, user ID, profile fields, session, plan/entitlement and payment-request records |
| Netlify | Web hosting and server functions | Request metadata; AI prompts and web-import text in transit |
| Google | Google sign-in; Play distribution and vitals; browser speech services | Google account data for sign-in; Play diagnostics; speech audio handled by the browser |
| The hosted AI provider, or the provider you choose in BYOK | Generate AI responses | The text needed for the request; in BYOK, your key |
| Tropipay, Binance Pay, Zinli, PayPal, Zelle/US bank | Process a manual payment | Payment data handled by that provider; we receive the method/reference/status and may see name, email, amount and date |
| Telegram, WhatsApp, email provider | Support messages | The message content and contact details you send |

These providers may process data in the United States or other countries. Their
contracts and privacy policies govern their processing. We do not authorize them
to sell your data.

We may disclose data if required by valid legal process, to protect the rights
and safety of users or the service, to investigate fraud or abuse, or in
connection with a reorganisation of the project. We do not share the contents of
your local library because we do not have it.

## 12. Retention

- **Local library data:** retained on your device until you delete it. We cannot
  delete it remotely because we do not have a copy.
- **Account data:** retained while your account exists and until a deletion
  request is completed, subject to legal retention obligations.
- **Payment requests and receipts:** retained only as long as needed to grant and
  verify entitlement, keep accounting/tax records, prevent fraud and handle
  disputes, then deleted or anonymised.
- **AI usage records:** retained only as long as needed for quotas, abuse
  prevention, budget reconciliation, security and legal obligations. They do not
  contain prompt text.
- **Support correspondence:** retained as long as needed to resolve the request
  and meet legal obligations.
- **Hosting logs:** retained by the hosting provider under its own retention
  schedule.

When a record is no longer needed, we delete it or anonymise it.

## 13. Security

We use HTTPS for network traffic, Supabase row-level security for account
tables, server-side entitlement checks, and WebCrypto AES-GCM encryption for
BYOK keys at rest. A service-role key stays on the server and is never shipped
to the browser. Access to production systems is limited to the operator and
authorised support.

No system is perfectly secure. A compromised browser profile, extension,
dependency or device can expose data that is decrypted or displayed in the page.
Protect your device and browser profile, and use a unique provider key with a
spend limit where possible. We do not claim end-to-end encryption.

## 14. Your choices and rights

You can:

- use the reader without an account;
- sign out at any time;
- delete individual books, notes, highlights and groups in the app;
- clear all local data by clearing the fenixReader site data in your browser;
- request access to, correction of, an export or copy of, or deletion of your
  account data through the account menu or the support address;
- object to or restrict certain processing, where applicable law provides that
  right;
- complain to your data-protection authority.

We may need to verify your identity before acting on an account request. Deleting
your account does not delete local data on a device we cannot access. A manual
plan does not renew automatically; deleting the account may end the remaining
paid period.

We do not sell personal data, so there is no “sale” opt-out. We do not use
personal data for targeted advertising.

## 15. Children

fenixReader is a general-purpose reader and is not directed to children under 13
(or under 16 where local law sets a higher age). Do not create an account if you
are below the age required by your local law. If we learn that an account belongs
to a child below that age, we will delete the account. Local reading does not
require an account.

Books you import may contain content intended for adults. The app does not
supply or moderate your imported books.

## 16. International transfers

Our providers may process data outside your country. Where required, transfers
rely on the provider's contractual safeguards, such as standard contractual
clauses. Contact us if you need the current details for a provider.

## 17. Changes

We may update this policy when the app or the law changes. The “Last updated”
date will change, and material changes will be announced in the app or on the
website before they take effect where required. Continuing to use the app after
an update means you accept the revised policy, to the extent the law allows.

## 18. Contact

Use **carloseur24.fenixreader@gmail.com** for privacy and support requests. The
app and the support page may also publish Telegram and WhatsApp links. For legal
notices, write to the operator address in section 1.

Do not send a copy of your library, API keys, card numbers, bank credentials or
other sensitive files unless we ask for a specific, limited item. If someone
asks for those in our name, stop and report it through the published support
channel.

---

## Resumen en español (informativo)

- Leer no requiere cuenta. Los libros, notas, subrayados, vocabulario, portadas
  y progreso se guardan en el navegador del dispositivo; no se suben a una
  biblioteca de fenixReader.
- La cuenta es opcional. Supabase guarda el correo, el identificador de usuario,
  el perfil, el plan y las solicitudes de pago manual. Iniciar sesión no sube tu
  biblioteca.
- Las funciones de IA envían al proveedor solo el texto necesario para la
  solicitud. No entrenamos nuestros propios modelos con tu texto; el proveedor
  aplica sus políticas de retención y entrenamiento. No envíes secretos.
- Los pagos son manuales o P2P: Tropipay, Binance Pay, Zinli, PayPal, Zelle o
  transferencia a una cuenta de EE. UU., con soporte por Telegram, WhatsApp o
  correo. Guardamos el plan, método, referencia, nota y estado para revisión. No
  pedimos ni guardamos números de tarjeta, CVV, contraseñas bancarias, códigos de
  un solo uso ni claves de billetera.
- La aprobación es manual; el acceso se activa después de la revisión. No hay
  renovación automática ni cargo recurrente.
- La importación web obtiene páginas públicas y respeta robots y restricciones
  legales. Las traducciones son copias privadas; no hay catálogo público ni
  enlace para compartirlas.
- No hay anuncios, analítica de terceros ni venta de datos. Google Play recopila
  diagnósticos de fallos y ANR (Play vitals) como parte de la plataforma.
- Desinstalar la app de Android no borra la biblioteca; borrar los datos del
  sitio en el navegador sí la borra.
- Para eliminar la cuenta, usa la opción en la app o escribe al correo de
  soporte. Los datos locales del dispositivo no se borran con la cuenta.
- Este documento es un borrador y no constituye asesoría legal. Debe ser revisado
  por un abogado antes de publicarse.
