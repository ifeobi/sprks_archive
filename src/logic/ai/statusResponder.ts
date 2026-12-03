/* ═══ statusResponder — Tier-1 status-inquiry agent ═══
   Per brief: src/docs/briefs/inbox-pipeline-v2.md §2 decision 19
   ("Phase 12 = status_responder, opt-in per Conversation") +
   §5 criterion 14 ("drafts when intent_detector flags status_inquiry;
   auto-sends only when releaseTrust.autoStatus is true; otherwise drops
   a ProposalCard") + story C12 (Goldberg Hebrew auto-reply, zero clicks).

   MOCK implementation. A real backend does this in two steps:
     1. `intent_detector` tags the inbound message (`status_inquiry` vs
        other intents). It reads history + parsedSpec, not just keywords.
     2. `status_responder` reads the Deal's current stage + ETA from the
        production system and drafts a reply in the client's preferred
        language, company voice, short.

   Here we approximate with:
     - `detectStatusInquiry` — keyword-level intent tagger across en/fr/
       de/ru/it/nl. Good enough for demo traffic where we control the
       test-inbound copy. Returns boolean because there's only one intent
       this module cares about.
     - `draftStatusReply` — per-stage template matrix keyed on the six
       supported languages, with seller name + brand entity + deal title
       interpolated. Keeps the voice consistent with `releaseCaption.ts`
       (same entity name, same sign-off shape) so the client can't tell
       from wording alone whether the reply came through the manual
       release path or the Tier-1 auto-send path.

   Same language scope as the translator (brief §2 decision 20): en/fr/
   de/ru/it/nl. Arabic / Hebrew / Mandarin deferred. Story C12's Hebrew
   auto-reply is therefore symbolically represented — the Goldberg thread
   falls through to English on purpose until the full language set lands. */

export type StatusLang = "en" | "fr" | "de" | "ru" | "it" | "nl" | "es";

/* Subset of DeskStore's Stage union — duplicated as a string literal
   here to avoid importing DeskStore (circular — DeskStore imports
   this module, not the other way). Kept in sync manually. */
export type StatusStage =
  | "new"
  | "quoted"
  | "confirmed"
  | "production"
  | "ready"
  | "ship";

/** Does this free-text look like a client asking "where's my order?".
    Keyword match across the six supported languages. Case-insensitive.
    Empty / whitespace-only strings return false. The caller decides
    whether the match matters — usually gated by message.direction === "in"
    and message.visibility === "client". */
export function detectStatusInquiry(text: string): boolean {
  const t = text.toLowerCase();
  if (!t.trim()) return false;

  const patterns: RegExp[] = [
    /* English — "any update", "when", "ready?", "tracking?" */
    /\b(status|update|any news|any word|ready|shipped|shipping|tracking|when)\b/,
    /* French — "quand", "prêt(e)", "expédié", "livraison", "où en est" */
    /\b(statut|nouvelles|avancement|pr[eê]t[e]?|exp[eé]di|quand|livrai)\b/,
    /* German — "fertig", "bereit", "versandt", "wann", "stand" */
    /\b(status|stand|fertig|bereit|versandt|lieferung|wann)\b/,
    /* Russian — "статус", "готов(а)", "когда", "доставка" */
    /(статус|готов[аы]?|когда|отправ|доставк|новости)/,
    /* Italian — "stato", "pronto/pronta", "quando", "spedito" */
    /\b(stato|pronto|pronta|quando|spedi|consegn|aggiornamento)\b/,
    /* Dutch — "klaar", "wanneer", "verzonden", "bericht" */
    /\b(status|klaar|wanneer|verzonden|verzending|bericht)\b/,
  ];

  return patterns.some((p) => p.test(t));
}

/* ─── Client-facing stage labels per language ───
   These render in the ProposalCard's `toStage` pill and in the draft
   body. Keep them short — pills are narrow and clients skim. */
const STAGE_LABELS: Record<StatusStage, Record<StatusLang, string>> = {
  new: {
    en: "Enquiry received",
    fr: "Demande reçue",
    de: "Anfrage registriert",
    ru: "Запрос получен",
    it: "Richiesta ricevuta",
    nl: "Aanvraag ontvangen",
    es: "Consulta recibida",
  },
  quoted: {
    en: "Quotation prepared",
    fr: "Devis en cours",
    de: "Angebot erstellt",
    ru: "Предложение готово",
    it: "Preventivo pronto",
    nl: "Offerte opgesteld",
    es: "Presupuesto preparado",
  },
  confirmed: {
    en: "Order confirmed",
    fr: "Commande confirmée",
    de: "Auftrag bestätigt",
    ru: "Заказ подтверждён",
    it: "Ordine confermato",
    nl: "Bestelling bevestigd",
    es: "Pedido confirmado",
  },
  production: {
    en: "In production",
    fr: "En atelier",
    de: "In Produktion",
    ru: "В производстве",
    it: "In lavorazione",
    nl: "In productie",
    es: "En producción",
  },
  ready: {
    en: "Ready for pickup/shipping",
    fr: "Prêt à expédier",
    de: "Zur Abholung bereit",
    ru: "Готов к отправке",
    it: "Pronto per la spedizione",
    nl: "Klaar voor verzending",
    es: "Listo para envío",
  },
  ship: {
    en: "Shipped",
    fr: "Expédié",
    de: "Versandt",
    ru: "Отправлено",
    it: "Spedito",
    nl: "Verzonden",
    es: "Enviado",
  },
};

