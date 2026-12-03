"use client";

import { Pill, type PillTone } from "@/ui/Shared";
import { useToast } from "@/ui/Toast";

/* ═══ CaratsLabOrigin — Lab-grown growth types & treatments ═══

   Only shown on br-l-s / br-l-p (lab-grown screens). Natural stones
   don't have these attributes. Growth type affects price significantly
   (CVD tends to be cleaner on high color; HPHT often needs post-treatment).
   Post-growth treatments must be disclosed on IGI/GIA certs for
   FTC-compliant selling. */

type Method = {
  code: "CVD" | "HPHT" | "Unknown";
  name: string;
  desc: string;
  tone: PillTone;
  typicalColor: string;
  priceIndex: string;  // relative to natural
};

const METHODS: Method[] = [
  {
    code: "CVD",
    name: "Chemical Vapor Deposition",
    desc: "Carbon gas plasma deposits layer-by-layer onto a diamond seed. Slower (~30 days for 2ct), produces cleaner Type IIa stones.",
    tone: "blue",
    typicalColor: "D–G",
    priceIndex: "25–35% of natural",
  },
  {
    code: "HPHT",
    name: "High-Pressure High-Temperature",
    desc: "Replicates mantle conditions with metal flux. Faster, cheaper, frequently requires post-growth HPHT color correction.",
    tone: "orange",
    typicalColor: "E–K",
    priceIndex: "15–25% of natural",
  },
  {
    code: "Unknown",
    name: "Method not disclosed",
    desc: "Some Chinese / Indian producers omit method on cert. Requires lab re-verification before accepting into stock.",
    tone: "gray",
    typicalColor: "varies",
    priceIndex: "reject",
  },
];

type Treatment = {
  code: string;
  name: string;
  tone: PillTone;
  disclosure: "Required" | "Optional";
  desc: string;
  active: boolean;
};

const TREATMENTS: Treatment[] = [
  { code: "HPHT-PT", name: "Post-growth HPHT",  tone: "orange", disclosure: "Required", desc: "Color enhancement after growth. Disclose on every cert and invoice per FTC", active: true },
  { code: "LPHT",    name: "Low-pressure HPHT", tone: "blue",   disclosure: "Required", desc: "Milder correction; still requires disclosure",                                     active: true },
  { code: "IRR",     name: "Irradiation",       tone: "red",    disclosure: "Required", desc: "Creates fancy blue / green. Not our default inventory — special-order only",       active: false },
  { code: "AN",      name: "Annealing",         tone: "gray",   disclosure: "Optional", desc: "Standard heat stabilization. Common, not notable per most labs",                   active: true },
  { code: "COATING", name: "Surface coating",   tone: "red",    disclosure: "Required", desc: "Never accepted into BR inventory. Reject at intake",                               active: false },
];

export function CaratsLabOrigin() {
  const toast = useToast();
  return (
    <div className="space-y-4">
      <div className="text-[11px] text-gray-500 mb-4 leading-relaxed">
        Growth-method and post-growth-treatment metadata. Only applies to lab-grown stones
        (<code className="font-mono text-[10px] bg-gray-100 px-1 py-0.5 rounded">br-l-s</code>,{" "}
        <code className="font-mono text-[10px] bg-gray-100 px-1 py-0.5 rounded">br-l-p</code>).
        FTC requires disclosure of treatments on every invoice.
      </div>

      {/* ── Growth methods ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Growth methods</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          {METHODS.map((m) => (
            <div key={m.code} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
              <div className="flex items-center gap-3">
                <div className="w-20"><Pill t={m.tone}>{m.code}</Pill></div>
                <div className="flex-1 min-w-0">
                  <div className="text-[12px] font-medium text-gray-800">{m.name}</div>
                  <div className="text-[10px] text-gray-400 mt-0.5">{m.desc}</div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[11px] tabular-nums font-medium text-gray-700">{m.priceIndex}</div>
                  <div className="text-[10px] text-gray-400">{m.typicalColor}</div>
                </div>
                <button
                  onClick={() => toast.show(`Edit ${m.code}`)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity ml-2 px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500 shrink-0"
                >
                  Edit
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Post-growth treatments ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Post-growth treatments</div>
        <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
          <div className="flex items-center px-4 py-2 bg-gray-50 border-b border-gray-100 text-[9px] font-semibold text-gray-400 uppercase tracking-wider">
            <span className="w-20">Code</span>
            <span className="flex-1">Treatment</span>
            <span className="w-28 text-center">Disclosure</span>
            <span className="w-16 text-center">Allowed</span>
          </div>
          {TREATMENTS.map((t) => (
            <div key={t.code} className="group px-4 py-2.5 border-b border-gray-50 hover:bg-gray-50/50">
              <div className="flex items-center gap-3">
                <div className="w-20"><Pill t={t.tone}>{t.code}</Pill></div>
                <div className="flex-1 min-w-0">
                  <div className="text-[12px] font-medium text-gray-800">{t.name}</div>
                  <div className="text-[10px] text-gray-400 mt-0.5 truncate">{t.desc}</div>
                </div>
                <div className="w-28 text-center">
                  <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${t.disclosure === "Required" ? "bg-red-50 text-red-600" : "bg-gray-100 text-gray-600"}`}>
                    {t.disclosure}
                  </span>
                </div>
                <div className="w-16 text-center">
                  <span className={`inline-block w-2 h-2 rounded-full ${t.active ? "bg-emerald-400" : "bg-gray-300"}`} />
                </div>
                <button
                  onClick={() => toast.show(`Edit ${t.name}`)}
                  className="opacity-0 group-hover:opacity-100 transition-opacity ml-2 px-1.5 py-0.5 text-[9px] rounded border border-gray-200 hover:bg-gray-100 text-gray-500 shrink-0"
                >
                  Edit
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ── Cert lab policy ── */}
      <div>
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider mb-1.5">Cert lab policy</div>
        <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-3">
          {([
            { label: "Accepted labs",       value: "IGI · GIA",           desc: "Only certs from these labs accepted at intake" },
            { label: "HRD policy",          value: "Re-cert at IGI",      desc: "HRD lab-grown certs are rare and inconsistent" },
            { label: "Missing growth method", value: "Reject intake",     desc: "No way to price without method disclosure" },
            { label: "IGI report check",    value: "Auto-verify online",  desc: "Scrape IGI portal to confirm cert on save" },
            { label: "Inscription required", value: "Yes (≥ 0.30ct)",      desc: "Laser inscription mandatory for stones above 0.30ct" },
          ] as const).map((r) => (
            <div key={r.label} className="flex items-center gap-3 py-0.5">
              <div className="flex-1 min-w-0">
                <div className="text-[12px] font-medium text-gray-800">{r.label}</div>
                <div className="text-[10px] text-gray-400">{r.desc}</div>
              </div>
              <span className="text-[11px] font-medium text-gray-700 text-right">{r.value}</span>
              <button
                onClick={() => toast.show(`Edit ${r.label}`)}
                className="text-[10px] font-medium px-2 py-0.5 rounded border border-gray-200 text-gray-500 hover:bg-gray-50 shrink-0"
              >
                Edit
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
