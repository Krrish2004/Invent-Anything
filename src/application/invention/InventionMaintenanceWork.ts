import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import * as requests from "../../domain/invention/inventionRequests.js";
import type { InventionResult } from "../../domain/invention/inventionResults.js";
import type { Result } from "../../domain/result.js";
import type { InventionServiceContext } from "./InventionLedgerCommits.js";
import { handleInventionRequest } from "./InventionServiceSupport.js";
import { admitWork } from "./InventionWorkAdmission.js";
import { adoptInWorkspace } from "./InventionAdoptWorkflow.js";
import { reverifyInWorkspace } from "./InventionReverifyWorkflow.js";
import { surveyInWorkspace } from "./InventionSurveyWorkflow.js";
import { verifyInWorkspace } from "./InventionVerifyWorkflow.js";
import { hardenInventionInputSchema } from "../../domain/invention/inventionHardenRequests.js";
import { hardenInWorkspace } from "./InventionHardenWorkflow.js";

type Outcome = Promise<Result<InventionResult, AnalysisError>>;

export const handleAdopt = (
  context: InventionServiceContext,
  input: unknown,
  signal?: AbortSignal,
): Outcome =>
  handleInventionRequest(
    "adopt_invention",
    requests.adoptInventionInputSchema,
    input,
    (request) =>
      admitWork(
        context,
        {
          ...request,
          operation: "adopt_invention",
          label: "reverify",
          starts: request.apply && request.build,
        },
        (concurrency) =>
          adoptInWorkspace(context, { ...request, concurrency }, signal),
      ),
  );

export const handleReverify = (
  context: InventionServiceContext,
  input: unknown,
  signal?: AbortSignal,
): Outcome =>
  handleInventionRequest(
    "reverify_invention",
    requests.reverifyInventionInputSchema,
    input,
    (request) =>
      admitWork(
        context,
        {
          ...request,
          operation: "reverify_invention",
          label: "reverify",
          starts: true,
        },
        (concurrency) =>
          reverifyInWorkspace(context, { ...request, concurrency }, signal),
      ),
  );

export const handleSurvey = (
  context: InventionServiceContext,
  input: unknown,
  signal?: AbortSignal,
): Outcome =>
  handleInventionRequest(
    "survey_invention_tests",
    requests.surveyInventionTestsInputSchema,
    input,
    (request) =>
      admitWork(
        context,
        {
          ...request,
          operation: "survey_invention_tests",
          label: "survey",
          starts: true,
        },
        (concurrency) =>
          surveyInWorkspace(context, { ...request, concurrency }, signal),
      ),
  );

export const handleHarden = (
  context: InventionServiceContext,
  input: unknown,
  signal?: AbortSignal,
): Outcome =>
  handleInventionRequest(
    "harden_invention",
    hardenInventionInputSchema,
    input,
    (request) =>
      admitWork(
        context,
        {
          ...request,
          operation: "harden_invention",
          label: "survey",
          starts: true,
          paid: true,
        },
        (concurrency) =>
          hardenInWorkspace(context, { ...request, concurrency }, signal),
      ),
  );

export const handleVerify = (
  context: InventionServiceContext,
  input: unknown,
  signal?: AbortSignal,
): Outcome =>
  handleInventionRequest(
    "verify_invention",
    requests.verifyInventionInputSchema,
    input,
    (request) =>
      admitWork(
        context,
        {
          workspace: request.workspace,
          operation: "verify_invention",
          label: "reverify",
          starts: request.whole_suite || request.completeness === true,
          paid: request.completeness === true,
        },
        () => verifyInWorkspace(context, request, signal),
      ),
  );