/** Short client-friendly stage label in the requested language.
    Falls back to English if the language isn't in our matrix. */
export function stageLabel(stage: StatusStage, lang: StatusLang): string {
  return STAGE_LABELS[stage]?.[lang] ?? STAGE_LABELS[stage]?.en ?? stage;
}

/** Translate a canonical Inquiry Stage (from DeskStore) to the
    client-facing StatusStage taxonomy. The 6 client-facing states map
    1:1 to canonical / legacy pairs. Terminal stages (won/lost/archived/
    captured) return null — the caller should not generate a reply for
    those. */
export function toStatusStage(stage: string): StatusStage | null {
  switch (stage) {
    case "intake":
    case "new":
      return "new";
    case "inConvo":
    case "quoted":
      return "quoted";
    case "agreed":
    case "confirmed":
      return "confirmed";
    case "production":
      return "production";
    case "ready":
      return "ready";
    case "ship":
      return "ship";
    default:
      return null; // captured / won / lost / archived
  }
}

/* ─── Reply templates per stage per language ───
   Each template is a short client-facing paragraph. Keep it to 2-3
   sentences so WhatsApp readers can scan on mobile without scrolling.
   Placeholders: {{title}} = deal title, {{signed}} = signer name,
   {{entity}} = brand name. */
const REPLY_TEMPLATES: Record<StatusStage, Record<StatusLang, string>> = {
  new: {
    en: "Hi, thanks for reaching out about {{title}} — we've logged your enquiry and will come back to you shortly with options.\n\nBest,\n{{signed}} · {{entity}}",
    fr: "Bonjour, merci pour votre intérêt concernant {{title}} — nous avons bien enregistré votre demande et reviendrons vers vous très prochainement avec des propositions.\n\nCordialement,\n{{signed}} · {{entity}}",
    de: "Guten Tag, vielen Dank für Ihre Anfrage zu {{title}} — wir haben sie registriert und melden uns in Kürze mit Vorschlägen.\n\nBeste Grüße,\n{{signed}} · {{entity}}",
    ru: "Добрый день, спасибо за интерес к {{title}} — ваша заявка зарегистрирована, вернёмся с предложениями в ближайшее время.\n\n{{signed}} · {{entity}}",
    it: "Salve, grazie per l'interesse su {{title}} — abbiamo registrato la richiesta e le torneremo con proposte a breve.\n\nCordiali saluti,\n{{signed}} · {{entity}}",
    nl: "Hallo, bedankt voor uw interesse in {{title}} — we hebben uw aanvraag geregistreerd en komen binnenkort terug met opties.\n\nMet vriendelijke groet,\n{{signed}} · {{entity}}",
    es: "Buenos días, gracias por su interés en {{title}} — hemos registrado su consulta y volveremos en breve con propuestas.\n\nUn saludo,\n{{signed}} · {{entity}}",
  },
  quoted: {
    en: "Hi, your quotation for {{title}} is prepared and was sent via the main thread — let us know if you'd like to adjust any spec or discuss terms.\n\nBest,\n{{signed}} · {{entity}}",
    fr: "Bonjour, le devis pour {{title}} a été préparé et envoyé dans le fil principal — dites-nous si vous souhaitez ajuster un critère ou en discuter.\n\nCordialement,\n{{signed}} · {{entity}}",
    de: "Guten Tag, das Angebot zu {{title}} ist erstellt und wurde im Hauptverlauf versendet — sagen Sie uns Bescheid, falls Sie Anpassungen oder ein Gespräch wünschen.\n\nBeste Grüße,\n{{signed}} · {{entity}}",
    ru: "Добрый день, предложение по {{title}} подготовлено и отправлено в основной переписке — напишите, если хотите что-то скорректировать или обсудить.\n\n{{signed}} · {{entity}}",
    it: "Salve, il preventivo per {{title}} è pronto e le è stato inviato nel thread principale — ci faccia sapere se desidera modifiche o parlarne insieme.\n\nCordiali saluti,\n{{signed}} · {{entity}}",
    nl: "Hallo, de offerte voor {{title}} is klaar en in het hoofdgesprek verstuurd — laat het weten als u specificaties wilt aanpassen of het wilt bespreken.\n\nMet vriendelijke groet,\n{{signed}} · {{entity}}",
    es: "Buenos días, el presupuesto de {{title}} está preparado y enviado en el hilo principal — díganos si desea ajustar algo o comentarlo.\n\nUn saludo,\n{{signed}} · {{entity}}",
  },
  confirmed: {
    en: "Hi, your order {{title}} is confirmed on our side. Production queue is scheduled — we'll update you as soon as it enters the atelier.\n\nBest,\n{{signed}} · {{entity}}",
    fr: "Bonjour, votre commande {{title}} est confirmée chez nous. La mise en atelier est planifiée — nous vous informerons dès que la production débute.\n\nCordialement,\n{{signed}} · {{entity}}",
    de: "Guten Tag, Ihre Bestellung {{title}} ist bei uns bestätigt. Die Produktion ist eingeplant — wir informieren Sie, sobald sie in der Werkstatt beginnt.\n\nBeste Grüße,\n{{signed}} · {{entity}}",
    ru: "Добрый день, ваш заказ {{title}} подтверждён. Поставлен в производственную очередь — сообщим, как только начнётся изготовление.\n\n{{signed}} · {{entity}}",
    it: "Salve, l'ordine {{title}} è confermato. È in coda di produzione — la aggiorneremo appena entra in atelier.\n\nCordiali saluti,\n{{signed}} · {{entity}}",
    nl: "Hallo, uw bestelling {{title}} is bevestigd. Staat in de productieplanning — we laten het weten zodra het atelier ermee begint.\n\nMet vriendelijke groet,\n{{signed}} · {{entity}}",
    es: "Buenos días, su pedido {{title}} está confirmado. Ya está en la cola de producción — le avisaremos en cuanto entre en el taller.\n\nUn saludo,\n{{signed}} · {{entity}}",
  },
  production: {
    en: "Hi, {{title}} is in the atelier right now. We'll share photos as soon as the main setting stage is complete.\n\nBest,\n{{signed}} · {{entity}}",
    fr: "Bonjour, {{title}} est actuellement à l'atelier. Nous partagerons des photos dès que l'étape de sertissage sera terminée.\n\nCordialement,\n{{signed}} · {{entity}}",
    de: "Guten Tag, {{title}} ist derzeit in der Werkstatt. Wir senden Fotos, sobald die Fassungs-Etappe abgeschlossen ist.\n\nBeste Grüße,\n{{signed}} · {{entity}}",
    ru: "Добрый день, {{title}} сейчас в мастерской. Пришлём фотографии сразу после завершения этапа закрепки.\n\n{{signed}} · {{entity}}",
    it: "Salve, {{title}} è attualmente in atelier. Invieremo foto appena completata la fase di incastonatura.\n\nCordiali saluti,\n{{signed}} · {{entity}}",
    nl: "Hallo, {{title}} is op dit moment in het atelier. We sturen foto's zodra het zetten klaar is.\n\nMet vriendelijke groet,\n{{signed}} · {{entity}}",
    es: "Buenos días, {{title}} está ahora mismo en el taller. Compartiremos fotos en cuanto termine la fase de engaste.\n\nUn saludo,\n{{signed}} · {{entity}}",
  },
  ready: {
    en: "Hi, {{title}} is finished and ready. Let us know your preferred shipping method and we'll package it straight away.\n\nBest,\n{{signed}} · {{entity}}",
    fr: "Bonjour, {{title}} est terminé et prêt. Dites-nous votre mode d'expédition préféré et nous emballons immédiatement.\n\nCordialement,\n{{signed}} · {{entity}}",
    de: "Guten Tag, {{title}} ist fertiggestellt und abholbereit. Teilen Sie uns die gewünschte Versandart mit, und wir verpacken sofort.\n\nBeste Grüße,\n{{signed}} · {{entity}}",
    ru: "Добрый день, {{title}} готов. Сообщите, каким способом удобно отправить — упакуем сразу.\n\n{{signed}} · {{entity}}",
    it: "Salve, {{title}} è finito e pronto. Ci faccia sapere il metodo di spedizione preferito e procediamo subito con l'imballaggio.\n\nCordiali saluti,\n{{signed}} · {{entity}}",
    nl: "Hallo, {{title}} is klaar. Laat ons weten welke verzendmethode u verkiest, dan pakken we het direct in.\n\nMet vriendelijke groet,\n{{signed}} · {{entity}}",
    es: "Buenos días, {{title}} está terminado y listo. Indíquenos su método de envío preferido y lo empaquetamos de inmediato.\n\nUn saludo,\n{{signed}} · {{entity}}",
  },
  ship: {
    en: "Hi, {{title}} has shipped — tracking details are on the way in a separate message. Thanks for your patience.\n\nBest,\n{{signed}} · {{entity}}",
    fr: "Bonjour, {{title}} est expédié — le suivi arrive dans un message séparé. Merci pour votre patience.\n\nCordialement,\n{{signed}} · {{entity}}",
    de: "Guten Tag, {{title}} ist versandt — die Sendungsverfolgung folgt in einer separaten Nachricht. Vielen Dank für Ihre Geduld.\n\nBeste Grüße,\n{{signed}} · {{entity}}",
    ru: "Добрый день, {{title}} отправлен — трек-номер пришлём отдельным сообщением. Спасибо за терпение.\n\n{{signed}} · {{entity}}",
    it: "Salve, {{title}} è stato spedito — i dettagli di tracciamento arrivano con messaggio separato. Grazie per la pazienza.\n\nCordiali saluti,\n{{signed}} · {{entity}}",
    nl: "Hallo, {{title}} is verzonden — de tracking volgt in een apart bericht. Bedankt voor uw geduld.\n\nMet vriendelijke groet,\n{{signed}} · {{entity}}",
    es: "Buenos días, {{title}} ha sido enviado — el seguimiento llega en un mensaje aparte. Gracias por su paciencia.\n\nUn saludo,\n{{signed}} · {{entity}}",
  },
};

