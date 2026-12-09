import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import type { ConversationId, JsonObject } from "@earendil-works/pi-durable";
import { ROOT_CONVERSATION_ID } from "@earendil-works/pi-durable";
import { expect, it } from "vitest";
import { Memory } from "../../lineage/api.ts";
import { Messages } from "../../messages/api.ts";
import { Family } from "../../models/api.ts";
import { Starts } from "../server.ts";
import { context } from "../../../server/harness.ts";
import {
  fauxServer,
  post,
  removeTemp,
  temp,
  until,
} from "../../../test/helpers.ts";

const text = (content: unknown) =>
  typeof content === "string"
    ? content
    : (content as { type: string; text?: string }[])
        .map((part) => part.text ?? "")
        .join("");
const call = (name: string, args: JsonObject) =>
  fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });

/**
 * @ultimate's side of onboarding, scripted as the instructions ask: one setup card per choice, then read the README,
 * write the first memories, ask what to do first, and branch the answer. Any other request gets a plain answer.
 */
function onboarding(project: string): FauxResponseFactory {
  return (transcript) => {
    const messages = transcript.messages;
    const last = messages.findLast((message) => message.role !== "system")!;
    const at = messages.findIndex(
      (message) =>
        message.role === "user" &&
        text(message.content).startsWith("Onboarding started."),
    );
    if (at < 0) return fauxAssistantMessage("Done.");
    const start = text(messages[at].content);
    const since = messages.slice(at);
    const chosen = since.filter(
      (message) =>
        message.role === "user" &&
        text(message.content).startsWith("Setup choice ("),
    ).length;
    const said = text(last.content);
    if (
      last.role === "user" &&
      (said.startsWith("Onboarding started.") ||
        said.startsWith("Setup choice ("))
    )
      return chosen < 3
        ? call("setup", { card: ["extensions", "project", "git"][chosen] })
        : call("read", { path: join(project, "README.md") });
    if (last.role === "toolResult" && last.toolName === "read")
      return call("remember", {
        ops: [
          {
            op: "add",
            slug: "project-overview",
            kind: "fact",
            line: "A sample project",
            body: "Start at its README.",
          },
          {
            op: "add",
            slug: "user-instructions",
            kind: "decision",
            line: "The user’s onboarding instructions, verbatim",
            body: start.split("User instructions:\n")[1],
          },
        ],
      });
    if (last.role === "toolResult" && last.toolName === "remember")
      return fauxAssistantMessage(
        "The first memories are written. What should we do first?",
      );
    if (
      last.role === "user" &&
      since.some(
        (message) =>
          message.role === "toolResult" && message.toolName === "remember",
      ) &&
      !said.startsWith("Reply from")
    )
      return call("branch", { prompt: said, isolated: false });
    return fauxAssistantMessage("Waiting.");
  };
}

it("onboards once with facts, choices, reading, first memories and a coordinator", async () => {
  const home = await temp("ultimate-onboarding-flow-");
  const project = join(home, "project");
  await mkdir(join(project, ".ultimate"), { recursive: true });
  await writeFile(
    join(project, "README.md"),
    "# Sample\nA fresh project with no Git.\n",
  );
  await writeFile(join(project, ".ultimate/settings.json"), "{}");
  const server = await fauxServer({
    ultimateRoot: resolve("."),
    projectRoot: project,
    userHome: home,
    home: join(home, "state"),
    firstRun: true,
    localSetup: false,
  });
  const route = onboarding(project);
  const answer: FauxResponseFactory = (...args) => {
    server.host.faux!.appendResponses([answer]);
    return route(...args);
  };
  server.host.faux!.setResponses([answer]);
  try {
    const instructions = "Focus on the API.\nKeep this verbatim.";
    const start = () =>
      post(server, "/api/extensions/onboarding/actions/start", {
        args: { instructions },
      });
    const [a, b] = await Promise.all([start(), start()]);
    expect(a.status).toBe(200);
    expect(b.data.result).toEqual(a.data.result);
    const id = a.data.result.id as ConversationId;
    const conversation = (await server.harness.conversation(id, context))!;
    const entries = async () => (await conversation.context(context)).entries;
    await server.harness.waitForIdle(context);
    const starts = (await entries()).filter(
      (entry) => entry.kind === "onboarding.start",
    );
    expect(starts).toHaveLength(1);
    expect(starts[0].data).toMatchObject({
      instructions,
      facts: {
        project: { name: "project", path: project },
        firstRun: true,
        projectUndecided: true,
        gitReason: expect.any(String),
      },
    });
    expect(JSON.stringify(starts[0].model)).toContain("Keep this verbatim.");
    expect(
      await server.harness.snapshot(Starts, ROOT_CONVERSATION_ID, context),
    ).toMatchObject({
      roots: { "1": id },
    });
    for (const card of ["extensions", "project", "git"]) {
      expect(JSON.stringify(await entries())).toContain(`"card":"${card}"`);
      const choice = await post(
        server,
        "/api/extensions/onboarding/actions/choose",
        {
          args: {
            card,
            toolCallId: `onboarding-${card}`,
            ...(card === "extensions"
              ? { extensions: { plan: true } }
              : card === "project"
                ? { local: false }
                : { initialize: false }),
          },
          conversationId: id,
        },
      );
      expect(choice.status).toBe(200);
      await server.harness.waitForIdle(context);
    }
    const completed = JSON.stringify(await entries());
    expect(completed).toContain("README.md");
    expect(completed).toContain("What should we do first?");
    // The first memories land in the project memory, the user's instructions verbatim among them.
    const memories = (await server.harness.snapshot(
      Memory,
      ROOT_CONVERSATION_ID,
      context,
    ))!.memories;
    expect(Object.keys(memories).toSorted()).toEqual([
      "project-overview",
      "user-instructions",
    ]);
    expect(memories["user-instructions"].body).toBe(instructions);
    expect((await start()).data.result).toEqual({ id });
    await (await server.harness.conversation(id, context))!.submit(
      { type: "input", content: "Explore a first feature" },
      context,
    );
    await server.harness.waitForIdle(context);
    await until(async () => {
      const log = await server.harness.snapshot(
        Messages,
        ROOT_CONVERSATION_ID,
        context,
      );
      return (
        log?.messages.some(
          (message) =>
            message.from === id &&
            message.text === "Explore a first feature" &&
            typeof message.to === "number",
        ) ?? false
      );
    });
    // The first branch starts from its handoff alone, not from @ultimate's onboarding context.
    const branch = (await server.harness.snapshot(
      Messages,
      ROOT_CONVERSATION_ID,
      context,
    ))!.messages.find(
      (message) =>
        message.from === id && message.text === "Explore a first feature",
    )!.to as ConversationId;
    const inherited = JSON.stringify(
      (
        await (await server.harness.conversation(branch, context))!.context(
          context,
        )
      ).messages,
    );
    expect(inherited).toContain("Explore a first feature");
    expect(inherited).not.toContain("Onboarding started.");
  } finally {
    await server.close();
    await removeTemp(home);
  }
});

