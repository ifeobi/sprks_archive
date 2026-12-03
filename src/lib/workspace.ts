export type WorkspaceUnit = {
  id: string;
  name: string;
  openItems: number;
  completedItems: number;
};

export function summarizeWorkItems(units: readonly WorkspaceUnit[]) {
  return units.reduce(
    (total, unit) => ({
      open: total.open + unit.openItems,
      completed: total.completed + unit.completedItems,
      units: total.units + 1,
    }),
    { open: 0, completed: 0, units: 0 },
  );
}

export function completionRate(unit: WorkspaceUnit): number {
  const total = unit.openItems + unit.completedItems;
  return total === 0 ? 0 : Math.round((unit.completedItems / total) * 100);
}