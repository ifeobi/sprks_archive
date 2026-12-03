/* ═══ WHATSAPP TEMPLATES ═══
   Meta-approved WhatsApp Business templates for messaging outside the 24h
   session window. Variables are filled at send time by the template picker.

   Per brief: src/docs/briefs/inbox-pipeline-rebuild.md §5.5

   Categories (Meta standard):
   - utility: transactional (order confirmation, shipping, delivery)
   - marketing: promotional (requires explicit opt-in from client)
   - authentication: OTPs (not used here)

   Languages: EN, FR, DE, RU, IT, NL, ES. */

export type TemplateCategory = "utility" | "marketing" | "authentication";
export type TemplateLang = "en" | "fr" | "de" | "ru" | "it" | "nl" | "es";

export type WhatsAppTemplate = {
  id: string;
  /** Internal name (for picker) */
  name: string;
  /** Meta-registered name (dot.case) */
  metaTemplateName: string;
  language: TemplateLang;
  category: TemplateCategory;
  /** Usage tags for the slash-command picker */
  usageTags: string[];
  /** Template body with {{1}}, {{2}}, etc. placeholders */
  bodyTemplate: string;
  /** Human-readable labels for the variable slots */
  variableLabels: string[];
  /** Approved by Meta on this date */
  approvedAt: string;
  /** Which entities can use this template (some are entity-scoped). */
  entities: ("br" | "oj" | "gd" | "all")[];
  active: boolean;
};