it("starts the first branch on Get ready's model and thinking level, not on the first model with a login", async () => {
  // Newcomer test, 2026-11-10 (#550720): the model chosen in Get ready configured only @ultimate's conversation, so
  // the first coordinator ran on the first logged-in model with thinking off.
  const home = await temp("ultimate-onboarding-model-");
  const faux = fauxProvider({
    models: [{ id: "first" }, { id: "chosen", reasoning: true }],
  });
  // Its own project: this repository's settings put the coordinator on another family.
  const project = join(home, "project");
  await mkdir(project, { recursive: true });
  const server = await fauxServer({
    ultimateRoot: resolve("."),
    projectRoot: project,
    userHome: home,
    home: join(home, "state"),
    faux,
  });
  const provider = faux.getModel().provider;
  const answer: FauxResponseFactory = (transcript) => {
    faux.appendResponses([answer]);
    const last = transcript.messages.findLast(
      (message) => message.role !== "system",
    )!;
    return last.role === "user" && text(last.content) === "Build it"
      ? call("branch", { prompt: "Build it", isolated: false })
      : fauxAssistantMessage("Done.");
  };
  faux.setResponses([answer]);
  try {
    const standing = await post(
      server,
      "/api/extensions/subagents/actions/standing",
      {
        args: { name: "ultimate" },
      },
    );
    const id = standing.data.result as ConversationId;
    const saved = await post(
      server,
      "/api/extensions/models/actions/setDefault",
      {
        args: { model: `${provider}/chosen` },
        conversationId: id,
      },
    );
    expect(saved.status).toBe(200);
    const chosen = {
      model: { provider, modelId: "chosen" },
      thinkingLevel: "high",
    };
    const ultimate = (await server.harness.conversation(id, context))!;
    expect(await ultimate.agent(context)).toMatchObject(chosen);
    expect(await server.harness.snapshot(Family, id, context)).toEqual({
      name: "default",
    });
    await ultimate.submit({ type: "input", content: "Build it" }, context);
    await server.harness.waitForIdle(context);
    const branch = (await server.harness.snapshot(
      Messages,
      ROOT_CONVERSATION_ID,
      context,
    ))!.messages.find(
      (message) => message.from === id && message.text === "Build it",
    )!.to as ConversationId;
    expect(
      await (await server.harness.conversation(branch, context))!.agent(
        context,
      ),
    ).toMatchObject(chosen);
    expect(await server.harness.snapshot(Family, branch, context)).toEqual({
      name: "default",
    });
    await until(async () =>
      (
        await (await server.harness.conversation(branch, context))!.context(
          context,
        )
      ).entries.some((entry) =>
        entry.model?.some((message) => message.role === "assistant"),
      ),
    );
    // What it ran on, from its answer rather than its configuration.
    const ran = (
      await (await server.harness.conversation(branch, context))!.context(
        context,
      )
    ).entries
      .flatMap((entry) => entry.model ?? [])
      .find((message) => message.role === "assistant");
    expect(ran).toMatchObject({ model: "chosen", thinkingLevel: "high" });
  } finally {
    await server.close();
    await removeTemp(home);
  }
});
