import type { InventionService } from "../application/invention/InventionService.js";
import { INVENTION_TOOL_CONTRACTS } from "../contracts/invention/inventionToolContracts.js";
import type { EvidenceMcpServer } from "./EvidenceMcpServer.js";
import type { McpProgressContext } from "./mcpProgress.js";
import { applicationToolRegistrationOptions } from "./toolRegistrationOptions.js";

type InventionToolName = (typeof INVENTION_TOOL_CONTRACTS)[number]["name"];
type InventionCall = (
  service: InventionService,
  input: unknown,
  signal: AbortSignal,
) =>
  | ReturnType<InventionService["start"]>
  | ReturnType<InventionService["searchCatalog"]>
  | ReturnType<InventionService["configure"]>;

const CALLS: Readonly<Record<InventionToolName, InventionCall>> = {
  start_invention: (service, input) => service.start(input),
  propose_invention_tree: (service, input) => service.propose(input),
  record_invention_knowledge: (service, input) =>
    service.recordKnowledge(input),
  decide_invention_node: (service, input) => service.decide(input),
  submit_invention_build: (service, input, signal) =>
    service.submitBuild(input, signal),
  inspect_invention: (service, input) => service.inspect(input),
  gather_invention_knowledge: (service, input, signal) =>
    service.gather(input, signal),
  claim_invention_node: (service, input) => service.claim(input),
  publish_invention_to_catalog: (service, input) => service.publish(input),
  search_invention_catalog: (service, input) => service.searchCatalog(input),
  extend_invention_tree: (service, input) => service.extend(input),
  reverify_invention: (service, input, signal) =>
    service.reverify(input, signal),
  survey_invention_tests: (service, input, signal) =>
    service.survey(input, signal),
  verify_invention: (service, input, signal) => service.verify(input, signal),
  adopt_invention: (service, input, signal) => service.adopt(input, signal),
  configure_invention: (service, input) => service.configure(input),
  tidy_invention_tree: (service, input) => service.tidy(input),
  dispatch_invention: (service, input, signal) =>
    service.dispatch(input, signal),
  plan_invention: (service, input, signal) => service.plan(input, signal),
  harden_invention: (service, input, signal) => service.harden(input, signal),
  repair_invention: (service, input, signal) => service.repair(input, signal),
};

const LONG_TOOLS: ReadonlySet<InventionToolName> = new Set([
  "adopt_invention",
  "reverify_invention",
  "survey_invention_tests",
  "dispatch_invention",
  "plan_invention",
  "harden_invention",
  "repair_invention",
]);

/** Forward progress events as MCP notifications, when the request carries a progress token. */
const progressService = (
  service: InventionService,
  context: McpProgressContext,
): InventionService => {
  const token = context.mcpReq._meta?.progressToken;
  if (token === undefined) return service;
  return service.withProgress((event) => {
    const where = event.node_id === undefined ? "" : ` ${event.node_id}`;
    // Progress is observational; a failed notification never changes the tool's result.
    context.mcpReq
      .notify({
        method: "notifications/progress",
        params: {
          progressToken: token,
          progress: event.done,
          total: event.total,
          message: `${event.event}${where}`,
        },
      })
      .catch(() => undefined);
  });
};

/** Register the invention tools against the invention service. */
export const registerInventionTools = (
  server: EvidenceMcpServer,
  service: InventionService,
): void => {
  for (const contract of INVENTION_TOOL_CONTRACTS) {
    const call = CALLS[contract.name];
    server.registerTool(
      contract.name,
      applicationToolRegistrationOptions(contract),
      async (input, context) =>
        server.delivery.toCallToolResult(
          await call(
            LONG_TOOLS.has(contract.name)
              ? progressService(service, context)
              : service,
            input,
            context.mcpReq.signal,
          ),
          contract,
        ),
    );
  }
};
