/* ═══ Mail-provider domains — "this address is a mailbox, not a company" ═══

   A company avatar is built from the contact's email DOMAIN, so an address at
   a mail provider or an ISP resolves to the PROVIDER's logo and renders as if
   it were the person's company: Ismail Albastov at telenet.be showed Telenet's
   yellow smiley in the inbox list (2026-07-18). Every such domain must be
   recognised here so the row falls back to a face or initials instead.

   Two rules, because a literal list alone kept missing country variants — the
   old copy had gmx.com + gmx.net but not gmx.de, yahoo.com + yahoo.co.uk but
   not yahoo.fr / yahoo.co.in:

   1. BRAND FIRST LABEL — a global mail brand under ANY tld (yahoo.fr,
      hotmail.be, outlook.de, gmx.at). These names are mail products, so no
      real company domain collides with them.
   2. LITERAL ISP DOMAINS — national access providers whose first label IS a
      normal word (telenet.be, skynet.be, free.fr), so a prefix rule would
      over-block. Listed one by one.

   Shared by the inbox row (InboxV2) and the /api/avatar company resolver so
   the two can never drift — they held separate copies of the same list until
   this module. */

/** Global mail brands — matched on the first label, any tld. */
const PROVIDER_BRANDS = new Set([
  "gmail", "googlemail", "hotmail", "outlook", "live", "msn", "passport",
  "yahoo", "ymail", "rocketmail", "aol", "gmx", "icloud", "protonmail",
  "yandex", "zoho", "fastmail", "hushmail", "tutanota", "mailfence",
]);

/** Mailbox / ISP domains whose first label is an ordinary word — listed in
    full because a prefix rule on these would swallow real companies. */
const PROVIDER_DOMAINS = new Set([
  /* global mailbox services */
  "me.com", "mac.com", "proton.me", "pm.me", "mail.com", "email.com",
  "qq.com", "163.com", "126.com", "sina.com", "naver.com", "daum.net",
  "rediffmail.com", "inbox.com", "gmx.co.uk",
  /* Belgium */
  "telenet.be", "skynet.be", "proximus.be", "voo.be", "scarlet.be",
  "edpnet.be", "belgacom.net", "pandora.be", "base.be",
  /* Netherlands */
  "ziggo.nl", "kpnmail.nl", "planet.nl", "home.nl", "xs4all.nl",
  "telfort.nl", "casema.nl", "hetnet.nl", "chello.nl", "live.nl",
  /* Germany / Austria */
  "web.de", "t-online.de", "freenet.de", "arcor.de", "online.de", "aon.at",
  /* France */
  "free.fr", "orange.fr", "wanadoo.fr", "sfr.fr", "laposte.net", "bbox.fr",
  "neuf.fr", "club-internet.fr", "numericable.fr",
  /* Switzerland */
  "bluewin.ch", "sunrise.ch", "hispeed.ch", "gmx.ch",
  /* Italy / Spain / Portugal */
  "libero.it", "virgilio.it", "tiscali.it", "alice.it", "tin.it",
  "terra.es", "telefonica.net", "sapo.pt",
  /* UK / Ireland */
  "btinternet.com", "sky.com", "virginmedia.com", "talktalk.net", "eircom.net",
  /* Russia / CIS */
  "mail.ru", "bk.ru", "list.ru", "inbox.ru", "rambler.ru", "ukr.net",
  /* India / Middle East / Asia */
  "sify.com", "emirates.net.ae", "eim.ae", "walla.co.il", "012.net.il",
  /* Americas / Oceania */
  "comcast.net", "verizon.net", "att.net", "sbcglobal.net", "cox.net",
  "bellsouth.net", "charter.net", "rogers.com", "shaw.ca", "sympatico.ca",
  "bigpond.com", "optusnet.com.au", "xtra.co.nz",
]);

/** True when this email domain is a mailbox provider / ISP rather than a
    company of its own — i.e. its logo must never stand in for the contact. */
export function isMailProviderDomain(domain: string | null | undefined): boolean {
  if (typeof domain !== "string") return false;
  const d = domain.trim().toLowerCase().replace(/\.$/, "");
  if (!d || !d.includes(".")) return false;
  if (PROVIDER_DOMAINS.has(d)) return true;
  return PROVIDER_BRANDS.has(d.slice(0, d.indexOf(".")));
}
