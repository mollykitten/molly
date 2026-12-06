import { describe, expect, test } from "bun:test"
import { ClaudeIntegration } from "@opencode/core/plugin/provider/claude-agent/integration"
import { ClaudeQueryOptions } from "@opencode/core/plugin/provider/claude-agent/claude/query-options"

// An environment as a process inside a Claude Code or Claude Desktop session has it (values invented).
const host = {
  PATH: "/usr/bin",
  HOME: "/Users/x",
  CLAUDE_CONFIG_DIR: "/Users/x/.claude-work",
  CLAUDE_CODE_SESSION_ID: "s-1",
  CLAUDE_CODE_MESSAGING_TOKEN: "m-1",
  CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
  CLAUDE_CODE_OAUTH_TOKEN: "o-1",
  CLAUDE_CODE_SIMPLE: "1",
  CLAUDE_AGENT_SDK_VERSION: "0.3.0",
  CLAUDE_AGENT_SDK_CLIENT_APP: "desktop",
  CLAUDE_PID: "99",
  CLAUDE_EFFORT: "max",
  CLAUDE_PREVIEW_PORT: "3000",
  CLAUDECODE: "1",
  CLAUDE_CODE_USE_BEDROCK: "1",
  ANTHROPIC_BASE_URL: "https://gateway.example",
  ANTHROPIC_API_KEY: "sk-host",
  ANTHROPIC_AUTH_TOKEN: "tok-host",
  ANTHROPIC_MODEL: "claude-opus-5-5",
}

describe("hostEnv", () => {
  test("drops the session variables and the Anthropic settings, keeps the rest", () => {
    expect(ClaudeQueryOptions.hostEnv(host)).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/x",
      CLAUDE_CONFIG_DIR: "/Users/x/.claude-work",
      ANTHROPIC_MODEL: "claude-opus-5-5",
    })
  })

  test("with useEnvironment the Anthropic settings and the cloud switch stay, the session variables still go", () => {
    const env = ClaudeQueryOptions.hostEnv(host, { useEnvironment: true })
    expect(env).toMatchObject({
      ANTHROPIC_BASE_URL: "https://gateway.example",
      ANTHROPIC_API_KEY: "sk-host",
      ANTHROPIC_AUTH_TOKEN: "tok-host",
      CLAUDE_CODE_USE_BEDROCK: "1",
    })
    expect(Object.keys(env).filter((name) => /^(CLAUDE_CODE_(?!USE_)|CLAUDE_AGENT_SDK_|CLAUDE_PREVIEW_)/.test(name))).toEqual([])
    expect(env.CLAUDE_PID).toBeUndefined()
    expect(env.CLAUDE_EFFORT).toBeUndefined()
    expect(env.CLAUDECODE).toBeUndefined()
  })

  test("the names for the warning, sorted, with no value and no empty variable", () => {
    expect(ClaudeQueryOptions.anthropicEnvNames(host)).toEqual([
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK",
    ])
    expect(ClaudeQueryOptions.anthropicEnvNames({ ANTHROPIC_API_KEY: "", ANTHROPIC_BASE_URL: undefined, PATH: "/x" })).toEqual([])
  })
})

// Every variable that routes Claude's traffic or bills it, one by one (invented values).
const GATED = [
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_CUSTOM_HEADERS",
  "ANTHROPIC_UNIX_SOCKET",
  "ANTHROPIC_BEDROCK_BASE_URL",
  "ANTHROPIC_BEDROCK_MANTLE_BASE_URL",
  "ANTHROPIC_VERTEX_BASE_URL",
  "ANTHROPIC_VERTEX_PROJECT_ID",
  "ANTHROPIC_FOUNDRY_BASE_URL",
  "ANTHROPIC_FOUNDRY_API_KEY",
  "ANTHROPIC_FOUNDRY_RESOURCE",
  "ANTHROPIC_AWS_BASE_URL",
  "ANTHROPIC_SOMETHING_NEW_BASE_URL",
  "AWS_BEARER_TOKEN_BEDROCK",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_MANTLE",
] as const

