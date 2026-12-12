// molly: the remote scripts run for real. A fake `ssh` runs what it is given in a local shell with a temporary HOME and
// a PATH holding only what the test allows, so nothing reaches another host or this user's home.

import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { NodeServices } from "@effect/platform-node"
import { Effect } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import type { CliManifest, CliRemote } from "@opencode/plugin/gui/main"
import { bootstrap } from "./bootstrap"
import {
  acceptsRegistration,
  archiveFor,
  discoverScript,
  installScript,
  parseInstall,
  probeScript,
  startScript,
  versionScript,
  discardScript,
  parseUpload,
  parseVersion,
  uploadCommand,
  uploadScript,
} from "./molly-remote"

const env = {
  OPENCODE_DIR_NAME: "molly",
  OPENCODE_DISABLE_AUTOUPDATE: "1",
  OPENCODE_DISABLE_FREE_MODELS: "1",
  OPENCODE_BRAND: "molly",
}

const fingerprint = "+brand-molly.disable-free-models-1"

const version = "0.5.0"

const target = "linux-x64-baseline"

const file = `molly-cli-${version}-${target}.tgz`

const baseUrl = "https://github.com/mollykitten/molly/releases/download/molly-v0.5.0/"

const endpoint = { host: "127.0.0.1", port: 4096, password: "secret" }

// Each case starts real shells several times over.
setDefaultTimeout(30_000)

const sandboxes: string[] = []

afterEach(() => {
  for (const root of sandboxes.splice(0)) rmSync(root, { recursive: true, force: true })
})

function script(location: string, content: string) {
  writeFileSync(location, content)
  chmodSync(location, 0o755)
}

// Stands for Molly's CLI: registers what a real service would, and leaves a trace of every run.
const fakeCli = `#!/bin/sh
echo "$*" >> "$HOME/molly-runs"
state="\${XDG_STATE_HOME:-$HOME/.local/state}/$OPENCODE_DIR_NAME/service.json"
case "$1 $2" in
  "--version ") echo "${version}" ;;
  "service status") if [ -f "$state" ]; then echo http://127.0.0.1:4096; else echo stopped; fi ;;
  "service start"|"service restart")
    awk 'BEGIN { for (name in ENVIRON) if (name ~ /^OPENCODE_/) print name }' > "$HOME/service-env-names"
    printf '%s %s %s %s [%s]\\n' "$OPENCODE_DIR_NAME" "$OPENCODE_BRAND" "$OPENCODE_DISABLE_AUTOUPDATE" "$OPENCODE_DISABLE_FREE_MODELS" "\${OPENCODE_CONFIG_DIR-unset}" > "$HOME/service-env"
    mkdir -p "$(dirname "$state")"
    if [ "$2" = restart ] || [ ! -f "$state" ]; then
      printf '{"url":"http://127.0.0.1:4096","password":"secret","version":"%s","pid":42}' "${version}${fingerprint}" > "$state"
    fi
    echo http://127.0.0.1:4096 ;;
esac
`

function pack(root: string, cli: string) {
  const source = mkdtempSync(path.join(root, "pack-"))
  mkdirSync(path.join(source, "package", "bin"), { recursive: true })
  writeFileSync(path.join(source, "package", "package.json"), JSON.stringify({ version }))
  script(path.join(source, "package", "bin", "opencode"), cli)
  const archive = path.join(source, "archive.tgz")
  expect(Bun.spawnSync(["tar", "-czf", archive, "-C", source, "package"]).exitCode).toBe(0)

  return new Uint8Array(readFileSync(archive))
}

type Options = {
  shell?: string
  hash?: readonly string[]
  downloader?: "curl" | "broken-curl" | "none"
  /** The shell `ssh` hands the remote command to, when it is not the one the scripts run in. */
  login?: string
}

