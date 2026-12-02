// A host double for the canvas instance (not a test file): the tools as the plugin registers them, the write hook,
// and the delivery of viewer comments to a session, which the plugin does not wire to molly yet but whose text
// rules the tests still guard.

import { createInstance } from '../../plugin/instance.js';
import { readRegistry } from '../../src/registry.js';
import * as agentText from '../../src/agent-text.js';
import { makeTmp } from './helpers.js';

const HANDLERS = { design_init: 'init', design_check: 'check', design_comments: 'comments', design_resolve: 'resolve', design_view: 'view' };

/**
 * @returns handles to the instance and what the host saw: `call(tool, input, sessionID)` runs a tool like the plugin
 *   does (a failure becomes an `ERROR ...` text), `hooks.get('execute.after')(event)` is the write hook, and
 *   `prompts` holds the messages delivered to sessions.
 */
export async function loadPlugin(t, { directory = makeTmp('project'), stateDir = makeTmp('state'), options = {}, prompt } = {}) {
  const prompts = [];
  const instance = createInstance({
    directory,
    stateDir,
    deliver: async (comments, { root, title }) => {
      const entry = readRegistry(stateDir)[root];
      const no = (reason) => ({ delivered: false, reason });
      if (!entry?.sessionID) return no('no session is bound to this canvas — ask the agent to run design_init');
      const input = { sessionID: entry.sessionID, delivery: 'steer', text: agentText.bridgeMessage({ title, root, comments }) };
      prompts.push(input);
      await (prompt ? prompt(input) : undefined);
      return { delivered: true };
    },
    ...options,
  });
  if (t) t.after(() => instance.dispose());

  const tools = new Map(
    Object.entries(HANDLERS).map(([name, handler]) => [
      name,
      {
        name,
        execute: async (input, context) => {
          try {
            return { content: await instance.handlers[handler](input ?? {}, context) };
          } catch (e) {
            return { content: `ERROR ${String(e?.message ?? e)}` };
          }
        },
      },
    ]),
  );
  const hooks = new Map([
    [
      'execute.after',
      async (event) => {
        if (event?.status !== 'completed') return;
        const summary = instance.afterTool(event.tool, event.input);
        if (!summary) return;
        const result = event.result ?? {};
        const base = result.content ?? result.output;
        const parts = Array.isArray(base) ? base : base == null ? [] : [{ type: 'text', text: String(base) }];
        event.result = { ...result, content: [...parts, { type: 'text', text: `\n${summary}` }] };
      },
    ],
  ]);

  const call = async (name, input = {}, sessionID = 'ses_test', context = {}) => {
    const result = await tools.get(name).execute(input, { sessionID, agent: 'build', messageID: 'msg_0', ...context });
    // the tests read the viewer link from init's answer; the plugin itself hands the agent none
    if (name === 'design_init' && !String(result.content).startsWith('ERROR')) {
      const target = await instance.viewerTarget();
      return `${result.content}\nviewerUrl: ${target?.url}`;
    }
    return result.content;
  };
  return { instance, tools, hooks, prompts, directory, stateDir, dispose: () => instance.dispose(), call };
}

export const viewerUrlOf = (text) => /viewerUrl: (\S+)/.exec(text)?.[1];

/** {port, canvasId, token} of a viewer link, shaped like the server for apiClient. */
export function parseViewerUrl(url) {
  const m = /^http:\/\/127\.0\.0\.1:(\d+)\/c\/([^/]+)\/\?t=(.+)$/.exec(url);
  return { port: Number(m[1]), canvasId: m[2], token: m[3] };
}
