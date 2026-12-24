/**
 * Public surface of the study agent.
 *
 * Phase 6 imports from here only: the task model, the runner, the task store
 * and the skill registry. Nothing outside `src/lib/agent` should import a deep
 * module path, and nothing here starts work at import time.
 */

export {
  MAX_CALLS,
  MAX_STEPS,
  MAX_TASK_GROUPS,
  type AgentCall,
  type AgentCallRequest,
  type AgentCitation,
  type AgentProposedNote,
  type AgentStep,
  type AgentStepStatus,
  type AgentTask,
  type AgentTaskStatus,
  type PlannedStep,
  type PriorStepSummary,
  type SkillBrief,
  type SkillPrompt,
  type SkillReply,
  type StepContext,
  type StepGroup,
  type StepGroupNote,
} from './types';

export {
  SKILL_REPLY_RULES,
  SUMMARY_MAX_CHARS,
  extractJsonObject,
  parseSkillReply,
  readSkillReply,
  summarizeForStep,
} from './json';

export { formatDuration } from './format';

export {
  AGENT_SKILLS,
  DEFAULT_SKILL_ID,
  SKILL_IDS,
  briefFor,
  getSkill,
  isSkillId,
  requireSkill,
  skillCatalogText,
  type Skill,
  type SkillId,
} from './registry';

export {
  buildPlannerPrompt,
  fallbackPlan,
  parsePlan,
  planTask,
  validatePlan,
  type PlannerGroup,
  type PlannerHistory,
  type PlannerInput,
  type PlannerRef,
} from './planner';

export {
  MAX_GROUP_DIGEST_CHARS,
  MAX_GROUP_DIGEST_NOTES,
  MAX_STEP_CONTEXT_CHARS,
  PRIOR_SUMMARY_MAX_CHARS,
  buildStepContext,
  composeSkillPrompt,
  renderContextBlock,
  renderGroupsBlock,
  type BookMeta,
  type StepContextInput,
  type StepContextResult,
} from './context';

export {
  addGroupMention,
  parseGroupMentions,
  removeGroupMention,
  resolveGoalGroups,
  resolveGroupSlugs,
  syncGroupMentions,
  type GroupMentionResolution,
} from './mentions';

export {
  RESUME_WINDOW_MS,
  deleteTask,
  listTasks,
  loadTask,
  normalizeTask,
  resumableTasks,
  saveTask,
} from './store';

export {
  activeTaskId,
  cancel,
  queuedTaskIds,
  resume,
  retryStep,
  run,
  runner,
  start,
  subscribe,
  waitForIdle,
  type AgentEvent,
  type AgentEventType,
  type AgentListener,
} from './runner';