function sandbox(options: Options = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "molly-ssh-"))
  sandboxes.push(root)
  const home = path.join(root, "home with space")
  const bin = path.join(root, "bin")
  const local = path.join(root, "local")
  const server = path.join(root, "server")

  for (const directory of [home, bin, local, server]) mkdirSync(directory, { recursive: true })

  const tools = [
    "tr",
    "mktemp",
    "dirname",
    "mkdir",
    "tar",
    "gzip",
    "chmod",
    "awk",
    "sed",
    "mv",
    "rm",
    "id",
    "cat",
    "grep",
  ]

  for (const name of [...tools, ...(options.hash ?? ["sha256sum", "shasum", "openssl"])]) {
    const real = Bun.which(name)

    if (real) symlinkSync(real, path.join(bin, name))
  }

  symlinkSync(options.shell ?? "/bin/sh", path.join(bin, "sh"))
  script(path.join(bin, "uname"), '#!/bin/sh\nif [ "$1" = -s ]; then echo Linux; else echo x86_64; fi\n')

  const downloader = options.downloader ?? "curl"

  if (downloader !== "none")
    script(
      path.join(bin, "curl"),
      downloader === "broken-curl"
        ? "#!/bin/sh\nexit 7\n"
        : `#!/bin/sh
while [ $# -gt 0 ]; do
  case "$1" in -o) out=$2; shift ;; https://*) url=$1 ;; esac
  shift
done
cat '${server}'/"\${url##*/}" > "$out"
`,
    )

  // An OpenCode already on the machine, in every place upstream would look.
  const decoy = '#!/bin/sh\necho "$*" >> "$HOME/opencode-was-run"\n'
  script(path.join(bin, "opencode"), decoy)
  mkdirSync(path.join(home, ".opencode", "bin"), { recursive: true })
  script(path.join(home, ".opencode", "bin", "opencode"), decoy)
  const opencodeState = path.join(home, ".local", "state", "opencode", "service.json")
  mkdirSync(path.dirname(opencodeState), { recursive: true })

  const opencodeRegistration = JSON.stringify({
    url: "http://127.0.0.1:4096",
    password: "theirs",
    version: "1.0.0",
    pid: 7,
  })

  writeFileSync(opencodeState, opencodeRegistration)

  script(
    path.join(local, "ssh"),
    `#!/bin/sh
for command; do :; done
printf '%s\\n' "$command" | sed -n 1p >> '${root}/ssh-commands'
if [ -f '${root}/refuse' ]; then case "$command" in "$(cat '${root}/refuse')"*) exit 255 ;; esac; fi
if [ "$command" = "sh -l -s" ]; then command="sh -s"; fi
if [ -f '${home}/.profile' ]; then command=". '${home}/.profile'; $command"; fi
exec /usr/bin/env -i HOME='${home}' PATH='${bin}' OPENCODE_CONFIG_DIR=/opencode-config ${options.login ? `'${options.login}' -f` : `'${options.shell ?? "/bin/sh"}'`} -c "$command"
`,
  )

  const archive = pack(root, fakeCli)
  const served = (bytes: Uint8Array) => writeFileSync(path.join(server, file), bytes)
  served(archive)

  const manifest: CliManifest = {
    version,
    baseUrl,
    targets: {
      [target]: { file, sha256: createHash("sha256").update(archive).digest("hex"), size: archive.byteLength },
    },
  }

  const requests: string[] = []
  const release = { bytes: archive, status: 200 }

  const http = HttpClient.make((request) => {
    requests.push(request.url)

    return Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response(release.bytes.slice(), { status: release.status })),
    )
  })

  const run = (stdin: Uint8Array, command = "sh -l -s") => {
    const result = Bun.spawnSync([path.join(local, "ssh"), command], { stdin })

    return { code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() }
  }

  const read = (relative: string) => {
    const location = path.join(home, relative)

    return existsSync(location) ? readFileSync(location, "utf8") : undefined
  }

  const commands = () =>
    existsSync(path.join(root, "ssh-commands")) ? readFileSync(path.join(root, "ssh-commands"), "utf8") : ""

  return {
    root,
    home,
    server,
    archive,
    manifest,
    requests,
    release,
    served,
    read,
    commands,
    installed: () => existsSync(path.join(home, ".molly", "remote", version, "opencode")),
    leftovers: () =>
      [path.join(home, ".molly", "remote"), path.join(home, ".molly", "remote", version)].flatMap((directory) =>
        existsSync(directory) ? readdirSync(directory).filter((name) => /^\.(install|upload)-/.test(name)) : [],
      ),
    untouched: () => {
      expect(read("opencode-was-run")).toBeUndefined()
      expect(readFileSync(opencodeState, "utf8")).toBe(opencodeRegistration)
    },
    connect: (input: { remote?: Partial<CliRemote>; development?: boolean; replace?: boolean } = {}) =>
      Effect.runPromise(
        bootstrap({
          // `.invalid` never resolves, should a real `ssh` ever be found instead of the fake one.
          target: { host: "molly-test.invalid", args: [] },
          remote: { env, port: 47474, manifest, ...input.remote },
          development: input.development,
          replace: input.replace,
          env: { PATH: `${local}:${process.env.PATH}` },
        }).pipe(
          Effect.match({
            onFailure: (error) => ({ ok: false as const, code: error.code, detail: error.message }),
            onSuccess: (value) => ({ ok: true as const, value }),
          }),
          Effect.provide(NodeServices.layer),
          Effect.provideService(HttpClient.HttpClient, http),
        ),
      ),
    /** Runs one script as the remote would, for what `bootstrap` never does by itself. */
    run,
    /** What the login shell reads before it runs a command. */
    profile: (body: string) => writeFileSync(path.join(home, ".profile"), body),
    /** Makes the connection fail for every command that starts so. */
    refuse: (prefix: string) => writeFileSync(path.join(root, "refuse"), prefix),
    /** Both calls of an upload. */
    upload: (sha256: string, bytes: Uint8Array) => {
      const directory = parseUpload(run(Buffer.from(uploadScript({ env, version, sha256 }))).stdout)

      return run(bytes, uploadCommand(directory ?? ""))
    },
  }
}

