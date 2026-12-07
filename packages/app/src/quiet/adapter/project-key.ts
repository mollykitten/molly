/**
 * A project group's key in the sidebar is its server and its project id on two lines (`server LF projectID`); the group of
 * sessions whose project is gone is `missing LF server`. Returns the two parts, or nothing for a key of another shape.
 */
export function parseProjectKey(key: string): { server: string; projectID: string } | undefined {
  const parts = key.split("\n")

  if (parts.length !== 2) return undefined

  const [server = "", projectID = ""] = parts

  if (!server || !projectID) return undefined

  return { server, projectID }
}
