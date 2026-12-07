export * as GitHosts from "./git-hosts.js"

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { MollyForges } from "@opencode/schema/molly-forges"
import { MollyGit } from "@opencode/schema/molly-git"
import { Option, Schema } from "effect"

/**
 * The self-hosted hosts the person added in Settings → Forges: a name and which forge runs there. One small file under
 * `$MOLLY_HOME/git/` that only the git plugin writes (agents cannot: it is inside molly's home). A host here is one the person
 * decided to trust: molly may ask its forge about a pull request the person links, and tie one the agent opens. The file holds
 * no secret: molly keeps no token, `glab` and `gh` hold their own login.
 */

const File = Schema.Struct({ version: Schema.Literal(1), hosts: Schema.Array(MollyGit.ForgeHost) })

const decode = Schema.decodeUnknownOption(File)

/** Why a host cannot be added, or undefined when it can. */
export function refusal(host: MollyGit.ForgeHost): string | undefined {
  if (!MollyGit.validHostname(host.hostname)) return "That is not a host name. Use a name like git.example.com, with a port if the site has one."
  if (MollyGit.PUBLIC_HOSTS.includes(MollyGit.bareHost(host.hostname).toLowerCase())) return `${MollyGit.PUBLIC_HOSTS.join(" and ")} are built in.`
  // A forge that does not put the web port in the host's name (GitHub: `gh` takes a bare name) has no way to be called on one.
  if (host.hostname.includes(":") && !MollyForges.spec(host.forge).portInHostname) return `A ${MollyForges.spec(host.forge).terms.site} host cannot have a port here.`
  return undefined
}

const clean = (hosts: readonly MollyGit.ForgeHost[]): readonly MollyGit.ForgeHost[] =>
  hosts.filter((host) => refusal(host) === undefined).map((host) => ({ hostname: MollyGit.normalizeHostname(host.hostname), forge: host.forge })).slice(0, MollyGit.MAX_FORGE_HOSTS)

/** The list, or empty when there is no file. A damaged file is moved aside and read as empty; one that cannot be read is an error. */
export async function load(file: string): Promise<readonly MollyGit.ForgeHost[]> {
  let raw: string

  try {
    raw = await readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return []
    throw error
  }

  try {
    const decoded = decode(JSON.parse(raw))

    if (Option.isSome(decoded)) return clean(decoded.value.hosts)
  } catch {}

  await rename(file, `${file}.damaged-${Date.now()}`).catch(() => undefined)

  return []
}

/** The list for a decision about trust: anything that goes wrong reads as no hosts, never as more than the person added. */
export const loadSafe = (file: string): Promise<readonly MollyGit.ForgeHost[]> => load(file).catch(() => [])

export async function save(file: string, hosts: readonly MollyGit.ForgeHost[]): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`

  try {
    await writeFile(temporary, `${JSON.stringify({ version: 1, hosts: clean(hosts) }, null, 2)}\n`, { mode: 0o600 })
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined)
    throw error
  }
}

/** `hosts` with `host` added, or its forge changed when the name is there already (compared without case, and `08443` as `8443`). */
export function upsert(hosts: readonly MollyGit.ForgeHost[], host: MollyGit.ForgeHost): readonly MollyGit.ForgeHost[] {
  const next = { hostname: MollyGit.normalizeHostname(host.hostname), forge: host.forge }
  return [...hosts.filter((item) => MollyGit.normalizeHostname(item.hostname) !== next.hostname), next]
}

export const without = (hosts: readonly MollyGit.ForgeHost[], hostname: string): readonly MollyGit.ForgeHost[] =>
  hosts.filter((item) => MollyGit.normalizeHostname(item.hostname) !== MollyGit.normalizeHostname(hostname))