/* Language-aware ETA postscript — if the caller has an ETA hint, append
   it as an extra line before the sign-off so the client sees a concrete
   date. Returns empty string when no ETA is provided. */
const ETA_PREFIX: Record<StatusLang, string> = {
  en: "Expected: ",
  fr: "Prévu : ",
  de: "Erwartet: ",
  ru: "Ожидается: ",
  it: "Previsto: ",
  nl: "Verwacht: ",
  es: "Previsto: ",
};

/** Draft a client-facing reply for a status inquiry. Pure function —
    deterministic output for deterministic input, no store reads. The
    caller (DeskStore.simulateStatusInquiry) plugs in deal.stage, the
    contact's language, and formats the signature from the signed-by
    user. If the ETA is present the template wedges it in before the
    sign-off; otherwise the reply stands alone. */
export function draftStatusReply(args: {
  stage: StatusStage;
  dealTitle: string;
  signedByName: string;
  entity: string;
  language: StatusLang;
  etaNote?: string;
}): string {
  const { stage, dealTitle, signedByName, entity, language, etaNote } = args;
  const entityName =
    entity === "oj"
      ? "SampleJewelryCo"
      : entity === "br"
      ? "SampleTradingCo"
      : entity === "gd"
      ? "SampleRetailCo"
      : entity;

  const template = REPLY_TEMPLATES[stage]?.[language] ?? REPLY_TEMPLATES[stage]?.en ?? "";
  let body = template
    .replace(/\{\{title\}\}/g, dealTitle || "your order")
    .replace(/\{\{signed\}\}/g, signedByName)
    .replace(/\{\{entity\}\}/g, entityName);

  if (etaNote) {
    /* Insert the ETA on its own line right before the sign-off. The
       sign-off in every template starts with a blank line, so we split
       on the first "\n\n" to find it. */
    const splitAt = body.indexOf("\n\n");
    if (splitAt >= 0) {
      const head = body.slice(0, splitAt);
      const tail = body.slice(splitAt);
      body = `${head}\n\n${ETA_PREFIX[language]}${etaNote}${tail}`;
    }
  }

  return body;
}

/* Mock client-side inquiry text used by the demo simulator in DeskStore.
   When the seller clicks "Simulate client status inquiry" from the
   ConversationPanel kebab, we seed an inbound client message with this
   text in the client's preferred language so the responder has something
   plausible to react to. Kept here rather than in DeskStore so all the
   status-inquiry mocks live in one file. */
const INQUIRY_TEXT: Record<StatusLang, string> = {
  en: "Hi, any update on my order? 🙏",
  fr: "Bonjour, des nouvelles pour ma commande ?",
  de: "Hallo, gibt es Neuigkeiten zu meiner Bestellung?",
  ru: "Добрый день, есть новости по моему заказу?",
  it: "Buongiorno, novità sul mio ordine?",
  nl: "Hallo, al nieuws over mijn bestelling?",
  es: "Buenos días, ¿alguna novedad sobre mi pedido?",
};

/** Simulated inbound text for the kebab-menu demo trigger, in the
    client's language. Falls back to English. */
export function mockStatusInquiryText(lang: string): string {
  const l = (lang in INQUIRY_TEXT ? (lang as StatusLang) : "en");
  return INQUIRY_TEXT[l];
}
