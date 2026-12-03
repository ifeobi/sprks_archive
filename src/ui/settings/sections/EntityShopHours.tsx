"use client";

/* ═══ EntityShopHours — Shop hours & commission section ═══

   Moved here from DeskSettings's `desk-gdparis` sub-section because it's
   entity-level config (commission, hours, locations, address) -- not Desk
   workflow config. Content preserved verbatim from DeskSettings.tsx.

   Used by: GD only */

/* ─── Props ─── */

type EntityShopHoursProps = {
  entity: "br" | "oj" | "gd";
};

/* ─── Component ─── */

export function EntityShopHours({ entity }: EntityShopHoursProps) {
  /* Currently only GD has shop config; guard for future entities */
  if (entity !== "gd") {
    return (
      <div className="max-w-md p-6 text-center text-[12px] text-gray-400">
        Shop hours & commission are only configured for SampleRetailCo.
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="text-[11px] text-gray-500 leading-relaxed">
        Paris showroom configuration. SampleRetailCo sells consigned BR diamonds and OJ jewels —
        revenue posts to the owning entity. Laurent manages the shop.
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Commission & Revenue</div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Commission on BR diamond sales</span>
          <span className="font-medium text-gray-700">12%</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Commission on OJ jewel sales</span>
          <span className="font-medium text-gray-700">15%</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Commission on OJ watch sales</span>
          <span className="font-medium text-gray-700">10%</span>
        </div>
        <div className="text-[10px] text-gray-400 mt-1">
          Commission is calculated on sale price and booked as revenue for SampleRetailCo.
          The cost-of-goods line posts to the owning entity automatically.
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Stock Rotation Policy</div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Aging threshold (auto-flag)</span>
          <span className="font-medium text-gray-700">90 days</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Window rotation cycle</span>
          <span className="font-medium text-gray-700">Monthly</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Max items in showcase</span>
          <span className="font-medium text-gray-700">20</span>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Paris Showroom Locations</div>
        <div className="flex flex-wrap gap-1.5">
          {["Showcase", "Window", "Safe", "Back Office", "On Loan"].map((loc) => (
            <span key={loc} className="px-2 py-1 text-[10px] rounded border border-gray-200 text-gray-600 bg-white">{loc}</span>
          ))}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-4 space-y-2">
        <div className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">Shop Details</div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Address</span>
          <span className="text-gray-700">24 Place Vend\u00f4me, 75001 Paris</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Shop manager</span>
          <span className="text-gray-700">Laurent de Toledo</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Tax jurisdiction</span>
          <span className="text-gray-700">France (20% TVA)</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Opening hours</span>
          <span className="text-gray-700">Tue\u2013Sat 10:00\u201319:00</span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className="text-gray-500 w-48">Appointment booking</span>
          <span className="text-gray-700">By appointment only for items &gt; \u20ac10K</span>
        </div>
      </div>
    </div>
  );
}
