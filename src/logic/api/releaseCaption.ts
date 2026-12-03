/* ═══ releaseCaption — shared AI caption drafter ═══
   Per brief: src/docs/briefs/inbox-pipeline-v2.md §5 criterion 11 + §4
   table (Release trust | Conversation kebab).

   Called from both release paths so the wording stays consistent:
   1. ReleaseDialog — manual Tier-2 flow, seller sees + edits caption
      before sending. (Default `releaseTrust.mode === "dialog"`.)
   2. ConversationPanel — Tier-1 one-click flow introduced in Phase 10.
      When `releaseTrust.mode === "oneclick"` AND the source message is
      NOT from an atelier author, this caption is passed straight into
      `store.releaseMessage()` with no modal. The 10s recall window in
      the chat UI lets the seller pull it back if wrong.

   Mock implementation: boilerplate templates keyed on language. Company
   voice and sign-off only — the source message body is intentionally
   NOT paraphrased, because atelier body text (measurements, CAD flags,
   internal shorthand) shouldn't leak to the client. A real backend
   would take `sourceBody` and prompt a cleaner rewrite. */

export function draftReleaseCaption(args: {
  sourceBody: string;
  signedByUserName: string;
  entity: string;
  language: string;
}): string {
  const { signedByUserName, entity, language } = args;
  const entityName =
    entity === "oj"
      ? "SampleJewelryCo"
      : entity === "br"
      ? "SampleTradingCo"
      : "SampleRetailCo";

  switch (language) {
    case "de":
      return `Guten Tag,\n\nhier finden Sie das Update zu Ihrer Bestellung. Bitte lassen Sie uns wissen, falls Sie Fragen haben oder Anpassungen wünschen.\n\nBeste Grüße,\n${signedByUserName} · ${entityName}`;
    case "fr":
      return `Bonjour,\n\nVoici la mise à jour concernant votre commande. N'hésitez pas à nous dire si vous avez des questions ou souhaitez des modifications.\n\nCordialement,\n${signedByUserName} · ${entityName}`;
    case "ru":
      return `Добрый день,\n\nвот обновление по вашему заказу. Напишите, если нужны изменения или есть вопросы.\n\n${signedByUserName} · ${entityName}`;
    case "it":
      return `Salve,\n\necco l'aggiornamento sul suo ordine. Ci faccia sapere se desidera modifiche o ha domande.\n\nCordiali saluti,\n${signedByUserName} · ${entityName}`;
    case "es":
      return `Buenos días,\n\naquí tiene la actualización de su pedido. Díganos si desea cambios o tiene preguntas.\n\nUn saludo,\n${signedByUserName} · ${entityName}`;
    default:
      return `Hello,\n\nHere's the update on your order. Let us know if you'd like any changes or have questions.\n\nBest,\n${signedByUserName} · ${entityName}`;
  }
}

/* The name-based language guesser that used to live here was RETIRED
   2026-07-11 (multilingual-inbox brief): the client's language now comes
   from src/logic/lang/clientLanguage.ts — manual override on the contact,
   else detection from their actual messages. Guessing by first name
   mis-addressed real clients (Suhrab → English). */