describe("every routing variable is behind the option", () => {
  for (const name of GATED) {
    test(name, () => {
      const env = { PATH: "/usr/bin", [name]: "x" }
      expect(ClaudeQueryOptions.hostEnv(env)[name]).toBeUndefined()
      expect(ClaudeQueryOptions.hostEnv(env, { useEnvironment: true })[name]).toBe("x")
      expect(ClaudeQueryOptions.anthropicEnvNames(env)).toEqual([name])
      // and Claude Agent's own run, with the shell holding it
      const run = ClaudeQueryOptions.base({ executable: "claude", io: { env: () => env } as never, connection: {} }).env!
      expect(run[name]).toBeUndefined()
    })
  }

  test("what is not routing stays: the model names, AWS credentials, a proxy", () => {
    const env = { ANTHROPIC_MODEL: "m", ANTHROPIC_DEFAULT_OPUS_MODEL: "o", AWS_PROFILE: "p", HTTPS_PROXY: "http://p", CLAUDE_CONFIG_DIR: "/c" }
    expect(ClaudeQueryOptions.hostEnv(env)).toEqual(env)
    expect(ClaudeQueryOptions.anthropicEnvNames(env)).toEqual([])
  })

  test("the provider's own headers still reach Claude, whatever the shell holds", () => {
    const env = ClaudeQueryOptions.base({
      executable: "claude",
      io: { env: () => ({ ANTHROPIC_CUSTOM_HEADERS: "X-Shell: 1" }) } as never,
      connection: ClaudeQueryOptions.connectionEnv({ headers: { "X-Mine": "1" } }),
    }).env!
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toBe("X-Mine: 1")
  })
})

describe("base", () => {
  const io = { env: () => host } as never

  test("builds the subprocess env from the host's, then the connection, then molly's own settings", () => {
    const env = ClaudeQueryOptions.base({
      executable: "claude",
      io,
      connection: ClaudeQueryOptions.connectionEnv({ settings: { baseURL: "https://configured.example" } }),
    }).env!
    expect(env.ANTHROPIC_BASE_URL).toBe("https://configured.example")
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.CLAUDE_CODE_SESSION_ID).toBeUndefined()
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined()
    expect(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe("1")
    expect(env.PATH).toBe("/usr/bin")
  })

  test("without the option none of the host's Anthropic settings is in the env; with it all are", () => {
    const without = ClaudeQueryOptions.base({ executable: "claude", io, connection: ClaudeQueryOptions.connectionEnv({}) }).env!
    expect(["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].map((name) => without[name])).toEqual([undefined, undefined, undefined])

    const used = ClaudeQueryOptions.base({
      executable: "claude",
      io,
      connection: ClaudeQueryOptions.connectionEnv({ settings: { useEnvironment: true } }),
    }).env!
    expect(["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"].map((name) => used[name])).toEqual([
      "https://gateway.example",
      "sk-host",
      "tok-host",
    ])
    expect(used.MOLLY_USE_ENVIRONMENT).toBeUndefined()
  })
})

describe("what the integration says about the environment and the project's config", () => {
  test("the setup-token is named as ignored, whatever the option, and never by value", () => {
    for (const settings of [undefined, { useEnvironment: true }]) {
      const details = ClaudeIntegration.details({ settings, env: { CLAUDE_CODE_OAUTH_TOKEN: "secret-token" } })
      expect(details.envOauthIgnored).toBe(true)
      expect(JSON.stringify(details)).not.toContain("secret-token")
    }
    expect(ClaudeIntegration.details({ settings: undefined, env: {} }).envOauthIgnored).toBeUndefined()
  })

  test("a project's ignored settings are named by their setting, once each", () => {
    const details = ClaudeIntegration.details({
      settings: undefined,
      env: {},
      projectIgnored: [
        "providers.claude-agent.settings.baseURL",
        "providers.claude-agent.models.opus.settings.baseURL",
        "providers.claude-agent.headers",
        "providers.claude-agent.settings.useEnvironment",
      ],
    })
    expect(details.projectIgnored).toEqual(["baseURL", "headers", "useEnvironment"])
  })
})
