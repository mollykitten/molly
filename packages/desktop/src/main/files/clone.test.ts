import { describe, expect, test } from "bun:test"
import { parseCloneUrl, redactUserinfo } from "./clone"

describe("clone addresses", () => {
  test("names the folder after the last path segment, without .git", () => {
    const cases: [string, string][] = [
      ["https://github.com/anomalyco/opencode", "opencode"],
      ["https://github.com/anomalyco/opencode.git", "opencode"],
      ["https://github.com/anomalyco/opencode.git/", "opencode"],
      ["http://example.com:8080/team/repo.name_1.git", "repo.name_1"],
      ["https://user@example.com/team/repo.git", "repo"],
      ["https://example.com/repo.git?ref=main#readme", "repo"],
      ["ssh://git@example.com:2222/team/repo.git", "repo"],
      ["ssh://git@[::1]/team/repo", "repo"],
      ["git://example.com/team/repo.git", "repo"],
      ["HTTPS://Example.com/Team/Repo.git", "Repo"],
      ["git@github.com:anomalyco/opencode.git", "opencode"],
      ["git@github.com:opencode", "opencode"],
      ["deploy_1@git.example.com:~/projects/my-app.git", "my-app"],
    ]

    for (const [url, name] of cases) expect(parseCloneUrl(url)).toEqual({ url, name })
  })

  test("rejects addresses git could read as an option, a local path or a transport helper", () => {
    const rejected = [
      "",
      " ",
      "-oProxyCommand=touch /tmp/pwned",
      "--upload-pack=touch /tmp/pwned",
      "-oProxyCommand=x@host:repo",
      "ssh://-oProxyCommand=touch%20/tmp/pwned/repo",
      "ssh://-oProxyCommand=x/repo",
      "ssh://-oProxyCommand=x@host/repo",
      "https://user:secret@example.com/team/repo.git",
      "https://:secret@example.com/team/repo.git",
      "ext::sh -c touch% /tmp/pwned",
      "ext::sh",
      "fd::17/repo",
      "file:///tmp/repo",
      "FILE:///tmp/repo",
      "/tmp/repo",
      "./repo",
      "../repo",
      "~/repo",
      "C:\\repos\\repo",
      "ftp://example.com/repo.git",
      "javascript:alert(1)",
      "github.com/anomalyco/opencode",
      "https://example.com/repo.git ",
      " https://example.com/repo.git",
      "https://example.com/my repo.git",
      "https://example.com/repo.git\n--upload-pack=x",
      "https://example.com/repo\u0000.git",
      "https://example.com/repo\u007f",
      "https://example.com\\repo.git",
      "git@github.com:repo with space",
      "git@-host.com:repo",
      "-git@host.com:repo",
    ]

    for (const url of rejected) expect(parseCloneUrl(url)).toBeUndefined()
  })

  test("rejects addresses with no usable folder name", () => {
    const rejected = [
      "https://example.com",
      "https://example.com/",
      "https://example.com/.git",
      "https://example.com/team/.git",
      "https://example.com/team/..",
      "ssh://git@example.com/team/..",
      "ssh://git@example.com/team/.",
      "ssh://git@example.com/team/...git",
      "git@github.com:team/..",
      "git@github.com:",
      "https://example.com/team/%2e%2e",
      "ssh://git@example.com/team/re%70o",
      "https://example.com/team/rep\u00f6.git",
      "https://example.com/team/repo:name",
      "ssh://git@/repo",
    ]

    for (const url of rejected) expect(parseCloneUrl(url)).toBeUndefined()
  })
})

describe("git error text", () => {
  test("drops the userinfo from every address in it", () => {
    const cases: [string, string][] = [
      [
        "fatal: unable to access 'https://user:secret@example.com/team/repo.git/': The requested URL returned error: 403",
        "fatal: unable to access 'https://example.com/team/repo.git/': The requested URL returned error: 403",
      ],
      [
        "fatal: repository 'https://token@example.com/a.git/' not found",
        "fatal: repository 'https://example.com/a.git/' not found",
      ],
      [
        "fatal: https://user:p@ss@example.com/a and http://u:p@host/b",
        "fatal: https://example.com/a and http://host/b",
      ],
      [
        "fatal: repository 'https://example.com/a.git/' not found",
        "fatal: repository 'https://example.com/a.git/' not found",
      ],
      ["git@github.com: Permission denied (publickey).", "git@github.com: Permission denied (publickey)."],
    ]

    for (const [text, expected] of cases) expect(redactUserinfo(text)).toBe(expected)
  })
})
