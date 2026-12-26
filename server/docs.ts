import {
  defineDoc,
  defineDocFamily,
  type ConversationId,
  type Harness,
  type TaskId,
} from '@earendil-works/pi-durable';
import type { WorkflowFragment } from '../shared/fragments.js';
import type {
  ConditionOperator,
  CustomCompactionTypeSpec,
  CustomMemoryTypeSpec,
  RunState,
  SavedWorkflow,
  WorkflowEvalSuite,
  WorkflowRevisionSnapshot,
  WorkflowSchedule,
} from '../shared/workflow.js';

export type RunRef = {
  id: string;
  workflowId: string;
  sessionId?: string;
  conversationId: ConversationId;
  taskId: TaskId;
  requestId: string;
  revision: number;
  input: string;
  parentRunId?: string;
  restartNodeId?: string;
};
export type WorkflowIndexItem = {
  id: string;
  title: string;
  nodeCount: number;
  revision: number;
  updatedAt: number;
};
type WorkspaceState = {
  workflows: SavedWorkflow[];
  workflowIndex?: WorkflowIndexItem[];
  runs: RunRef[];
  fragments?: WorkflowFragment[];
  sessionIndex?: string[];
  customMemoryTypes?: CustomMemoryTypeSpec[];
  customCompactionTypes?: CustomCompactionTypeSpec[];
};
export const WorkspaceDoc = defineDoc<WorkspaceState>({
  kind: 'weltsicht.workspace',
  version: 1,
  scope: 'session',
  initial: () => ({ workflows: [], workflowIndex: [], runs: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 25,
});
export const WorkflowDoc = defineDocFamily<SavedWorkflow, string>({
  kind: 'weltsicht.workflow',
  version: 1,
  scope: 'session',
  family: true,
  initial: (id) => ({
    workflow: { version: 3, id, title: '', nodes: [], links: [] },
    revision: 0,
    updatedAt: 0,
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 10,
});
export const RunDoc = defineDoc<RunState>({
  kind: 'weltsicht.run',
  version: 1,
  scope: 'conversation',
  history: 'latest',
  fork: 'initial',
  initial: () => ({
    id: '',
    workflowId: '',
    title: '',
    revision: 0,
    status: 'running',
    input: '',
    output: '',
    error: '',
    steps: [],
    startedAt: 0,
    finishedAt: 0,
    taskId: '',
  }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 30,
});
export const EvalSuiteDoc = defineDocFamily<WorkflowEvalSuite, string>({
  kind: 'weltsicht.eval-suite',
  version: 1,
  scope: 'session',
  family: true,
  initial: (workflowId) => ({ workflowId, cases: [], batches: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});
type WorkflowHistoryState = { workflowId: string; revisions: WorkflowRevisionSnapshot[] };
export const WorkflowHistoryDoc = defineDocFamily<WorkflowHistoryState, string>({
  kind: 'weltsicht.workflow-history',
  version: 1,
  scope: 'session',
  family: true,
  initial: (workflowId) => ({ workflowId, revisions: [] }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 10,
});
export type StoredPublishedEndpoint = {
  slug: string;
  workflowId: string;
  title: string;
  pinnedRevision: number | null;
  requireAuth: boolean;
  tokenHash?: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  callCount: number;
  lastCalledAt?: number;
  triggerOperator?: ConditionOperator;
  triggerValue?: string;
  inputTemplate?: string;
};
type PublishedApiState = { endpoints: Record<string, StoredPublishedEndpoint> };
export const PublishedApiDoc = defineDoc<PublishedApiState>({
  kind: 'weltsicht.published-api',
  version: 1,
  scope: 'session',
  initial: () => ({ endpoints: {} }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});
type SchedulesState = { schedules: Record<string, WorkflowSchedule> };
export const ScheduleDoc = defineDoc<SchedulesState>({
  kind: 'weltsicht.schedules',
  version: 1,
  scope: 'session',
  initial: () => ({ schedules: {} }),
  checkpointWhen: (_value, _ops, info) => info.deltasSinceBase >= 16,
});

export type WorkspaceAccess = {
  harness: Harness;
  workspace: () => Promise<Readonly<WorkspaceState>>;
};
