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

function idOf(offer: unknown): string {
  try {
    const id = (offer as Versioned).id;
    if (typeof id === 'string' && id) return id;
  } catch {
    // Named below as a plugin with no id.
  }
  return 'A plugin with no id';
}

// Says what a value is without serializing it: a plugin from outside our
// typed packages can put anything here.
function describe(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'bigint') return `${value}n`;
  if (value === null || ['number', 'boolean'].includes(typeof value))
    return String(value);
  if (Array.isArray(value)) return 'a list';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

function reasonFor(offer: Versioned, id: string): string | null {
  if (!offer || !['object', 'function'].includes(typeof offer))
    return `${describe(offer)} was offered to Workspace, which is not a plugin.`;
  const built: unknown = offer.workspaceVersion;
  if (built === undefined) return null;
  if (typeof built !== 'number' || !Number.isInteger(built) || built < 0)
    return `${id} names Workspace version ${describe(built)}, which is not a version number.`;
  if (built > WORKSPACE_VERSION)
    return `${id} was built for Workspace version ${built}, and this is version ${WORKSPACE_VERSION}. Update Workspace to use it.`;
  if (built < OLDEST_SUPPORTED_VERSION)
    return `${id} was built for Workspace version ${built}, and this Workspace supports versions ${OLDEST_SUPPORTED_VERSION} to ${WORKSPACE_VERSION}. Update ${id} to use it.`;
  return null;
}

// Why Workspace cannot load this, or null when it can. It never throws: one
// malformed plugin must not stop the others from loading.
export function incompatibility(offer: Versioned): string | null {
  const id = idOf(offer);
  try {
    return reasonFor(offer, id);
  } catch {
    // A getter that throws, a revoked proxy.
    return `${id} names a Workspace version that cannot be read.`;
  }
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
    if (reason) refused.push({ id: idOf(offer), reason });
    else accepted.push(offer);
  }
  return { accepted, refused };
}