const register = (home: string, registered: string) => {
  const location = path.join(home, ".local", "state", "molly", "service.json")
  mkdirSync(path.dirname(location), { recursive: true })
  writeFileSync(
    location,
    JSON.stringify({ url: "http://127.0.0.1:4096", password: "secret", version: registered, pid: 42 }),
  )
}

const port = 47474 + ((process.getuid?.() ?? 0) % 997)

const shells = ["/bin/sh", "/bin/dash"].filter((shell) => existsSync(shell))

describe("remote versions", () => {
  test("a release accepts only its own version with its own settings", () => {
    const accepts = (registered: string) => acceptsRegistration({ registered, version, env })

    expect(accepts(version + fingerprint)).toBe(true)
    expect(accepts(version)).toBe(false)
    expect(accepts(`${version}+brand-molly`)).toBe(false)
    expect(accepts("0.4.0" + fingerprint)).toBe(false)
  })

  test("development accepts any version, but still requires the settings", () => {
    const accepts = (registered: string) => acceptsRegistration({ registered, version, env, development: true })

    expect(accepts("2.0.0-local-1" + fingerprint)).toBe(true)
    expect(accepts("2.0.0-local-1")).toBe(false)
  })
})

describe("remote scripts", () => {
  test("say nothing of npm, upstream's installer or an OpenCode on the machine", () => {
    const sha256 = "a".repeat(64)

    const scripts = [
      discoverScript(env, version),
      versionScript(env, version),
      probeScript(env),
      startScript({ env, port: 47474, version }),
      startScript({ env, port: 47474, version, replace: true }),
      installScript({ env, version, source: { type: "download", url: baseUrl + file, sha256 } }),
      installScript({ env, version, source: { type: "stdin", sha256 } }),
      uploadScript({ env, version, sha256 }),
      discardScript(env, ".upload-abc123"),
    ]

    for (const body of scripts) {
      expect(body).toContain("export OPENCODE_DIR_NAME='molly'")
      expect(body).not.toMatch(/npmjs|githubusercontent|anomalyco|\.opencode|command -v opencode|\/opencode\/service/)
    }
  })

  test("reject what could not be a version, a checksum, a platform or OpenCode's directory", () => {
    expect(() => discoverScript(env, '0.5.0"; id')).toThrow()
    expect(() => installScript({ env, version, source: { type: "stdin", sha256: "'; id" } })).toThrow()
    expect(() => discoverScript({ OPENCODE_DIR_NAME: "opencode" }, version)).toThrow()
    expect(() => startScript({ env: {}, port: 47474, version })).toThrow()
    expect(() => archiveFor({ version, baseUrl, targets: {} }, "linux-arm64")).toThrow()
    expect(() => archiveFor({ version, baseUrl, targets: {} }, "toString")).toThrow()
    expect(parseInstall("noise\nMOLLY_INSTALL=upload\n")).toEqual({ type: "upload" })
    expect(parseInstall("noise")).toBeUndefined()
    expect(parseUpload("banner\nMOLLY_UPLOAD=.upload-aB3xY9\n")).toBe(".upload-aB3xY9")
    expect(parseUpload("MOLLY_UPLOAD=.upload-a; id")).toBeUndefined()
    expect(parseUpload("MOLLY_UPLOAD=../../etc")).toBeUndefined()
    expect(() => uploadCommand(".upload-a\"; id")).toThrow()
    expect(parseVersion("Welcome\nMOLLY_VERSION=opencode v0.5.0\n")).toBe("0.5.0")
    expect(parseVersion("maintenance window: v\n")).toBeNull()
  })
})

