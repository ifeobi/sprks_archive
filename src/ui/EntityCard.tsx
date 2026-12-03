import type { WorkspaceUnit } from "@/lib/workspace";

export function EntityCard({ unit }: { unit: WorkspaceUnit }) {
  return (
    <article className="unit-card">
      <h2>{unit.name}</h2>
      <p className="unit-description">A sample operational unit.</p>
      <div className="unit-metrics">
        <span>Open <strong>{unit.openItems}</strong></span>
        <span>Completed <strong>{unit.completedItems}</strong></span>
      </div>
    </article>
  );
}