export const whatsappTemplatesData: WhatsAppTemplate[] = [
  /* ─── UTILITY · ORDER / QUOTE ─── */
  {
    id: "tpl-001",
    name: "Quote sent",
    metaTemplateName: "quote_sent_v1",
    language: "en",
    category: "utility",
    usageTags: ["quote", "stone", "follow_up"],
    bodyTemplate:
      "Hi {{1}}, the quote for {{2}} is ready at {{3}}. Let me know if you'd like to proceed — I can hold the stone for 48 hours.",
    variableLabels: ["First name", "Stone spec", "Price"],
    approvedAt: "2026-01-15",
    entities: ["br", "oj", "all"],
    active: true,
  },
  {
    id: "tpl-002",
    name: "Devis envoyé",
    metaTemplateName: "quote_sent_v1",
    language: "fr",
    category: "utility",
    usageTags: ["quote", "stone", "follow_up"],
    bodyTemplate:
      "Bonjour {{1}}, le devis pour {{2}} est prêt à {{3}}. Faites-moi savoir si vous souhaitez continuer — je peux réserver la pierre pendant 48 heures.",
    variableLabels: ["Prénom", "Spec pierre", "Prix"],
    approvedAt: "2026-01-15",
    entities: ["gd", "all"],
    active: true,
  },
  {
    id: "tpl-003",
    name: "Angebot gesendet",
    metaTemplateName: "quote_sent_v1",
    language: "de",
    category: "utility",
    usageTags: ["quote", "stone", "follow_up"],
    bodyTemplate:
      "Hallo {{1}}, das Angebot für {{2}} ist fertig bei {{3}}. Bitte teilen Sie mir mit, ob Sie fortfahren möchten — ich kann den Stein 48 Stunden reservieren.",
    variableLabels: ["Vorname", "Stein", "Preis"],
    approvedAt: "2026-01-15",
    entities: ["br", "oj", "all"],
    active: true,
  },
  {
    id: "tpl-004",
    name: "Цена готова",
    metaTemplateName: "quote_sent_v1",
    language: "ru",
    category: "utility",
    usageTags: ["quote", "stone", "follow_up"],
    bodyTemplate:
      "{{1}}, цена на {{2}} готова — {{3}}. Если подходит, держу 48 часов. Жду ответа.",
    variableLabels: ["Имя", "Камень", "Цена"],
    approvedAt: "2026-01-15",
    entities: ["br", "all"],
    active: true,
  },

  /* ─── UTILITY · DEPOSIT RECEIVED ─── */
  {
    id: "tpl-005",
    name: "Deposit received",
    metaTemplateName: "deposit_received_v1",
    language: "en",
    category: "utility",
    usageTags: ["payment", "deposit"],
    bodyTemplate:
      "Hi {{1}}, your deposit of {{2}} has been received. We're now preparing {{3}}. I'll keep you updated.",
    variableLabels: ["First name", "Amount", "Order description"],
    approvedAt: "2026-01-20",
    entities: ["br", "oj", "all"],
    active: true,
  },
  {
    id: "tpl-006",
    name: "Acompte reçu",
    metaTemplateName: "deposit_received_v1",
    language: "fr",
    category: "utility",
    usageTags: ["payment", "deposit"],
    bodyTemplate:
      "Bonjour {{1}}, votre acompte de {{2}} a été reçu. Nous préparons maintenant {{3}}. Je vous tiens au courant.",
    variableLabels: ["Prénom", "Montant", "Description"],
    approvedAt: "2026-01-20",
    entities: ["gd", "all"],
    active: true,
  },
  {
    id: "tpl-007",
    name: "Anzahlung erhalten",
    metaTemplateName: "deposit_received_v1",
    language: "de",
    category: "utility",
    usageTags: ["payment", "deposit"],
    bodyTemplate:
      "Hallo {{1}}, Ihre Anzahlung von {{2}} ist eingegangen. Wir bereiten jetzt {{3}} vor. Ich halte Sie auf dem Laufenden.",
    variableLabels: ["Vorname", "Betrag", "Beschreibung"],
    approvedAt: "2026-01-20",
    entities: ["br", "oj", "all"],
    active: true,
  },

  /* ─── UTILITY · SHIPPING ─── */
  {
    id: "tpl-008",
    name: "Shipped with tracking",
    metaTemplateName: "shipped_with_tracking_v1",
    language: "en",
    category: "utility",
    usageTags: ["shipping", "tracking"],
    bodyTemplate:
      "Hi {{1}}, your order {{2}} has shipped via {{3}}. Tracking: {{4}}. Expected delivery: {{5}}.",
    variableLabels: ["First name", "Order ref", "Carrier", "Tracking number", "ETA"],
    approvedAt: "2026-01-25",
    entities: ["br", "oj", "all"],
    active: true,
  },
  {
    id: "tpl-009",
    name: "Expédié avec suivi",
    metaTemplateName: "shipped_with_tracking_v1",
    language: "fr",
    category: "utility",
    usageTags: ["shipping", "tracking"],
    bodyTemplate:
      "Bonjour {{1}}, votre commande {{2}} a été expédiée via {{3}}. Suivi : {{4}}. Livraison prévue : {{5}}.",
    variableLabels: ["Prénom", "N° commande", "Transporteur", "Suivi", "Livraison"],
    approvedAt: "2026-01-25",
    entities: ["gd", "all"],
    active: true,
  },
  {
    id: "tpl-010",
    name: "Отправлено с трекингом",
    metaTemplateName: "shipped_with_tracking_v1",
    language: "ru",
    category: "utility",
    usageTags: ["shipping", "tracking"],
    bodyTemplate:
      "{{1}}, заказ {{2}} отправлен через {{3}}. Трекинг: {{4}}. Ожидаемая доставка: {{5}}.",
    variableLabels: ["Имя", "Номер заказа", "Курьер", "Трек-номер", "ETA"],
    approvedAt: "2026-01-25",
    entities: ["br", "all"],
    active: true,
  },

  /* ─── UTILITY · APPOINTMENT REMINDER ─── */
  {
    id: "tpl-011",
    name: "Appointment reminder",
    metaTemplateName: "appointment_reminder_v1",
    language: "en",
    category: "utility",
    usageTags: ["appointment", "reminder"],
    bodyTemplate:
      "Hi {{1}}, reminder about our meeting {{2}} at {{3}}. See you soon!",
    variableLabels: ["First name", "Date", "Time"],
    approvedAt: "2026-01-20",
    entities: ["br", "oj", "gd", "all"],
    active: true,
  },
  {
    id: "tpl-012",
    name: "Rappel de rendez-vous",
    metaTemplateName: "appointment_reminder_v1",
    language: "fr",
    category: "utility",
    usageTags: ["appointment", "reminder"],
    bodyTemplate:
      "Bonjour {{1}}, rappel de notre rendez-vous {{2}} à {{3}}. À très vite !",
    variableLabels: ["Prénom", "Date", "Heure"],
    approvedAt: "2026-01-20",
    entities: ["gd", "all"],
    active: true,
  },

  /* ─── UTILITY · GENERIC FOLLOW-UP ─── */
  {
    id: "tpl-013",
    name: "Friendly follow-up",
    metaTemplateName: "friendly_follow_up_v1",
    language: "en",
    category: "utility",
    usageTags: ["follow_up"],
    bodyTemplate:
      "Hi {{1}}, just checking in on {{2}}. Let me know if you have any questions or if you'd like to proceed.",
    variableLabels: ["First name", "Subject"],
    approvedAt: "2026-02-01",
    entities: ["br", "oj", "gd", "all"],
    active: true,
  },
  {
    id: "tpl-014",
    name: "Suivi amical",
    metaTemplateName: "friendly_follow_up_v1",
    language: "fr",
    category: "utility",
    usageTags: ["follow_up"],
    bodyTemplate:
      "Bonjour {{1}}, petit suivi concernant {{2}}. N'hésitez pas si vous avez des questions ou si vous souhaitez continuer.",
    variableLabels: ["Prénom", "Sujet"],
    approvedAt: "2026-02-01",
    entities: ["gd", "all"],
    active: true,
  },
  {
    id: "tpl-015",
    name: "Freundliches Nachhaken",
    metaTemplateName: "friendly_follow_up_v1",
    language: "de",
    category: "utility",
    usageTags: ["follow_up"],
    bodyTemplate:
      "Hallo {{1}}, ich wollte mich zu {{2}} bei Ihnen melden. Lassen Sie mich wissen, wenn Sie Fragen haben oder fortfahren möchten.",
    variableLabels: ["Vorname", "Betreff"],
    approvedAt: "2026-02-01",
    entities: ["br", "oj", "all"],
    active: true,
  },

  /* ─── MARKETING · FIRST-TOUCH WEB LEAD (requires opt-in) ─── */
  {
    id: "tpl-016",
    name: "First touch — web lead recap",
    metaTemplateName: "web_lead_recap_v1",
    language: "en",
    category: "marketing",
    usageTags: ["new_lead", "first_touch", "web_bridge"],
    bodyTemplate:
      "Hello {{1}}, thanks for reaching out via {{2}}! I saw your inquiry about {{3}}. I'm attaching a screenshot of your form so we can pick up from here. How can I help?",
    variableLabels: ["First name", "Channel (ajediam.com / onlyjewels.com)", "Inquiry topic"],
    approvedAt: "2026-02-10",
    entities: ["br", "oj", "gd", "all"],
    active: true,
  },
  {
    id: "tpl-017",
    name: "Premier contact — récap web",
    metaTemplateName: "web_lead_recap_v1",
    language: "fr",
    category: "marketing",
    usageTags: ["new_lead", "first_touch", "web_bridge"],
    bodyTemplate:
      "Bonjour {{1}}, merci de nous avoir contactés via {{2}} ! J'ai vu votre demande concernant {{3}}. Je vous joins une capture de votre formulaire pour qu'on puisse continuer. Comment puis-je vous aider ?",
    variableLabels: ["Prénom", "Canal", "Demande"],
    approvedAt: "2026-02-10",
    entities: ["gd", "all"],
    active: true,
  },
];

/* Helper: filter templates by language + entity + tag */
export function findTemplates(opts: {
  language?: TemplateLang;
  entity?: "br" | "oj" | "gd";
  tag?: string;
}): WhatsAppTemplate[] {
  return whatsappTemplatesData.filter((t) => {
    if (!t.active) return false;
    if (opts.language && t.language !== opts.language) return false;
    if (opts.entity && !t.entities.includes(opts.entity) && !t.entities.includes("all")) return false;
    if (opts.tag && !t.usageTags.includes(opts.tag)) return false;
    return true;
  });
}

/* Helper: fill a template body with variables */
export function fillTemplate(template: WhatsAppTemplate, vars: string[]): string {
  return template.bodyTemplate.replace(/\{\{(\d+)\}\}/g, (_m, idx) => {
    const i = parseInt(idx, 10) - 1;
    return vars[i] ?? `{{${idx}}}`;
  });
}
