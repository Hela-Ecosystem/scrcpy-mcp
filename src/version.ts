export const SERVER_VERSION = "3.0.7"

export function resolveServerVersion(packageVersion: string | undefined): string {
  return packageVersion ?? SERVER_VERSION
}
