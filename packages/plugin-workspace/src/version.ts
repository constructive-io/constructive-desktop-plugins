// The version of what Workspace gives a plugin: the extension contract, the
// kit and the saved format. Raise it with a change a plugin built for the
// version before would break on, and raise OLDEST_SUPPORTED_VERSION when the
// versions before it stop working.
export const WORKSPACE_VERSION = 1;
export const OLDEST_SUPPORTED_VERSION = 1;

export type Versioned = {
  id: string;
  // The Workspace version this was built for. A plugin that does not say is
  // taken as it is: a Desktop plugin shown as a pane uses nothing of Workspace.
  workspaceVersion?: number;
};

export type Refusal = { id: string; reason: string };

// Why Workspace cannot load this, or null when it can.
export function incompatibility(offer: Versioned): string | null {
  const built = offer.workspaceVersion;
  if (built === undefined) return null;
  if (!Number.isInteger(built) || built < 0)
    return `${offer.id} names Workspace version ${JSON.stringify(built)}, which is not a version number.`;
  if (built > WORKSPACE_VERSION)
    return `${offer.id} was built for Workspace version ${built}, and this is version ${WORKSPACE_VERSION}. Update Workspace to use it.`;
  if (built < OLDEST_SUPPORTED_VERSION)
    return `${offer.id} was built for Workspace version ${built}, and this Workspace supports versions ${OLDEST_SUPPORTED_VERSION} to ${WORKSPACE_VERSION}. Update ${offer.id} to use it.`;
  return null;
}

// Splits what plugins offer into what loads and what is refused, with the
// reason. A refused plugin adds nothing, so it cannot fail later.
export function checkVersions<T extends Versioned>(
  offers: T[]
): { accepted: T[]; refused: Refusal[] } {
  const accepted: T[] = [];
  const refused: Refusal[] = [];
  for (const offer of offers) {
    const reason = incompatibility(offer);
    if (reason) refused.push({ id: offer.id, reason });
    else accepted.push(offer);
  }
  return { accepted, refused };
}
