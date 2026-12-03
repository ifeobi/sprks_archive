import { EntityCard } from "@/ui/EntityCard";
import { summarizeWorkItems, type WorkspaceUnit } from "@/lib/workspace";

const units: WorkspaceUnit[] = [
  { id: "unit-a", name: "Trading", openItems: 8, completedItems: 24 },
  { id: "unit-b", name: "Workshop", openItems: 3, completedItems: 17 },
  { id: "unit-c", name: "Retail", openItems: 5, completedItems: 31 },
];

export default function HomePage() {
  const summary = summarizeWorkItems(units);

  return (
    <main className="page-shell">
      <header className="page-header">
        <div>
          <p className="eyebrow">SPRKS · SAMPLE WORKSPACE</p>
          <h1>Operations at a glance</h1>
          <p className="subtitle">A lightweight example of a multi-unit operations interface.</p>
        </div>
        <span className="status-pill">Demo data</span>
      </header>

      <section className="summary-grid" aria-label="Workspace summary">
        <div className="summary-card"><span>Open items</span><strong>{summary.open}</strong></div>
        <div className="summary-card"><span>Completed</span><strong>{summary.completed}</strong></div>
        <div className="summary-card"><span>Work units</span><strong>{summary.units}</strong></div>
      </section>

      <section className="unit-grid" aria-label="Work units">
        {units.map((unit) => <EntityCard key={unit.id} unit={unit} />)}
      </section>
    </main>
  );
}