describe.skipIf(process.platform === "win32").each(shells)("SSH bootstrap in %s", (shell) => {
  test("installs into ~/.molly from the release, verified, and leaves OpenCode alone", async () => {
    const machine = sandbox({ shell })
    const result = await machine.connect()

    expect(result).toEqual({ ok: true, value: endpoint })
    expect(machine.installed()).toBe(true)
    expect(machine.leftovers()).toEqual([])
    expect(machine.requests).toEqual([])
    expect(machine.commands()).not.toContain("install.sh")
    expect(machine.read("service-env")).toBe("molly molly 1 1 [unset]\n")
    const config = path.join(machine.home, ".config", "molly", "service.json")
    expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ port })
    expect(statSync(config).mode & 0o777).toBe(0o600)
    expect(statSync(path.join(machine.home, ".molly", "remote")).mode & 0o777).toBe(0o700)
    machine.untouched()
  })

  test("reuses the running service, and a second install of the version downloads nothing", async () => {
    const machine = sandbox({ shell })
    await machine.connect()
    rmSync(path.join(machine.server, file))

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })

    // A stopped service: the staged binary only starts it again.
    rmSync(path.join(machine.home, ".local", "state", "molly"), { recursive: true })
    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })
    expect(machine.requests).toEqual([])
    expect(
      machine
        .read("molly-runs")
        ?.split("\n")
        .filter((line) => line === "service start"),
    ).toHaveLength(2)
  })

  test("reads the installed version past what a profile prints", async () => {
    const machine = sandbox({ shell })
    machine.profile('echo "Welcome to the build box"\necho "maintenance window: v"\n')

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })

    // Without a service the staged binary is asked for its version: a banner must not look like another one.
    rmSync(path.join(machine.server, file))
    rmSync(path.join(machine.home, ".local", "state", "molly"), { recursive: true })

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })
    expect(machine.requests).toEqual([])
  })

  test("the service sees no OPENCODE_* but the app's, whatever the profile exports", async () => {
    const machine = sandbox({ shell })
    machine.profile(`export OPENCODE_CONFIG=/theirs.json
export OPENCODE_CONFIG_CONTENT="{
OPENCODE_X='1'
}"
export OPENCODE_PASSWORD=theirs
export OPENCODE_DB=/theirs.db
export OPENCODE_DIR_NAME=opencode
`)

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })
    expect(machine.read("service-env-names")?.trim().split("\n").toSorted()).toEqual(Object.keys(env).toSorted())
    machine.untouched()
  })

  test("installing over an installed version replaces it", () => {
    const machine = sandbox({ shell })
    const archive = machine.manifest.targets[target]

    const body = installScript({
      env,
      version,
      source: { type: "download", url: baseUrl + file, sha256: archive?.sha256 ?? "" },
    })

    expect(parseInstall(machine.run(Buffer.from(body)).stdout)).toEqual({ type: "installed" })
    expect(parseInstall(machine.run(Buffer.from(body)).stdout)).toEqual({ type: "installed" })
    expect(machine.leftovers()).toEqual([])
  })

  test("keeps a service config that is already there", async () => {
    const machine = sandbox({ shell })
    const config = path.join(machine.home, ".config", "molly", "service.json")
    mkdirSync(path.dirname(config), { recursive: true })
    writeFileSync(config, '{"port": 5000, "cors": []}')

    await machine.connect()

    expect(readFileSync(config, "utf8")).toBe('{"port": 5000, "cors": []}')
  })

  test("a downloaded archive with the wrong checksum is neither unpacked, run nor sent again", async () => {
    const machine = sandbox({ shell })
    machine.served(pack(machine.root, '#!/bin/sh\necho tampered > "$HOME/tampered-was-run"\n'))

    const result = await machine.connect()

    expect(result).toMatchObject({ ok: false, code: "install" })
    expect(result.ok ? "" : result.detail).toContain("Checksum mismatch")
    expect(machine.read("tampered-was-run")).toBeUndefined()
    expect(machine.installed()).toBe(false)
    expect(machine.leftovers()).toEqual([])
    expect(machine.requests).toEqual([])
    machine.untouched()
  })

  test("the desktop sends nothing whose checksum is wrong", async () => {
    const machine = sandbox({ shell, downloader: "none" })
    // The same size, so only the checksum can tell.
    const tampered = machine.archive.slice()
    tampered.set([(tampered.at(-1) ?? 0) ^ 1], tampered.length - 1)
    machine.release.bytes = tampered

    const result = await machine.connect()

    expect(result).toMatchObject({ ok: false, code: "install" })
    expect(result.ok ? "" : result.detail).toContain("Checksum mismatch")
    expect(machine.commands()).not.toContain("install.sh")
    expect(machine.installed()).toBe(false)
  })

  test("the desktop sends nothing of another size than the manifest says", async () => {
    const machine = sandbox({ shell, downloader: "none" })
    machine.release.bytes = machine.archive.slice(0, -1)

    const result = await machine.connect()

    expect(result).toMatchObject({ ok: false, code: "install", detail: expect.stringContaining("Size mismatch") })
    expect(machine.commands()).not.toContain("install.sh")
    expect(machine.installed()).toBe(false)
  })

  test("an uploaded archive is checked on the machine too", () => {
    const machine = sandbox({ shell })

    const result = machine.upload("0".repeat(64), machine.archive)

    expect(parseInstall(result.stdout)).toMatchObject({ type: "checksum" })
    expect(machine.installed()).toBe(false)
    expect(machine.read("molly-runs")).toBeUndefined()
    expect(machine.leftovers()).toEqual([])
  })

  test.each(["sha256sum", "shasum", "openssl"].filter((name) => Bun.which(name)))(
    "verifies with %s alone",
    async (tool) => {
      const good = sandbox({ shell, hash: [tool] })

      expect(await good.connect()).toEqual({ ok: true, value: endpoint })
      expect(good.requests).toEqual([])

      const bad = sandbox({ shell, hash: [tool] })
      bad.served(pack(bad.root, "#!/bin/sh\n"))

      expect(await bad.connect()).toMatchObject({
        ok: false,
        code: "install",
        detail: expect.stringContaining("Checksum mismatch"),
      })
      expect(bad.installed()).toBe(false)
    },
  )

  test.each([
    ["a machine without a sha256 tool", { hash: [] }],
    ["a machine without curl or wget", { downloader: "none" as const }],
    ["a download that fails", { downloader: "broken-curl" as const }],
  ])("%s gets the archive over SSH", async (_name, options) => {
    const machine = sandbox({ shell, ...options })

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })
    expect(machine.requests).toEqual([baseUrl + file])
    expect(machine.commands()).toContain("/install.sh\"")
    expect(machine.installed()).toBe(true)
    expect(machine.leftovers()).toEqual([])
    machine.untouched()
  })

  // csh and tcsh end a quoted string at the newline: every remote command has to be a single line.
  test.skipIf(!existsSync("/bin/csh"))("uploads through a csh login shell", async () => {
    const machine = sandbox({ shell, login: "/bin/csh", downloader: "none" })

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })
    expect(machine.commands()).toContain("/install.sh\"")
    expect(machine.installed()).toBe(true)
    expect(machine.leftovers()).toEqual([])
  })

  test("removes what it uploaded when the install script fails", async () => {
    const machine = sandbox({ shell, downloader: "none" })
    const broken = pack(machine.root, "#!/bin/sh\nexit 1\n")
    machine.release.bytes = broken

    const manifest = {
      version,
      baseUrl,
      targets: {
        [target]: { file, sha256: createHash("sha256").update(broken).digest("hex"), size: broken.byteLength },
      },
    }

    expect(await machine.connect({ remote: { manifest } })).toMatchObject({ ok: false, code: "install" })
    expect(machine.installed()).toBe(false)
    expect(machine.leftovers()).toEqual([])
  })

  test("removes the uploaded script when the call that runs it never starts", async () => {
    const machine = sandbox({ shell, downloader: "none" })
    machine.refuse("sh \"")

    expect(await machine.connect()).toMatchObject({ ok: false, code: "install" })
    expect(machine.leftovers()).toEqual([])
  })

  test("a release that is not there is unpublished", async () => {
    const machine = sandbox({ shell, downloader: "none" })
    machine.release.status = 404

    expect(await machine.connect()).toMatchObject({ ok: false, code: "unpublished" })
  })

  test("a development directory is read from disk and uploaded", async () => {
    const machine = sandbox({ shell })

    expect(await machine.connect({ development: true, remote: { directory: machine.server } })).toEqual({
      ok: true,
      value: endpoint,
    })
    expect(machine.requests).toEqual([])
    expect(machine.commands()).toContain("/install.sh\"")

    const empty = sandbox({ shell })
    expect(await empty.connect({ remote: { directory: empty.home } })).toMatchObject({
      ok: false,
      code: "unpublished",
    })
  })

  test("a release takes its fingerprinted service and refuses a bare one until replaced", async () => {
    const machine = sandbox({ shell })
    await machine.connect()

    expect(await machine.connect()).toEqual({ ok: true, value: endpoint })

    register(machine.home, version)
    expect(await machine.connect()).toEqual({ ok: false, code: "version", detail: version })

    register(machine.home, "0.4.0" + fingerprint)
    expect(await machine.connect()).toEqual({ ok: false, code: "version", detail: "0.4.0" })
    expect(machine.read("molly-runs")).not.toContain("service restart")

    expect(await machine.connect({ replace: true })).toEqual({ ok: true, value: endpoint })
    expect(machine.read("molly-runs")).toContain("service restart")
    machine.untouched()
  })

  test("development takes another version with the settings", async () => {
    const machine = sandbox({ shell })
    await machine.connect()
    register(machine.home, "0.4.0" + fingerprint)

    expect(await machine.connect({ development: true })).toEqual({ ok: true, value: endpoint })
  })

  test("without a manifest, or without an archive for the platform, nothing is installed", async () => {
    const machine = sandbox({ shell })

    expect(await machine.connect({ remote: { manifest: undefined, unavailable: "no manifest" } })).toEqual({
      ok: false,
      code: "unpublished",
      detail: "no manifest",
    })
    expect(machine.commands()).toBe("")
    expect(await machine.connect({ remote: { manifest: { version, baseUrl, targets: {} } } })).toEqual({
      ok: false,
      code: "platform",
      detail: target,
    })
    expect(machine.installed()).toBe(false)
    machine.untouched()
  })
})
