/* The "who are you" ask — locked wording + baked translations.
 *
 * Ben locked the English master on 2026-07-11 (brief unlinked-sender-autopilot,
 * locked decision #4). Translations are PRE-BAKED for the trade languages we
 * actually see — reviewed once, deterministic, no model call at send time and
 * no risk of a live mistranslation of a locked sentence. Anything outside this
 * map falls back to English (locked decision: EN is the master).
 *
 * KEEP IN LOCKSTEP with sprks-worker src/ai/identityPipeline.ts (the worker
 * carries the same map — two repos, one wording). If Ben re-words the ask,
 * change BOTH files in the same change.
 */

export const ASK_MESSAGES: Record<string, string> = {
  en: "Hi! So your messages always reach the right person on our side — could you share your name and company? And please be so kind as to share your business card.",
  de: "Hallo! Damit Ihre Nachrichten bei uns immer die richtige Person erreichen — dürfen wir Sie um Ihren Namen und Ihre Firma bitten? Und seien Sie bitte so freundlich, uns Ihre Visitenkarte zu schicken.",
  fr: "Bonjour ! Pour que vos messages arrivent toujours à la bonne personne chez nous — pourriez-vous nous indiquer votre nom et votre société ? Et auriez-vous l'amabilité de nous envoyer votre carte de visite ?",
  nl: "Hallo! Zodat uw berichten bij ons altijd bij de juiste persoon terechtkomen — mogen wij uw naam en bedrijf weten? En zou u zo vriendelijk willen zijn uw visitekaartje te delen?",
  ru: "Здравствуйте! Чтобы ваши сообщения всегда попадали к нужному человеку с нашей стороны — подскажите, пожалуйста, ваше имя и компанию. И будьте добры, пришлите вашу визитку.",
  es: "¡Hola! Para que sus mensajes lleguen siempre a la persona adecuada de nuestro equipo — ¿podría indicarnos su nombre y su empresa? Y tenga la amabilidad de compartir su tarjeta de visita.",
  it: "Salve! Perché i suoi messaggi arrivino sempre alla persona giusta da noi — potrebbe indicarci il suo nome e la sua azienda? E sia così gentile da inviarci il suo biglietto da visita.",
  pt: "Olá! Para que as suas mensagens cheguem sempre à pessoa certa do nosso lado — poderia indicar o seu nome e a sua empresa? E, por favor, tenha a gentileza de partilhar o seu cartão de visita.",
  hi: "नमस्ते! ताकि आपके संदेश हमारी ओर से हमेशा सही व्यक्ति तक पहुँचें — कृपया अपना नाम और कंपनी बताएँ। और कृपया अपना बिज़नेस कार्ड भी साझा करें।",
  ar: "مرحباً! لكي تصل رسائلكم دائماً إلى الشخص المناسب لدينا — هل يمكنكم مشاركة اسمكم واسم شركتكم؟ ويرجى التكرم بإرسال بطاقة العمل الخاصة بكم.",
  zh: "您好！为了让您的消息始终能送达我们这边合适的负责人——能否告知您的姓名和公司？也请您方便时分享一下您的名片。",
  tr: "Merhaba! Mesajlarınızın tarafımızda her zaman doğru kişiye ulaşması için — adınızı ve firmanızı paylaşır mısınız? Ayrıca kartvizitinizi de gönderirseniz seviniriz.",
};

/** Resolve a BCP-47-ish detected language ("de", "de-AT", "pt_BR"…) to a baked
 *  translation key, falling back to English. */
export function askLangFor(detected: string | null | undefined): string {
  const base = (detected ?? "").trim().toLowerCase().split(/[-_]/)[0];
  return base && ASK_MESSAGES[base] ? base : "en";
}

export function askMessageFor(detected: string | null | undefined): { lang: string; body: string } {
  const lang = askLangFor(detected);
  return { lang, body: ASK_MESSAGES[lang] };
}
