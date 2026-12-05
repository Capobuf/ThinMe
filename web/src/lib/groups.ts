import type { GroupSummary } from '../../../server/src/config/config.types';

/** The group and everything below it. */
export function subtree(groups: GroupSummary[], id: string): Set<string> {
  const ids = new Set([id]);
  // Parents may come after their children in the list: repeat until nothing is added.
  for (let size = 0; size !== ids.size;) {
    size = ids.size;
    for (const group of groups) {
      if (group.parentId && ids.has(group.parentId)) ids.add(group.id);
    }
  }
  return ids;
}

/** "Azienda / Uffici / Tecnici". */
export function groupPath(groups: GroupSummary[], id: string): string {
  const names: string[] = [];
  for (
    let group = groups.find((g) => g.id === id);
    group;
    group = groups.find((g) => g.id === group!.parentId)
  ) {
    names.unshift(group.name);
  }
  return names.join(' / ');
}

/** Depth-first from the root, siblings in the server's order (by name). */
export function ordered(
  groups: GroupSummary[],
  parentId: string | null = null,
  depth = 0,
): { group: GroupSummary; depth: number }[] {
  return groups
    .filter((group) => group.parentId === parentId)
    .flatMap((group) => [
      { group, depth },
      ...ordered(groups, group.id, depth + 1),
    ]);
}
