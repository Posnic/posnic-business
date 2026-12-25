import { shortRef } from "./owner";
export function locationLabels(
  branches: { name: string; id: string }[],
  allLabel: string,
  distinguish = true,
) {
  const counts = new Map<string, number>();
  const normalize = (name: string) =>
    name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  for (const { name } of branches) {
    const key = normalize(name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const ids = branches.map((b) => b.id);
  return new Map(
    branches.map(({ id, name }) => {
      const key = normalize(name);
      const ambiguous =
        counts.get(key)! > 1 || !key || key === normalize(allLabel);
      return [
        id,
        distinguish && ambiguous ? name + " · " + shortRef(id, ids) : name,
      ];
    }),
  );
}
